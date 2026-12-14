import { LEAGUES, MARKETS } from '../data/constants';
import type { Player, Sport, StatKey } from '../data/types';

/** League words people type instead of the code ("soccer" → EPL). Mirrored in api/lib/search.php. */
const LEAGUE_WORDS: Record<Sport, string> = {
  NFL: 'football',
  NBA: 'basketball',
  MLB: 'baseball',
  NHL: 'hockey',
  EPL: 'soccer football premier league',
  UFC: 'mma fighter',
};

/** Lower-case, accent-free form used for matching ("Ødegaard" → "odegaard", "Dončić" → "doncic"). */
export const fold = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ø/g, 'o')
    .replace(/æ/g, 'ae')
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Subsequence match ("jjef" → "Justin Jefferson"). Returns a score in (0, 1]; tighter and
 * earlier matches score higher, or 0 if `needle` is not a subsequence of `hay`.
 */
const subsequence = (needle: string, hay: string): number => {
  let hi = 0;
  let first = -1;
  let gaps = 0;
  let last = -1;
  for (const ch of needle) {
    const at = hay.indexOf(ch, hi);
    if (at < 0) return 0;
    if (first < 0) first = at;
    if (last >= 0) gaps += at - last - 1;
    last = at;
    hi = at + 1;
  }
  return 1 / (1 + gaps * 0.35 + first * 0.05);
};

export interface SearchField {
  value: string;
  weight: number;
  /** Short codes (team, position, league) only match exactly or by prefix. */
  code?: boolean;
}

export const playerFields = (p: Player): SearchField[] => [
  { value: p.name, weight: 1 },
  { value: p.lastName, weight: 1 },
  { value: p.teamName, weight: 0.7 },
  { value: p.team, weight: 0.9, code: true },
  { value: p.position, weight: 0.6, code: true },
  { value: p.sport, weight: 0.55, code: true },
  { value: LEAGUE_WORDS[p.sport], weight: 0.4 },
  ...(p.nextGame.opponentName ? [{ value: `vs ${p.nextGame.opponentName}`, weight: 0.35 }] : []),
];

const scoreToken = (token: string, fields: SearchField[]): number => {
  let best = 0;
  for (const f of fields) {
    const v = fold(f.value);
    let s = 0;
    if (v === token) s = 1;
    else if (f.code) s = v.startsWith(token) ? 0.8 : 0;
    else if (v.startsWith(token)) s = 0.92;
    else if (v.split(' ').some((w) => w.startsWith(token))) s = 0.85;
    else if (v.includes(token)) s = 0.6;
    else if (token.length >= 4) {
      // Typo-tolerant fallback, but only for reasonably tight subsequences.
      const sub = subsequence(token, v);
      s = sub >= 0.35 ? 0.45 * sub : 0;
    }
    best = Math.max(best, s * f.weight);
  }
  return best;
};

/** Every query token must match some field; score is the mean of per-token scores (0–1). */
export const scorePlayer = (query: string, p: Player): number => {
  const tokens = fold(query).split(' ').filter(Boolean);
  if (!tokens.length) return 0;
  const fields = playerFields(p);
  let total = 0;
  for (const t of tokens) {
    const s = scoreToken(t, fields);
    if (s <= 0) return 0;
    total += s;
  }
  return total / tokens.length;
};

export const searchPlayers = (players: Player[], query: string, sport: Sport | 'ALL' = 'ALL', limit = 30): { player: Player; score: number }[] =>
  players
    .filter((p) => sport === 'ALL' || p.sport === sport)
    .map((player) => ({ player, score: scorePlayer(query, player) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score || a.player.name.localeCompare(b.player.name))
    .slice(0, limit);

// ------------------------------------------------------------------------------- teams / leagues / markets

export interface TeamHit {
  key: string; // "NFL:CIN" (board / directory filter key)
  sport: Sport;
  code: string;
  name: string;
  color: string;
  players: number;
  score: number;
}

const tokenScore = (query: string, fields: SearchField[]): number => {
  const tokens = fold(query).split(' ').filter(Boolean);
  if (!tokens.length) return 0;
  let total = 0;
  for (const t of tokens) {
    const s = scoreToken(t, fields);
    if (s <= 0) return 0;
    total += s;
  }
  return total / tokens.length;
};

/** Teams that have at least one tracked player (UFC has no teams). */
export const searchTeams = (players: Player[], query: string, limit = 5): TeamHit[] => {
  const teams = new Map<string, TeamHit>();
  players.forEach((p) => {
    if (p.sport === 'UFC') return;
    const key = `${p.sport}:${p.team}`;
    const t = teams.get(key) ?? { key, sport: p.sport, code: p.team, name: p.teamName, color: p.teamColor, players: 0, score: 0 };
    t.players += 1;
    teams.set(key, t);
  });
  return [...teams.values()]
    .map((t) => ({
      ...t,
      score: tokenScore(query, [
        { value: t.name, weight: 1 },
        { value: t.code, weight: 0.95, code: true },
        { value: t.sport, weight: 0.5, code: true },
      ]),
    }))
    .filter((t) => t.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, limit);
};

export const searchLeagues = (query: string): { sport: Sport; score: number }[] =>
  LEAGUES.map((l) => ({
    sport: l.key,
    score: tokenScore(query, [
      { value: l.label, weight: 1, code: true },
      { value: l.full, weight: 0.9 },
      { value: LEAGUE_WORDS[l.key], weight: 0.8 },
    ]),
  }))
    .filter((l) => l.score >= 0.5)
    .sort((a, b) => b.score - a.score);

export const searchMarkets = (query: string, available: Set<StatKey>, limit = 5): { key: StatKey; score: number }[] =>
  (Object.keys(MARKETS) as StatKey[])
    .filter((k) => available.has(k))
    .map((k) => ({
      key: k,
      score: tokenScore(query, [
        { value: MARKETS[k].label, weight: 1 },
        { value: MARKETS[k].short, weight: 0.9 },
        { value: MARKETS[k].sport, weight: 0.4, code: true },
      ]),
    }))
    .filter((m) => m.score >= 0.55)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
