import type { PickRecord, Side, StatKey } from '../data/types';
import { MARKETS } from '../data/constants';
import { useLive } from '../context/LiveContext';
import { fmtNum } from '../lib/analytics';
import { cn } from '../lib/cn';

type Leg = { playerId: string; market: StatKey; side: Side; line: number; custom?: boolean; eventId?: string | null };
type State = 'waiting' | 'live' | 'won' | 'lost' | 'void';

const BAR: Record<State, string> = { waiting: 'bg-white/20', live: 'bg-teal', won: 'bg-pos', lost: 'bg-neg', void: 'bg-white/20' };
const TEXT: Record<State, string> = { waiting: 'text-muted', live: 'text-teal', won: 'text-pos', lost: 'text-neg', void: 'text-muted' };

const when = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};

/**
 * One meter per leg / pick: the player's current number against the line. It fills as the stat
 * comes in, turns green and maxes out once the leg wins, and red once it loses. A pick the user
 * settled by hand shows that result even without a box score.
 */
export function LiveLegStatus({
  leg,
  startsAt,
  settled,
  className,
}: {
  leg: Leg;
  startsAt?: string | null;
  /** A pick's own status, so a result set by hand still colors the meter. */
  settled?: PickRecord['status'];
  className?: string;
}) {
  const { legLive } = useLive();
  const live = legLive(leg);
  const short = MARKETS[leg.market]?.short ?? leg.market;
  const value = live?.value ?? null;
  const ev = live?.event;

  let state: State = 'waiting';
  // A push shows like a void (grey, full stop) but keeps its own label.
  let push = live?.verdict === 'push';
  if (live && live.verdict !== 'pending') state = live.verdict === 'live' ? 'live' : live.verdict === 'push' ? 'void' : live.verdict;
  if (settled === 'won' || settled === 'lost' || settled === 'void') {
    state = settled;
    push = false;
  }
  if (settled === 'push') {
    state = 'void';
    push = true;
  }

  const pct = state === 'won' || state === 'lost' ? 100 : value === null ? 0 : Math.max(0, Math.min(100, (value / Math.max(leg.line, 0.5)) * 100));
  const final = ev?.status === 'final';
  const label =
    state === 'won'
      ? 'Hit'
      : state === 'lost'
        ? 'Missed'
        : state === 'void'
          ? push
            ? 'Push'
            : 'Void'
          : state === 'live'
            ? 'Live'
            : `Starts ${when(ev?.startsAt ?? startsAt) ?? 'soon'}`;
  const score =
    ev && ev.homeScore != null && ev.awayScore != null && ev.homeTeam && ev.awayTeam && ev.status !== 'upcoming'
      ? `${final ? 'Final' : 'Now'} · ${ev.awayTeam.split(' ').pop()} ${ev.awayScore}–${ev.homeScore} ${ev.homeTeam.split(' ').pop()}`
      : null;

  return (
    <div className={className} aria-live="polite">
      <div className="flex items-baseline justify-between gap-3 text-xs">
        <span className="num">
          <span className={cn('text-base font-bold', state === 'waiting' ? 'text-slate-400' : TEXT[state])}>{value === null ? '–' : fmtNum(value)}</span>
          <span className="text-muted">
            {' '}
            / {leg.side === 'over' ? fmtNum(leg.line) : `under ${fmtNum(leg.line)}`} {short}
          </span>
        </span>
        <span className={cn('inline-flex items-center gap-1.5 font-semibold', TEXT[state])}>
          {state === 'live' && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-teal" />}
          {label}
        </span>
      </div>
      <div
        className="mt-1.5 h-2.5 overflow-hidden rounded-full bg-white/[0.07]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={leg.line}
        aria-valuenow={value ?? 0}
        aria-valuetext={`${value ?? 0} of ${leg.line} ${short} · ${label}`}
        aria-label={`${short} progress`}
      >
        <div className={cn('h-full rounded-full transition-all duration-700', BAR[state])} style={{ width: `${pct}%` }} />
      </div>
      {score && <p className="mt-1 text-[11px] text-muted num">{score}</p>}
    </div>
  );
}
