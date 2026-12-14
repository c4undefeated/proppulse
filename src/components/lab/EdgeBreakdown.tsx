import { Gauge } from 'lucide-react';
import { BOOKS } from '../../data/constants';
import type { BookKey } from '../../data/types';
import { fmtOdds, fmtPct, type EdgeBreakdown as EB } from '../../lib/analytics';
import { C } from '../../lib/theme';
import { Bento } from '../ui/Bento';
import { EdgeRing } from '../ui/EdgeRing';

const Bar = ({ label, value, max, color, detail }: { label: string; value: number; max: number; color: string; detail: string }) => (
  <div>
    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
      <span className="font-medium text-slate-300">{label}</span>
      <span className="truncate text-right text-muted num">
        {detail} · <span className="font-semibold text-text">{value.toFixed(1)}</span>/{max}
      </span>
    </div>
    <div className="h-2 overflow-hidden rounded-full bg-white/[0.06]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={Math.round(value * 10) / 10}>
      <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${(value / max) * 100}%`, background: color }} />
    </div>
  </div>
);

export function EdgeBreakdownCard({
  edge,
  hitRate,
  sampleLabel,
  rankLabel,
  bestBook,
  bestOdds,
}: {
  edge: EB;
  hitRate: number;
  sampleLabel: string;
  rankLabel: string;
  bestBook: BookKey;
  bestOdds: number;
}) {
  return (
    <Bento title="Edge Score" subtitle="Updates with your timeframe, split and threshold" icon={<Gauge size={15} />} info="edgeScore">
      <EdgeRing score={edge.score} size="lg" />
      <div className="mt-5 space-y-3.5">
        <Bar label="Hit rate (45)" value={edge.hitPts} max={45} color={C.accent} detail={`${fmtPct(hitRate)} · ${sampleLabel}`} />
        <Bar label="Matchup (30)" value={edge.matchupPts} max={30} color={C.teal} detail={rankLabel} />
        <Bar label="Odds value (25)" value={edge.valuePts} max={25} color={C.muted} detail={`${fmtOdds(bestOdds)} ${BOOKS[bestBook].abbr} → ${fmtPct(edge.impliedProb)} implied`} />
      </div>
      <p className="mt-4 rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-xs leading-relaxed text-muted">
        {edge.valueEdge >= 0 ? (
          <>
            This sample's hit rate is <span className="font-semibold text-accent">{fmtPct(edge.valueEdge, 1)}</span> above what the best price implies.
          </>
        ) : (
          <>
            The best price implies <span className="font-semibold text-neg">{fmtPct(-edge.valueEdge, 1)}</span> more than this sample hits — no value at this number.
          </>
        )}
        {edge.matchupAssumed && ' No defensive rank was available, so the matchup part uses a neutral mid-table rank.'} Past hit rates don't guarantee future results.
      </p>
    </Bento>
  );
}
