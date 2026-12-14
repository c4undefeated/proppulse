import { CalendarClock, Ruler, Weight } from 'lucide-react';
import { LEAGUE_META } from '../../data/constants';
import type { Player } from '../../data/types';
import { cn } from '../../lib/cn';
import { EdgeRing } from '../ui/EdgeRing';
import { PlayerAvatar } from '../ui/PlayerAvatar';

const STATUS_STYLE: Record<Player['status'], string> = {
  Active: 'border-volt/50 bg-volt/15 text-volt shadow-volt',
  Questionable: 'border-amber-300/50 bg-amber-300/15 text-amber-200',
  Doubtful: 'border-orange-400/50 bg-orange-400/15 text-orange-300',
  Out: 'border-coral/50 bg-coral/15 text-coral',
};

export function PlayerHeader({ player, edge }: { player: Player; edge: number }) {
  const g = player.nextGame;
  const matchup =
    player.sport === 'UFC'
      ? `vs. ${g.opponentName ?? g.opponent}`
      : g.home
        ? `${player.team} vs. ${g.opponent}`
        : `${player.team} @ ${g.opponent}`;
  const league = LEAGUE_META[player.sport];
  const date = new Date(g.startsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'America/New_York' });

  return (
    <div className="relative">
      {/* radial ambient glow behind the active player card */}
      <div
        aria-hidden
        className="pointer-events-none absolute -inset-x-6 -inset-y-10 -z-10 opacity-70 blur-3xl"
        style={{ background: `radial-gradient(50% 60% at 20% 50%, ${player.teamColor}55, transparent 70%), radial-gradient(40% 60% at 80% 40%, rgba(187,255,0,0.12), transparent 70%)` }}
      />
      <section className="bento animate-float-in overflow-hidden">
        <div className="flex flex-col gap-5 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-4 sm:gap-5">
            <PlayerAvatar player={player} size="lg" ring />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-bold tracking-tight sm:text-3xl">{player.name}</h2>
                <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', STATUS_STYLE[player.status])}>
                  <span className="h-1.5 w-1.5 animate-breathe rounded-full bg-current" />
                  {player.status}
                </span>
              </div>
              <p className="mt-1 text-sm text-white/55">
                {player.teamName} · {player.position}
                {player.jersey > 0 && ` · #${player.jersey}`}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-xs text-white/75">
                  <Ruler size={12} className="text-white/40" /> {player.height}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] px-3 py-1 text-xs text-white/75">
                  <Weight size={12} className="text-white/40" /> {player.weight} lbs
                </span>
                <span
                  className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold"
                  style={{ color: league.color, borderColor: `${league.color}55`, background: `${league.color}14`, boxShadow: `0 0 14px ${league.color}33` }}
                >
                  {league.emoji} {player.sport}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 md:justify-end">
            <div className="flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-1.5 pr-4">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-violet/20 text-violet-200">
                <CalendarClock size={18} />
              </span>
              <span className="leading-tight">
                <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">{g.event ?? (player.sport === 'UFC' ? 'Next Fight' : 'Next Game')} · {date}</span>
                <span className="block font-display text-sm font-semibold num">
                  {g.label} <span className="text-white/30">|</span> {matchup}
                </span>
              </span>
            </div>
            <EdgeRing score={edge} />
          </div>
        </div>
      </section>
    </div>
  );
}
