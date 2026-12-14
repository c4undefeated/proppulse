import { AlertTriangle, Clock, FlaskConical, Radio } from 'lucide-react';
import { useData } from '../../context/DataContext';
import { cn } from '../../lib/cn';
import type { FreshKind } from '../../lib/freshness';

const STYLE: Record<FreshKind, string> = {
  demo: 'border-warn/30 bg-warn/10 text-warn',
  fresh: 'border-pos/30 bg-pos/10 text-pos',
  aging: 'border-white/10 bg-white/[0.05] text-slate-300',
  stale: 'border-neg/30 bg-neg/10 text-neg',
  unknown: 'border-white/10 bg-white/[0.05] text-slate-400',
};

const ICON: Record<FreshKind, typeof Clock> = {
  demo: FlaskConical,
  fresh: Radio,
  aging: Clock,
  stale: AlertTriangle,
  unknown: Clock,
};

/** Capture-time badge for a price or line. Always labels demo data as simulated. */
export function FreshBadge({ at, className, compact = false }: { at: string | null | undefined; className?: string; compact?: boolean }) {
  const { fresh } = useData();
  const f = fresh(at);
  const Icon = ICON[f.kind];
  return (
    <span
      className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold num', STYLE[f.kind], className)}
      title={f.detail}
    >
      <Icon size={10} strokeWidth={2.5} aria-hidden />
      {compact && f.kind === 'demo' ? 'Demo' : f.label}
      <span className="sr-only">. {f.detail}</span>
    </span>
  );
}

/** "DEMO" marker for headings of sections built entirely from simulated data. */
export function DemoTag({ className }: { className?: string }) {
  const { demo } = useData();
  if (!demo) return null;
  return (
    <span
      className={cn('inline-flex items-center gap-1 rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-warn', className)}
      title="Simulated demo data — not live sportsbook odds or real statistics"
    >
      <FlaskConical size={10} strokeWidth={2.5} aria-hidden /> Demo
    </span>
  );
}
