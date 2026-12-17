import { useEffect, useState } from 'react';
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
  /** False when no sportsbook line exists (the reset button is hidden). */
  hasLine?: boolean;
  min: number;
  max: number;
  step: number;
  marketShort: string;
  /** A research threshold ("≥ / <", no pushes); false at the posted line ("O / U", whole numbers push). */
  inclusive?: boolean;
}

export function ThresholdControl({ threshold, onThreshold, side, onSide, line, hasLine = true, min, max, step, marketShort, inclusive = true }: ThresholdControlProps) {
  // − / + and the slider snap onto the `step` grid anchored at `min`; a typed value is kept as typed.
  // No upper cap: the Lab raises `max` to fit the threshold, so + can keep going.
  const set = (v: number) => onThreshold(Math.max(min, +(min + Math.round((v - min) / step) * step).toFixed(2)));
  const pct = Math.min(100, Math.max(0, ((threshold - min) / (max - min || 1)) * 100));

  return (
    <div className="bento-inset flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:gap-4">
      <div className="flex shrink-0 rounded-full border border-white/10 bg-black/25 p-1" role="radiogroup" aria-label="Direction">
        {(['over', 'under'] as Side[]).map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={side === s}
            onClick={() => onSide(s)}
            className={cn(
              'min-h-[36px] flex-1 rounded-full px-4 text-sm font-semibold transition-colors duration-200',
              side === s ? (s === 'over' ? 'bg-accent text-ink' : 'bg-teal text-ink') : 'text-muted hover:text-text',
            )}
          >
            {s === 'over' ? 'Over' : 'Under'}
          </button>
        ))}
      </div>

      <div className="flex min-w-0 flex-1 items-center gap-2">
        <button className="icon-btn h-10 w-10 shrink-0" onClick={() => set(threshold - step)} aria-label="Decrease threshold">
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
        <button className="icon-btn h-10 w-10 shrink-0" onClick={() => set(threshold + step)} aria-label="Increase threshold">
          <Plus size={16} />
        </button>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <label className="flex items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] py-1 pl-3 pr-1">
          <span className="text-xs font-semibold text-muted">{inclusive ? (side === 'over' ? '≥' : '<') : side === 'over' ? 'O' : 'U'}</span>
          <ThresholdInput value={threshold} min={min} onChange={onThreshold} />
        </label>
        {hasLine && (
          <button className="pill pill-sm pill-idle" onClick={() => onThreshold(line)} title="Reset to the current sportsbook line" disabled={threshold === line}>
            <RotateCcw size={12} /> Line {fmtNum(line)}
          </button>
        )}
      </div>
    </div>
  );
}

const parse = (text: string): number | null => {
  const t = text.trim().replace(',', '.');
  if (!/^-?\d*\.?\d*$/.test(t) || !/\d/.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
};

/**
 * Free-typed threshold: the text is the user's while they type ("", "12.", "0.5" are all fine);
 * every value that parses is applied at once, and the box shows the real threshold again on blur.
 */
function ThresholdInput({ value, min, onChange }: { value: number; min: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  // Follow outside changes (− / +, the slider, Line reset) without clobbering what is being typed.
  useEffect(() => {
    if (parse(text) !== value) setText(String(value));
  }, [value]);
  return (
    <input
      type="text"
      inputMode="decimal"
      enterKeyHint="done"
      autoComplete="off"
      className="w-16 bg-transparent text-center font-display text-base font-bold text-text outline-none num"
      value={text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        const v = parse(t);
        if (v !== null && v >= min) onChange(+v.toFixed(2));
      }}
      onBlur={() => setText(String(value))}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
      aria-label="Threshold value"
    />
  );
}
