import { cn } from '../../lib/cn';

export const edgeTone = (score: number) =>
  score >= 70 ? { color: '#BBFF00', label: 'Strong' } : score >= 55 ? { color: '#00E5FF', label: 'Lean' } : score >= 40 ? { color: '#8B5CF6', label: 'Neutral' } : { color: '#FF4D6D', label: 'Fade' };

/** 0–100 Edge Score pill with a conic progress ring. */
export function EdgeRing({ score, size = 'md', showLabel = true, className }: { score: number; size?: 'sm' | 'md' | 'lg'; showLabel?: boolean; className?: string }) {
  const tone = edgeTone(score);
  const dim = size === 'lg' ? 64 : size === 'md' ? 44 : 32;
  return (
    <span className={cn('inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.04] py-1 pl-1', showLabel ? 'pr-4' : 'pr-1', className)}>
      <span
        className="relative grid shrink-0 place-items-center rounded-full"
        style={{
          width: dim,
          height: dim,
          background: `conic-gradient(${tone.color} ${score * 3.6}deg, rgba(255,255,255,0.08) 0deg)`,
          boxShadow: `0 0 18px ${tone.color}40`,
        }}
      >
        <span className="absolute inset-[3px] rounded-full bg-[#0E121B]" />
        <span className={cn('relative font-display font-bold num', size === 'lg' ? 'text-xl' : size === 'md' ? 'text-sm' : 'text-[11px]')} style={{ color: tone.color }}>
          {score}
        </span>
      </span>
      {showLabel && (
        <span className="leading-tight">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Edge Score</span>
          <span className="block text-sm font-semibold" style={{ color: tone.color }}>
            {tone.label}
          </span>
        </span>
      )}
    </span>
  );
}
