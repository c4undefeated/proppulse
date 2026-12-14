import { Gauge } from 'lucide-react';
import { BOOKS } from '../../data/constants';
import type { BookKey } from '../../data/types';
import { fmtOdds, fmtPct, type EdgeBreakdown as EB } from '../../lib/analytics';
import { Bento } from '../ui/Bento';
import { EdgeRing } from '../ui/EdgeRing';

const Bar = ({ label, value, max, color, detail }: { label: string; value: number; max: number; color: string; detail: string }) => (
  <div>
    <div className="mb-1.5 flex items-center justify-between text-xs">
      <span className="font-medium text-white/75">{label}</span>
      <span className="text-white/45 num">
        {detail} · <span className="font-semibold text-white">{value.toFixed(1)}</span>/{max}
      </span>
    </div>
    <div className="h-2.5 overflow-hidden rounded-full bg-white/[0.06]">
      <div className="h-full rounded-full transition-all duration-500" style={{ width: `${(value / max) * 100}%`, background: color, boxShadow: `0 0 10px ${color}66` }} />
    </div>
  </div>
);

export function EdgeBreakdownCard({ edge, hitRate, rankLabel, bestBook, bestOdds }: { edge: EB; hitRate: number; rankLabel: string; bestBook: BookKey; bestOdds: number }) {
  return (
    <Bento title="Edge Score" subtitle="Hit rate + matchup rank + odds value, live with your filters" icon={<Gauge size={15} />}>
      <div className="flex items-center gap-4">
        <EdgeRing score={edge.score} size="lg" />
      </div>
      <div className="mt-5 space-y-3.5">
        <Bar label="Hit rate" value={edge.hitPts} max={45} color="#BBFF00" detail={fmtPct(hitRate)} />
        <Bar label="Matchup" value={edge.matchupPts} max={30} color="#8B5CF6" detail={rankLabel} />
        <Bar
          label="Odds value"
          value={edge.valuePts}
          max={25}
          color="#00E5FF"
          detail={`${fmtOdds(bestOdds)} ${BOOKS[bestBook].abbr} → ${fmtPct(edge.impliedProb)} implied`}
        />
      </div>
      <p className="mt-4 rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-xs leading-relaxed text-white/55">
        {edge.valueEdge >= 0 ? (
          <>
            Hit rate beats the best price's implied probability by <span className="font-semibold text-volt">{fmtPct(edge.valueEdge, 1)}</span>.
          </>
        ) : (
          <>
            Best price implies <span className="font-semibold text-coral">{fmtPct(-edge.valueEdge, 1)}</span> more than this sample hits — no value at this number.
          </>
        )}
      </p>
    </Bento>
  );
}
