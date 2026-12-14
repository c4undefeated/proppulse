import { Minus, Plus, RotateCcw } from 'lucide-react';
import type { Side } from '../../data/types';
import { fmtNum } from '../../lib/analytics';
import { cn } from '../../lib/cn';

interface ThresholdControlProps {
  threshold: number;
  onThreshold: (v: number) => void;
  side: Side;
  onSide: (s: Side) => void;
  line: number;
  min: number;
  max: number;
  step: number;
  marketShort: string;
}

export function ThresholdControl({ threshold, onThreshold, side, onSide, line, min, max, step, marketShort }: ThresholdControlProps) {
  // Snap onto the grid anchored at `min` (which is aligned to the line, e.g. 0.5 for a 58.5 line).
  const set = (v: number) => onThreshold(Math.min(max, Math.max(min, min + Math.round((v - min) / step) * step)));
  const pct = ((threshold - min) / (max - min || 1)) * 100;

  return (
    <div className="bento-inset flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex shrink-0 rounded-full border border-white/10 bg-black/30 p-1" role="radiogroup" aria-label="Direction">
        {(['over', 'under'] as Side[]).map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={side === s}
            onClick={() => onSide(s)}
            className={cn(
              'flex-1 rounded-full px-4 py-1.5 text-sm font-semibold transition-all duration-300 active:scale-95',
              side === s ? (s === 'over' ? 'bg-violet text-white shadow-violet' : 'bg-cyan text-obsidian shadow-cyan') : 'text-white/55 hover:text-white',
            )}
            style={{ transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }}
          >
            {s === 'over' ? 'At Least' : 'Under'}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button className="icon-btn shrink-0" onClick={() => set(threshold - step)} aria-label="Decrease threshold">
          <Minus size={16} />
        </button>
        <input
          type="range"
          className="pill-range min-w-0 flex-1"
          min={min}
          max={max}
          step={step}
          value={threshold}
          onChange={(e) => set(Number(e.target.value))}
          style={{ ['--pct' as string]: `${pct}%` }}
          aria-label={`${marketShort} threshold`}
        />
        <button className="icon-btn shrink-0" onClick={() => set(threshold + step)} aria-label="Increase threshold">
          <Plus size={16} />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <label className="flex items-center gap-1 rounded-full border border-cyan/40 bg-cyan/10 py-1 pl-3 pr-1 text-cyan">
          <span className="text-xs font-semibold">{side === 'over' ? '≥' : '<'}</span>
          <input
            type="number"
            inputMode="decimal"
            className="no-spin w-16 bg-transparent text-center font-display text-base font-bold text-white outline-none num"
            value={threshold}
            step={step}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isNaN(v)) onThreshold(Math.min(max, Math.max(min, v)));
            }}
            aria-label="Threshold value"
          />
        </label>
        <button
          className={cn('pill pill-sm', threshold === line ? 'pill-idle opacity-50' : 'pill-idle')}
          onClick={() => onThreshold(line)}
          title="Reset to the current sportsbook line"
          disabled={threshold === line}
        >
          <RotateCcw size={12} /> Line {fmtNum(line)}
        </button>
      </div>
    </div>
  );
}
