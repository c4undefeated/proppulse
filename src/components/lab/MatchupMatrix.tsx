import { Shield } from 'lucide-react';
import { DERIVED_FLAGS } from '../../data/combos';
import { MARKETS, SPORT_POSITIONS, SPORT_STATS, TEAM_COUNT, ordinal } from '../../data/constants';
import type { Player, StatKey } from '../../data/types';
import type { DataIndex } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { Bento } from '../ui/Bento';

/** Headline stats per `sport:position` for the summary banner. */
const KEY_STATS: Record<string, StatKey[]> = {
  'NFL:QB': ['pass_yds', 'pass_tds', 'rush_yds'],
  'NFL:RB': ['rush_yds', 'rec_yds', 'tds'],
  'NFL:WR': ['rec_yds', 'rush_yds', 'tds'],
  'NFL:TE': ['rec_yds', 'receptions', 'tds'],
  'NBA:PG': ['pts', 'ast', 'threes'],
  'NBA:SG': ['pts', 'threes', 'ast'],
  'NBA:SF': ['pts', 'reb', 'ast'],
  'NBA:PF': ['pts', 'reb', 'threes'],
  'NBA:C': ['pts', 'reb', 'ast'],
  'MLB:SP': ['strikeouts', 'outs', 'hits_allowed'],
  'MLB:OF': ['total_bases', 'hits', 'rbis'],
  'MLB:DH': ['total_bases', 'hits', 'rbis'],
  'NHL:C': ['sog', 'points', 'nhl_ast'],
  'NHL:W': ['sog', 'points', 'nhl_ast'],
  'NHL:D': ['sog', 'points', 'nhl_ast'],
  'EPL:FWD': ['sot', 'shots', 'goals'],
  'EPL:MID': ['shots', 'sot', 'goals'],
  'EPL:DEF': ['shots', 'sot', 'goals'],
  'UFC:LW': ['sig_strikes', 'takedowns'],
  'UFC:WW': ['sig_strikes', 'takedowns'],
  'UFC:LHW': ['sig_strikes', 'takedowns'],
};

const PITCHER_STATS: StatKey[] = ['strikeouts', 'outs', 'hits_allowed'];

/** Columns and rows that make sense for this player (pitchers vs. hitters, one weight class in UFC). */
const matrixShape = (player: Player): { stats: StatKey[]; positions: string[] } => {
  const all = SPORT_STATS[player.sport].filter((s) => !DERIVED_FLAGS.includes(s));
  if (player.sport === 'MLB') {
    return player.position === 'SP'
      ? { stats: PITCHER_STATS, positions: ['SP'] }
      : { stats: all.filter((s) => !PITCHER_STATS.includes(s)), positions: SPORT_POSITIONS.MLB.filter((p) => p !== 'SP') };
  }
  if (player.sport === 'UFC') return { stats: all, positions: [player.position] };
  return { stats: all, positions: SPORT_POSITIONS[player.sport] };
};

export const rankTone = (rank: number, n: number) => {
  if (rank >= Math.ceil((n * 2) / 3)) return 'bg-accent/[0.12] text-accent border-accent/25';
  if (rank <= Math.floor(n / 3)) return 'bg-neg/[0.12] text-neg border-neg/25';
  return 'bg-white/[0.04] text-slate-300 border-white/10';
};

/** Text-only variant of rankTone. */
export const rankText = (rank: number, n: number) => (rank >= Math.ceil((n * 2) / 3) ? 'text-accent' : rank <= Math.floor(n / 3) ? 'text-neg' : 'text-text');

export function MatchupMatrix({ player, index, market }: { player: Player; index: DataIndex; market: StatKey }) {
  const opp = player.nextGame.opponent;
  const n = TEAM_COUNT[player.sport];
  const { stats, positions } = matrixShape(player);
  const ranksFor = (pos: string) => index.defense.get(`${player.sport}:${opp}:${pos}`) ?? {};
  const mine = ranksFor(player.position);
  const hasAny = positions.some((pos) => Object.keys(ranksFor(pos)).length > 0);
  const summary = (KEY_STATS[`${player.sport}:${player.position}`] ?? stats.slice(0, 3))
    .map((k) => `${MARKETS[k].short} ${mine[k] ? ordinal(mine[k]!) : '—'}`)
    .join(' · ');

  return (
    <Bento title="Opponent matchup" subtitle={`What ${player.nextGame.opponentName ?? opp} allows by position · 1st = toughest, ${ordinal(n)} = softest`} icon={<Shield size={15} />} info="matchup">
      {!hasAny ? (
        <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-muted">
          No defensive rankings are available for {player.nextGame.opponentName ?? opp} yet. Edge Scores for this player use a neutral matchup until they are.
        </p>
      ) : (
        <>
          <div className="mb-4 rounded-2xl border border-white/[0.08] bg-white/[0.03] px-4 py-3 text-sm">
            <span className="font-display font-semibold text-text">vs {player.position}:</span> <span className="text-slate-300 num">{summary}</span>
          </div>

          <div className="-mx-1 overflow-x-auto px-1 no-scrollbar">
            <table className="selectable w-full border-separate border-spacing-1.5 text-center text-xs">
              <caption className="sr-only">
                Defensive rank of {opp} against each position and stat. 1st is the toughest matchup.
              </caption>
              <thead>
                <tr>
                  <th className="w-10" scope="col">
                    <span className="sr-only">Position</span>
                  </th>
                  {stats.map((s) => (
                    <th key={s} scope="col" className={cn('px-1 pb-1 font-semibold', s === market ? 'text-accent' : 'text-muted')}>
                      {MARKETS[s].short}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {positions.map((pos) => {
                  const ranks = ranksFor(pos);
                  const isMine = pos === player.position;
                  return (
                    <tr key={pos}>
                      <th scope="row" className={cn('rounded-full px-2 py-1 text-[11px] font-bold', isMine ? 'bg-text text-ink' : 'text-muted')}>
                        {pos}
                      </th>
                      {stats.map((s) => {
                        const r = ranks[s];
                        return (
                          <td key={s} className="p-0">
                            {r ? (
                              <span
                                className={cn(
                                  'inline-flex min-w-[42px] justify-center rounded-full border px-2 py-1 font-semibold num',
                                  rankTone(r, n),
                                  !isMine && 'opacity-50',
                                  isMine && s === market && 'ring-2 ring-accent/60 ring-offset-1 ring-offset-surface',
                                )}
                                title={`${opp} allows the ${ordinal(r)}-fewest ${MARKETS[s].label.toLowerCase()} to ${pos}s (of ${n})`}
                              >
                                {ordinal(r)}
                              </span>
                            ) : (
                              <span className="inline-flex min-w-[42px] justify-center rounded-full border border-dashed border-white/10 px-2 py-1 text-slate-600" title="No data">
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-muted">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-accent" /> Soft
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-slate-400" /> Neutral
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-neg" /> Tough
            </span>
          </div>
        </>
      )}
    </Bento>
  );
}
