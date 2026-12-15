import type { Dataset, GameLog, Player, StatKey } from './types';

/**
 * Combined markets, summed from their parts in every game log (mirrors PP_COMBOS in
 * api/lib/bootstrap.php). A missing part counts as 0 — a receiver with no carries has 0 rushing
 * yards — but a game with none of the parts has no value.
 */
export const COMBOS: Partial<Record<StatKey, StatKey[]>> = {
  pra: ['pts', 'reb', 'ast'],
  rush_rec_yds: ['rush_yds', 'rec_yds'],
  pass_rush_yds: ['pass_yds', 'rush_yds'],
};

const SPORT_COMBOS: Partial<Record<Player['sport'], StatKey[]>> = {
  NBA: ['pra'],
  NFL: ['rush_rec_yds', 'pass_rush_yds'],
};

/** Combined markets a player gets in the Lab even before a book prices them (mirrors pp_add_combo_markets). */
export const comboMarkets = (p: Player): StatKey[] => {
  if (p.sport !== 'NFL') return p.markets;
  const out = [...p.markets];
  const add = (k: StatKey) => !out.includes(k) && out.push(k);
  if (p.position !== 'QB' && (out.includes('rush_yds') || out.includes('rec_yds'))) add('rush_rec_yds');
  if (out.includes('pass_yds')) add('pass_rush_yds');
  return out;
};

const comboStats = (sport: Player['sport'] | undefined, log: GameLog): GameLog => {
  const combos = sport ? SPORT_COMBOS[sport] : undefined;
  if (!combos) return log;
  let stats = log.stats;
  for (const c of combos) {
    if (typeof stats[c] === 'number') continue;
    const parts = COMBOS[c]!;
    if (!parts.some((k) => typeof stats[k] === 'number')) continue;
    if (stats === log.stats) stats = { ...stats };
    stats[c] = parts.reduce((sum, k) => sum + (stats[k] ?? 0), 0);
  }
  return stats === log.stats ? log : { ...log, stats };
};

/** Adds combined markets to players and their values to game logs. Safe to run twice. */
export const withCombos = (d: Dataset): Dataset => {
  const sportOf = new Map(d.players.map((p) => [p.id, p.sport]));
  return {
    ...d,
    players: d.players.map((p) => {
      const markets = comboMarkets(p);
      return markets.length === p.markets.length ? p : { ...p, markets };
    }),
    logs: d.logs.map((l) => comboStats(sportOf.get(l.playerId), l)),
  };
};
