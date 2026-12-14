import { C } from '../../lib/theme';
import { cn } from '../../lib/cn';

export const edgeTone = (score: number) =>
  score >= 70
    ? { color: C.accent, label: 'Strong' }
    : score >= 55
      ? { color: C.teal, label: 'Lean' }
      : score >= 40
        ? { color: C.muted, label: 'Neutral' }
        : { color: C.neg, label: 'Weak' };

/** 0–100 Edge Score bubble; `null` (no game logs to score) renders an empty ring with "—". */
export function EdgeRing({ score, size = 'md', showLabel = true, className }: { score: number | null; size?: 'sm' | 'md' | 'lg'; showLabel?: boolean; className?: string }) {
  const tone = score === null ? { color: C.muted, label: 'No data' } : edgeTone(score);
  const dim = size === 'lg' ? 64 : size === 'md' ? 44 : 34;
  return (
    <span
      className={cn('inline-flex items-center gap-2.5 rounded-full', showLabel && 'border border-white/[0.08] bg-white/[0.03] py-1 pl-1 pr-4', className)}
      role="img"
      aria-label={score === null ? 'Edge Score unavailable: no game logs yet' : `Edge Score ${score} of 100, ${tone.label}`}
    >
      <span
        className="relative grid shrink-0 place-items-center rounded-full"
        style={{ width: dim, height: dim, background: `conic-gradient(${tone.color} ${(score ?? 0) * 3.6}deg, rgba(255,255,255,0.08) 0deg)` }}
      >
        <span className="absolute inset-[3px] rounded-full bg-surface" />
        <span className={cn('relative font-display font-bold num', size === 'lg' ? 'text-xl' : size === 'md' ? 'text-sm' : 'text-[11px]')} style={{ color: tone.color }}>
          {score ?? '—'}
        </span>
      </span>
      {showLabel && (
        <span className="leading-tight">
          <span className="eyebrow block">Edge Score</span>
          <span className="block text-sm font-semibold" style={{ color: tone.color }}>
            {tone.label}
          </span>
        </span>
      )}
    </span>
  );
}
