import { FlaskConical, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../../lib/cn';
import { API_BASE } from '../../lib/dataSource';
import { PillGroup } from '../ui/Pill';

interface Metrics {
  n: number;
  baseRate: number | null;
  meanPrediction: number | null;
  brier: number | null;
  brierReference: number | null;
  brierSkill: number | null;
  logLoss: number | null;
  ece: number | null;
  mce: number | null;
  bins: { from: number; to: number; n: number; meanPrediction: number; observed: number }[];
}

interface EdgeBucket {
  label: string;
  n: number;
  pushes: number;
  hitRate: number | null;
  impliedProbability: number | null;
  hitRateMinusImplied: number | null;
  roiFlatStake: number | null;
  standardError: number | null;
}

interface BacktestResponse {
  ok: boolean;
  error?: string;
  window: { from: string; to: string; sport: string | null };
  archive: { props: number; oldestGame: string | null };
  report: {
    counts: {
      props: number;
      noOutcome: number;
      pushes: number;
      noHistory: number;
      scored: number;
      verified?: number;
      staleClose?: number;
      uncertain?: { adjacentDate: number; teamsUnknown: number; doubleheader: number; ambiguous: number };
    };
    models: Record<string, Metrics>;
    commonSample: Record<string, Metrics>;
    bySide?: Record<'over' | 'under', { models: Record<string, Metrics>; commonSample: Record<string, Metrics> }>;
    edge: EdgeBucket[];
    correlation: { pairs: number; independent: Metrics; withLift: Metrics; bySides?: Record<string, { pairs: number; independent: Metrics; withLift: Metrics }> };
    caveats: string[];
  };
}

const MODEL_LABEL: Record<string, string> = {
  app: 'App (L20 blended with market)',
  market: 'Market anchor (Pinnacle no-vig, else best price)',
  pinnacle: 'Pinnacle no-vig only',
  l20: 'Raw L20 hit rate',
  laplace: 'L20 (hits + 1) / (games + 2)',
};

type Side = 'both' | 'over' | 'under';
const SIDES: [Side, string][] = [
  ['both', 'Both sides'],
  ['over', 'Overs'],
  ['under', 'Unders'],
];

const pct = (v: number | null, d = 1) => (v === null ? '—' : `${(v * 100).toFixed(d)}%`);
const num = (v: number | null, d = 4) => (v === null ? '—' : v.toFixed(d));

function MetricsTable({ rows }: { rows: [string, Metrics][] }) {
  return (
    <table className="w-full min-w-[560px] text-left text-sm">
      <thead className="text-[11px] uppercase tracking-wide text-muted">
        <tr>
          <th className="py-2 pr-3 font-semibold">Model</th>
          <th className="py-2 pr-3 font-semibold">Props</th>
          <th className="py-2 pr-3 font-semibold" title="Mean squared error of the probability; lower is better">Brier</th>
          <th className="py-2 pr-3 font-semibold" title="1 − Brier ÷ Brier of always predicting the base rate; above 0 beats it">Skill</th>
          <th className="py-2 pr-3 font-semibold">Log loss</th>
          <th className="py-2 font-semibold" title="Expected calibration error: average gap between predicted and observed hit rate (10 bins)">Calibration error</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, m]) => (
          <tr key={k} className="border-t border-white/[0.06] num">
            <td className="py-2 pr-3 font-sans">{MODEL_LABEL[k] ?? k}</td>
            <td className="py-2 pr-3">{m.n.toLocaleString()}</td>
            <td className="py-2 pr-3">{num(m.brier)}</td>
            <td className={cn('py-2 pr-3', m.brierSkill !== null && (m.brierSkill > 0 ? 'text-pos' : 'text-neg'))}>{num(m.brierSkill, 3)}</td>
            <td className="py-2 pr-3">{num(m.logLoss)}</td>
            <td className="py-2">{pct(m.ece)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Owner-only model backtest (api/admin-backtest.php): the app's probabilities vs. what happened,
 * from the archived pre-game prices. Measures only — it changes nothing.
 */
export function ModelCheck() {
  const [days, setDays] = useState(30);
  const [side, setSide] = useState<Side>('both');
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<BacktestResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/admin-backtest.php?days=${days}`, { cache: 'no-store', credentials: 'same-origin', headers: { Accept: 'application/json' } });
      const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as BacktestResponse;
      if (!res.ok || !json.ok) throw new Error(json.error || `HTTP ${res.status}`);
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Backtest failed');
    } finally {
      setBusy(false);
    }
  };

  const r = data?.report;
  const sideData = r && side !== 'both' && r.bySide ? r.bySide[side] : null;
  const models = sideData?.models ?? r?.models ?? {};
  const common = sideData?.commonSample ?? r?.commonSample ?? {};
  const corrKey = side === 'over' ? 'over+over' : side === 'under' ? 'under+under' : null;
  const corr = (corrKey && r?.correlation.bySides?.[corrKey]) || r?.correlation;
  const unc = r?.counts.uncertain;
  const uncertainTotal = unc ? unc.adjacentDate + unc.teamsUnknown + unc.doubleheader + unc.ambiguous : 0;
  return (
    <section className="bento mt-4" aria-labelledby="model-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="model-title" className="bento-title">
          <FlaskConical size={16} className="text-accent" /> Model check (backtest)
        </h2>
        <div className="flex items-center gap-2">
          <select className="rounded-full border border-white/15 bg-black/30 px-3 py-1.5 text-sm" value={days} onChange={(e) => setDays(Number(e.target.value))} aria-label="Backtest window">
            {[7, 30, 90, 365].map((d) => (
              <option key={d} value={d}>
                Last {d} days
              </option>
            ))}
          </select>
          <button className="pill pill-volt" onClick={run} disabled={busy}>
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : <FlaskConical size={15} />} Run backtest
          </button>
        </div>
      </div>
      <p className="mt-2 text-sm text-muted">
        Scores the app's hit chances against real results, using each prop's last pre-game prices and only games played before it. Lower Brier and calibration error are better; skill above 0 beats guessing the base rate. Measures the model — changes nothing.
      </p>
      {error && (
        <p role="alert" className="mt-3 rounded-2xl border border-neg/25 bg-neg/[0.08] p-3 text-sm text-rose-100">
          {error}
        </p>
      )}
      {data && r && (
        <div className="mt-4 space-y-5">
          <p className="text-sm text-muted num">
            {data.window.from} → {data.window.to} · {r.counts.props.toLocaleString()} props archived in window · {r.counts.scored.toLocaleString()} scored · {r.counts.pushes} push · {r.counts.noOutcome} without a box score ·{' '}
            {r.counts.noHistory} without prior games · archive holds {data.archive.props.toLocaleString()} props{data.archive.oldestGame ? ` since ${data.archive.oldestGame.slice(0, 10)}` : ''}
          </p>
          {unc && (uncertainTotal > 0 || (r.counts.staleClose ?? 0) > 0) && (
            <p className="text-xs text-muted num">
              Left out as uncertain: {uncertainTotal} ({unc.doubleheader} doubleheader · {unc.adjacentDate} only a neighbouring day's box score · {unc.teamsUnknown} teams not recorded · {unc.ambiguous} box score from another game) · {r.counts.staleClose ?? 0} closing prices captured too long before the start
            </p>
          )}
          {r.bySide && <PillGroup ariaLabel="Side to score" size="sm" value={side} onChange={setSide} options={SIDES.map(([value, label]) => ({ value, label }))} />}
          {r.counts.scored === 0 ? (
            <p className="rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm text-amber-100/90">
              Not enough settled props in this window yet. Pre-game prices are archived from every odds sync; results fill in as games finish and box scores sync.
            </p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <p className="eyebrow mb-1">Same props for every model (with prior games)</p>
                <MetricsTable rows={Object.entries(common)} />
              </div>
              <div className="overflow-x-auto">
                <p className="eyebrow mb-1">Each model on every prop it can price</p>
                <MetricsTable rows={Object.entries(models)} />
              </div>
              <div className="overflow-x-auto">
                <p className="eyebrow mb-1">Edge Score buckets (side the Board shows, best price)</p>
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="text-[11px] uppercase tracking-wide text-muted">
                    <tr>
                      <th className="py-2 pr-3 font-semibold">Edge</th>
                      <th className="py-2 pr-3 font-semibold">Props</th>
                      <th className="py-2 pr-3 font-semibold">Hit rate</th>
                      <th className="py-2 pr-3 font-semibold">Price implied</th>
                      <th className="py-2 pr-3 font-semibold">Hit − implied</th>
                      <th className="py-2 font-semibold">ROI (1u flat)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.edge.map((e) => (
                      <tr key={e.label} className="border-t border-white/[0.06] num">
                        <td className="py-2 pr-3 font-sans">{e.label}</td>
                        <td className="py-2 pr-3">
                          {e.n}
                          {e.pushes ? <span className="text-muted"> +{e.pushes} push</span> : null}
                        </td>
                        <td className="py-2 pr-3">
                          {pct(e.hitRate)}
                          {e.standardError !== null && <span className="text-muted"> ±{pct(e.standardError * 2, 0)}</span>}
                        </td>
                        <td className="py-2 pr-3">{pct(e.impliedProbability)}</td>
                        <td className={cn('py-2 pr-3', e.hitRateMinusImplied !== null && (e.hitRateMinusImplied > 0 ? 'text-pos' : 'text-neg'))}>{pct(e.hitRateMinusImplied)}</td>
                        <td className={cn('py-2', e.roiFlatStake !== null && (e.roiFlatStake > 0 ? 'text-pos' : 'text-neg'))}>{pct(e.roiFlatStake)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="overflow-x-auto">
                <p className="eyebrow mb-1">
                  Same-game correlation: {corrKey ? (side === 'over' ? 'both overs hit' : 'both unders hit') : r.correlation.bySides ? 'both legs hit, every over/under combination' : 'both overs hit'} ({corr!.pairs.toLocaleString()}{' '}
                  pairs with 5+ decided shared games)
                </p>
                <MetricsTable
                  rows={[
                    ['Independent (no adjustment)', corr!.independent],
                    ['With the slip\u2019s co-hit lift', corr!.withLift],
                  ]}
                />
              </div>
            </>
          )}
          <ul className="list-disc space-y-1 pl-5 text-xs text-muted">
            {r.caveats.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
