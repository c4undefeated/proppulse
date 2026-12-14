import { CalendarClock, Ruler, Weight } from 'lucide-react';
import { LEAGUE_META } from '../../data/constants';
import type { Player, PropLine } from '../../data/types';
import { useData } from '../../context/DataContext';
import { cn } from '../../lib/cn';
import { gameTime, matchupLabel } from '../../lib/format';
import { EdgeRing } from '../ui/EdgeRing';
import { DemoTag, FreshBadge } from '../ui/Freshness';
import { PlayerAvatar } from '../ui/PlayerAvatar';

const STATUS_STYLE: Record<Player['status'], string> = {
  Active: 'border-pos/30 bg-pos/10 text-pos',
  Questionable: 'border-warn/40 bg-warn/10 text-warn',
  Doubtful: 'border-orange-400/40 bg-orange-400/10 text-orange-300',
  Out: 'border-neg/40 bg-neg/10 text-neg',
};

export function PlayerHeader({ player, edge, prop }: { player: Player; edge: number | null; prop: PropLine | null }) {
  const { demo } = useData();
  const g = player.nextGame;
  const league = LEAGUE_META[player.sport];

  return (
    <section className="selectable bento animate-float-in overflow-hidden">
      {/* soft team-colour wash behind the avatar */}
      <div aria-hidden className="pointer-events-none absolute inset-0 rounded-bento opacity-60" style={{ background: `radial-gradient(45% 90% at 0% 50%, ${player.teamColor}33, transparent 70%)` }} />
      <div className="relative flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
        <div className="flex items-center gap-4 sm:gap-5">
          <PlayerAvatar player={player} size="lg" ring />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{player.name}</h2>
              <span
                className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', STATUS_STYLE[player.status])}
                title={demo ? 'Simulated status (demo data) — not a real injury report' : 'Player status from the data provider'}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {player.status}
                {demo && <span className="font-normal opacity-70">· sim</span>}
              </span>
            </div>
            <p className="mt-1 text-sm text-muted">
              {player.teamName} · {player.position}
              {player.jersey > 0 && ` · #${player.jersey}`}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1 text-xs text-slate-300">
                {league.emoji} {player.sport} · {league.full}
              </span>
              {player.height && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1 text-xs text-slate-300">
                  <Ruler size={12} className="text-slate-500" /> {player.height}
                </span>
              )}
              {player.weight > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] px-3 py-1 text-xs text-slate-300">
                  <Weight size={12} className="text-slate-500" /> {player.weight} lbs
                </span>
              )}
              <DemoTag />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 md:justify-end">
          <div className="flex items-center gap-3 rounded-full border border-white/[0.08] bg-white/[0.03] py-1.5 pl-1.5 pr-4">
            <span className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.06] text-teal">
              <CalendarClock size={18} />
            </span>
            <span className="leading-tight">
              <span className="eyebrow block">{g.event ?? (player.sport === 'UFC' ? 'Next fight' : 'Next game')}</span>
              <span className="block font-display text-sm font-semibold">{matchupLabel(player)}</span>
              <span className="block text-xs text-muted num">{gameTime(player)}</span>
            </span>
          </div>
          {prop ? (
            <EdgeRing score={edge} />
          ) : (
            <span className="rounded-full border border-dashed border-white/15 px-4 py-2 text-xs text-muted">No line posted</span>
          )}
          {prop && <FreshBadge at={prop.updatedAt} />}
        </div>
      </div>
    </section>
  );
}
