import { Check, CircleSlash, Radio, X } from 'lucide-react';
import type { Side, StatKey } from '../data/types';
import { MARKETS } from '../data/constants';
import { useLive } from '../context/LiveContext';
import { fmtNum } from '../lib/analytics';
import { cn } from '../lib/cn';

/**
 * Live / final status of one slip leg or pick: the player's current number against the line,
 * a progress bar while the game is on, and Hit / Missed / Void once it is decided.
 */
export function LiveLegStatus({ leg, className }: { leg: { playerId: string; market: StatKey; side: Side; line: number; eventId?: string | null }; className?: string }) {
  const { legLive } = useLive();
  const live = legLive(leg);
  if (!live || live.verdict === 'pending') return null;
  const { verdict, value, event } = live;
  const short = MARKETS[leg.market]?.short ?? leg.market;
  const final = event.status === 'final';
  const score =
    event.homeScore != null && event.awayScore != null && event.homeTeam && event.awayTeam
      ? `${event.awayTeam.split(' ').pop()} ${event.awayScore} – ${event.homeScore} ${event.homeTeam.split(' ').pop()}`
      : null;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, (value / Math.max(leg.line, 0.5)) * 100));
  const tone = verdict === 'won' ? 'text-accent' : verdict === 'lost' ? 'text-neg' : verdict === 'void' ? 'text-muted' : 'text-teal';
  const label =
    verdict === 'won' ? (final ? 'Hit' : 'Hit · locked in') : verdict === 'lost' ? (final ? 'Missed' : 'Missed · over the line') : verdict === 'void' ? (event.status === 'final' ? "Void · didn't play" : `Void · ${event.status}`) : 'Live';
  const Icon = verdict === 'won' ? Check : verdict === 'lost' ? X : verdict === 'void' ? CircleSlash : Radio;

  return (
    <div className={cn('rounded-2xl border border-white/[0.08] bg-black/20 px-3 py-2', className)} aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
        <span className={cn('inline-flex items-center gap-1.5 font-semibold', tone)}>
          <Icon size={13} className={verdict === 'live' ? 'animate-pulse' : undefined} /> {label}
        </span>
        <span className="num text-slate-300">
          {value === null ? '—' : fmtNum(value)} <span className="text-muted">/ {leg.side === 'over' ? '≥' : '<'} {fmtNum(leg.line)} {short}</span>
        </span>
      </div>
      {verdict === 'live' && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]" role="progressbar" aria-valuemin={0} aria-valuemax={leg.line} aria-valuenow={value ?? 0} aria-label={`${short} progress`}>
          <div className={cn('h-full rounded-full transition-all duration-700', leg.side === 'over' ? 'bg-accent' : 'bg-teal')} style={{ width: `${pct}%` }} />
        </div>
      )}
      {score && <p className="mt-1 text-[11px] text-muted num">{final ? 'Final' : 'In progress'} · {score}</p>}
    </div>
  );
}
