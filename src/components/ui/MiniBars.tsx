import type { Side } from '../../data/types';
import { isHit } from '../../lib/analytics';
import { C } from '../../lib/theme';

/** Compact last-N hit/miss bars (input most-recent first; drawn oldest → newest). */
export function MiniBars({ values, line, side, height = 32 }: { values: number[]; line: number; side: Side; height?: number }) {
  const vals = [...values].reverse();
  const max = Math.max(line * 1.4, ...vals, 1);
  const hits = vals.filter((v) => isHit(v, line, side)).length;
  return (
    <div className="flex items-end gap-[3px]" style={{ height }} role="img" aria-label={`${hits} of the last ${vals.length} games cleared ${line}`}>
      {vals.map((v, i) => {
        const hit = isHit(v, line, side);
        return (
          <span
            key={i}
            className="w-[6px] rounded-t-full"
            style={{ height: `${Math.max(8, (v / max) * 100)}%`, background: hit ? C.accent : C.neg, opacity: hit ? 1 : 0.75 }}
            title={`${v}`}
          />
        );
      })}
    </div>
  );
}
