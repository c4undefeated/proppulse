import { AlertTriangle } from 'lucide-react';
import type { Player } from '../data/types';
import { useData } from '../context/DataContext';
import { cn } from '../lib/cn';

const TONE: Record<Player['status'], string> = {
  Active: 'border-pos/30 bg-pos/10 text-pos',
  Questionable: 'border-warn/40 bg-warn/10 text-warn',
  Doubtful: 'border-orange-400/40 bg-orange-400/10 text-orange-300',
  Out: 'border-neg/40 bg-neg/10 text-neg',
};

const SOURCE: Record<string, string> = {
  espn: 'ESPN',
  nba_official: "the NBA's official report",
  fpl: 'Fantasy Premier League',
  fotmob: 'FotMob',
  conference_report: 'the conference report',
};

const day = (d: string) => new Date(`${d.length === 10 ? `${d}T12:00:00` : d}`).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** "Ankle · back ~Dec 22" (null when the report has nothing beyond the status). */
export function injuryDetail(player: Player): string | null {
  const i = player.injury;
  if (!i) return null;
  const parts = [i.note, i.returns ? `back ~${day(i.returns)}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** Tooltip text: where the status comes from and since when. */
export function injuryTitle(player: Player, demo: boolean): string {
  if (demo) return 'Simulated status (demo data) — not a real injury report';
  const i = player.injury;
  if (!i) return 'Not on the injury report (PropLine, refreshed every 30 min)';
  return `Injury report: ${i.label}${i.note ? ` · ${i.note}` : ''}${i.since ? ` since ${day(i.since)}` : ''} · source ${SOURCE[i.source ?? ''] ?? 'PropLine'}`;
}

/** The status badge: Active / Questionable / Doubtful / Out, in the report's own wording when there is one. */
export function StatusBadge({ player, className }: { player: Player; className?: string }) {
  const { demo } = useData();
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold', TONE[player.status], className)} title={injuryTitle(player, demo)}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {player.injury?.label ?? player.status}
      {demo && <span className="font-normal opacity-70">· sim</span>}
    </span>
  );
}

/** A warning line for a slip leg or an open pick whose player is not cleared to play. */
export function InjuryWarning({ player, className }: { player: Player | undefined; className?: string }) {
  const { demo } = useData();
  if (!player || player.status === 'Active') return null;
  const detail = injuryDetail(player);
  return (
    <p className={cn('flex items-start gap-1.5 text-[11px] font-semibold', player.status === 'Questionable' ? 'text-warn' : player.status === 'Doubtful' ? 'text-orange-300' : 'text-neg', className)} title={injuryTitle(player, demo)}>
      <AlertTriangle size={12} className="mt-0.5 shrink-0" />
      <span>
        {player.injury?.label ?? player.status}
        {detail && <span className="font-normal opacity-80"> · {detail}</span>}
        {demo && <span className="font-normal opacity-70"> · sim</span>}
      </span>
    </p>
  );
}
