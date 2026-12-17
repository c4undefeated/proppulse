import type { Side } from '../../data/types';
import { isHit, isPush } from '../../lib/analytics';
import { C } from '../../lib/theme';

/** Compact last-N hit/miss/push bars against a sportsbook line (input most-recent first; drawn oldest → newest). */
export function MiniBars({ values, line, side, height = 32 }: { values: number[]; line: number; side: Side; height?: number }) {
  const vals = [...values].reverse();
  const max = Math.max(line * 1.4, ...vals, 1);
  const hits = vals.filter((v) => isHit(v, line, side)).length;
  const pushes = vals.filter((v) => isPush(v, line)).length;
  return (
    <div
      className="flex items-end gap-[3px]"
      style={{ height }}
      role="img"
      aria-label={`${hits} of the last ${vals.length - pushes} decided games ${side === 'over' ? 'went over' : 'stayed under'} ${line}${pushes ? `, ${pushes} push` : ''}`}
    >
      {vals.map((v, i) => {
        const hit = isHit(v, line, side);
        if (isPush(v, line)) {
          return <span key={i} className="w-[6px] rounded-t-full" style={{ height: `${Math.max(8, (v / max) * 100)}%`, background: C.muted, opacity: 0.6 }} title={`${v} · push`} />;
        }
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
