import { Shield } from 'lucide-react';
import { MARKETS, SPORT_POSITIONS, SPORT_STATS, TEAM_COUNT, ordinal } from '../../data/constants';
import type { Player, StatKey } from '../../data/types';
import type { DataIndex } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { Bento } from '../ui/Bento';

const KEY_STATS: Record<string, StatKey[]> = {
  QB: ['pass_yds', 'pass_tds', 'rush_yds'],
  RB: ['rush_yds', 'rec_yds', 'tds'],
  WR: ['rec_yds', 'rush_yds', 'tds'],
  TE: ['rec_yds', 'receptions', 'tds'],
  PG: ['pts', 'ast', 'threes'],
  SG: ['pts', 'threes', 'ast'],
  SF: ['pts', 'reb', 'ast'],
  PF: ['pts', 'reb', 'threes'],
  C: ['pts', 'reb', 'ast'],
};

export const rankTone = (rank: number, n: number) => {
  if (rank >= Math.ceil((n * 2) / 3)) return 'bg-volt/15 text-volt border-volt/30';
  if (rank <= Math.floor(n / 3)) return 'bg-coral/15 text-coral border-coral/30';
  return 'bg-white/[0.05] text-white/75 border-white/10';
};

export function MatchupMatrix({ player, index, market }: { player: Player; index: DataIndex; market: StatKey }) {
  const opp = player.nextGame.opponent;
  const n = TEAM_COUNT[player.sport];
  const stats = SPORT_STATS[player.sport];
  const positions = SPORT_POSITIONS[player.sport];
  const ranksFor = (pos: string) => index.defense.get(`${player.sport}:${opp}:${pos}`) ?? {};
  const mine = ranksFor(player.position);
  const summary = (KEY_STATS[player.position] ?? stats.slice(0, 3)).map((k) => `${MARKETS[k].short} ${ordinal(mine[k] ?? 0)}`).join(' • ');

  return (
    <Bento title="Opponent Matchup" subtitle={`Defensive rank vs. position · 1st = toughest, ${ordinal(n)} = softest`} icon={<Shield size={15} />}>
      <div className="mb-4 rounded-2xl border border-violet/30 bg-violet/10 px-4 py-3 text-sm">
        <span className="font-display font-bold text-white">
          {opp} vs {player.position}:
        </span>{' '}
        <span className="text-white/80 num">{summary}</span>
      </div>

      <div className="-mx-1 overflow-x-auto px-1 no-scrollbar">
        <table className="w-full border-separate border-spacing-1.5 text-center text-xs">
          <thead>
            <tr>
              <th className="w-10" />
              {stats.map((s) => (
                <th key={s} className={cn('px-1 pb-1 font-semibold', s === market ? 'text-cyan' : 'text-white/45')}>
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
                  <th className={cn('rounded-full px-2 py-1 text-[11px] font-bold', isMine ? 'bg-white text-obsidian' : 'text-white/45')}>{pos}</th>
                  {stats.map((s) => {
                    const r = ranks[s] ?? 0;
                    return (
                      <td key={s} className="p-0">
                        <span
                          className={cn(
                            'inline-flex min-w-[42px] justify-center rounded-full border px-2 py-1 font-semibold num transition-transform duration-200 hover:scale-110',
                            rankTone(r, n),
                            !isMine && 'opacity-55',
                            isMine && s === market && 'ring-2 ring-cyan/70 ring-offset-1 ring-offset-[#121621]',
                          )}
                          title={`${opp} allows the ${ordinal(r)}-most ${MARKETS[s].label.toLowerCase()} to ${pos}s`}
                        >
                          {ordinal(r)}
                        </span>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-white/45">
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-volt" /> Soft (target overs)</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-white/40" /> Neutral</span>
        <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-coral" /> Tough (lean unders)</span>
      </div>
    </Bento>
  );
}
