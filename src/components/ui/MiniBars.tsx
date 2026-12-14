import type { Side } from '../../data/types';
import { isHit } from '../../lib/analytics';

/** Compact last-N hit/miss bars (input most-recent first; drawn oldest → newest). */
export function MiniBars({ values, line, side, height = 32 }: { values: number[]; line: number; side: Side; height?: number }) {
  const vals = [...values].reverse();
  const max = Math.max(line * 1.4, ...vals, 1);
  return (
    <div className="flex items-end gap-[3px]" style={{ height }} aria-label={`Last ${vals.length} games`}>
      {vals.map((v, i) => {
        const hit = isHit(v, line, side);
        return (
          <span
            key={i}
            className="w-[6px] rounded-t-full"
            style={{
              height: `${Math.max(8, (v / max) * 100)}%`,
              background: hit ? '#BBFF00' : 'rgba(255,77,109,0.8)',
              boxShadow: hit ? '0 0 6px rgba(187,255,0,0.35)' : undefined,
            }}
            title={`${v}`}
          />
        );
      })}
    </div>
  );
}
