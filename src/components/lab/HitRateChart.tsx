import { Bar, BarChart, CartesianGrid, Cell, LabelList, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { usageLabel } from '../../data/constants';
import type { Side, Sport } from '../../data/types';
import { fmtNum } from '../../lib/analytics';

export interface ChartDatum {
  key: string;
  value: number;
  date: string; // YYYY-MM-DD
  opponent: string;
  home: boolean;
  result: string;
  hit: boolean;
  /** Landed exactly on a whole-number sportsbook line: neither a hit nor a miss. */
  push?: boolean;
  margin: number;
  minutes: number | null;
  snaps: number | null;
  snapPct: number | null;
  absences: string[];
}

interface HitRateChartProps {
  data: ChartDatum[]; // chronological, oldest → newest
  threshold: number;
  side: Side;
  sport: Sport;
  position: string;
  marketShort: string;
  yMax: number;
  splitLabels: Record<string, string>;
  /** A research threshold ("≥ / <", no pushes) rather than the posted sportsbook line. */
  inclusive?: boolean;
}

const PUSH = '#94A3B8';

const shortDate = (iso: string) => {
  const [, m, d] = iso.split('-');
  return `${Number(m)}/${Number(d)}`;
};

export function HitRateChart({ data, threshold, side, sport, position, marketShort, yMax, splitLabels, inclusive = true }: HitRateChartProps) {
  const dense = data.length > 12;
  // Evenly spaced "nice" ticks (0/50/100/150, 0/1/2/3/4…) instead of Recharts' uneven defaults.
  const rawStep = yMax / 4;
  const mag = 10 ** Math.floor(Math.log10(Math.max(rawStep, 1e-9)));
  const tickStep = Math.max(1, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rawStep) ?? 10 * mag);
  const yTop = Math.ceil(yMax / tickStep) * tickStep;
  const yTicks = Array.from({ length: Math.round(yTop / tickStep) + 1 }, (_, i) => +(i * tickStep).toFixed(2));

  // ---------------------------------------------------------------- X-axis: opponent badge + date
  const OpponentTick = (props: { x?: number; y?: number; payload?: { index: number } }) => {
    const { x = 0, y = 0, payload } = props;
    const d = payload ? data[payload.index] : undefined;
    if (!d) return null;
    const label = `${d.home ? '' : '@'}${d.opponent}`;
    const w = Math.max(30, label.length * 6.6 + 10);
    return (
      <g transform={`translate(${x},${y + 6})`}>
        <rect x={-w / 2} y={0} width={w} height={18} rx={9} fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.12)" />
        <text x={0} y={12.5} textAnchor="middle" fontSize={10} fontWeight={700} fill="rgba(255,255,255,0.85)">
          {label}
        </text>
        <text x={0} y={32} textAnchor="middle" fontSize={10} fill="rgba(148,163,184,0.85)">
          {shortDate(d.date)}
        </text>
      </g>
    );
  };

  // ---------------------------------------------------------------- Value labels on bars
  const ValueLabel = (props: { x?: number | string; y?: number | string; width?: number | string; height?: number | string; index?: number }) => {
    const x = Number(props.x ?? 0);
    const y = Number(props.y ?? 0);
    const width = Number(props.width ?? 0);
    const height = Number(props.height ?? 0);
    const d = props.index !== undefined ? data[props.index] : undefined;
    if (!d) return null;
    const inside = height >= 26;
    return (
      <text
        x={x + width / 2}
        y={inside ? y + 16 : y - 7}
        textAnchor="middle"
        fontSize={dense ? 10 : 12}
        fontWeight={800}
        fill={inside ? '#080D16' : d.push ? PUSH : d.hit ? '#A3F76B' : '#FDA4AF'}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {fmtNum(d.value)}
      </text>
    );
  };

  // ---------------------------------------------------------------- Threshold label pill
  const ThresholdLabel = (props: { viewBox?: { x?: number; y?: number; width?: number } }) => {
    const vb = props.viewBox ?? {};
    const text = `${inclusive ? (side === 'over' ? '≥' : '<') : side === 'over' ? 'O' : 'U'} ${fmtNum(threshold)}`;
    const w = text.length * 7 + 18;
    const x = (vb.x ?? 0) + (vb.width ?? 0) - w;
    const y = (vb.y ?? 0) - 11;
    return (
      <g>
        <rect x={x} y={y} width={w} height={22} rx={11} fill="#182437" stroke="#36D6C3" strokeOpacity={0.7} />
        <text x={x + w / 2} y={y + 15} textAnchor="middle" fontSize={11} fontWeight={700} fill="#36D6C3">
          {text}
        </text>
      </g>
    );
  };

  return (
    <div
      className="-mx-2 overflow-x-auto no-scrollbar sm:mx-0"
      role="figure"
      aria-label={`${marketShort} by game, oldest to newest: ${data.filter((d) => d.hit).length} of ${data.length - data.filter((d) => d.push).length} decided games ${inclusive ? (side === 'over' ? 'at or above' : 'below') : side === 'over' ? 'over' : 'under'} ${fmtNum(threshold)}${data.some((d) => d.push) ? `, ${data.filter((d) => d.push).length} push` : ''}. Values: ${data.map((d) => fmtNum(d.value)).join(', ')}.`}
    >
      <div style={{ minWidth: Math.max(320, data.length * 40) }} className="h-[300px] sm:h-[340px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 30, right: 8, left: -8, bottom: 4 }} barCategoryGap={dense ? '16%' : '24%'}>
            <defs>
              <linearGradient id="pp-volt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#C4FA9B" />
                <stop offset="1" stopColor="#A3F76B" />
              </linearGradient>
              <linearGradient id="pp-coral" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#FDA4AF" />
                <stop offset="1" stopColor="#FB7185" />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
            <XAxis dataKey="key" tick={<OpponentTick />} interval={0} axisLine={false} tickLine={false} height={48} />
            <YAxis
              domain={[0, yTop]}
              ticks={yTicks}
              tick={{ fill: 'rgba(148,163,184,0.8)', fontSize: 11 }}
              axisLine={false}
              tickLine={false}
              width={44}
              allowDecimals={false}
            />
            <Tooltip
              cursor={{ fill: 'rgba(255,255,255,0.04)', radius: 12 } as object}
              content={({ active, payload }) => {
                if (!active || !payload?.length) return null;
                const d = payload[0].payload as ChartDatum;
                return (
                  <div className="min-w-[190px] rounded-3xl border border-white/10 bg-elevated/95 p-3.5 text-xs shadow-bento backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold text-text">
                        {d.home ? 'vs' : '@'} {d.opponent}
                      </span>
                      <span className="text-muted">{new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    </div>
                    <div className="mt-2.5 flex items-end justify-between gap-3">
                      <div>
                        <div className="font-display text-2xl font-bold num" style={{ color: d.push ? PUSH : d.hit ? '#A3F76B' : '#FB7185' }}>
                          {fmtNum(d.value)}
                        </div>
                        <div className="text-muted">{marketShort}</div>
                      </div>
                      <span
                        className="rounded-full px-2.5 py-1 font-bold num"
                        style={{ background: d.push ? 'rgba(148,163,184,0.15)' : d.hit ? 'rgba(163,247,107,0.15)' : 'rgba(251,113,133,0.15)', color: d.push ? PUSH : d.hit ? '#A3F76B' : '#FB7185' }}
                      >
                        {d.push ? (
                          'Push'
                        ) : (
                          <>
                            {d.margin >= 0 ? '+' : ''}
                            {fmtNum(d.margin)} vs line
                          </>
                        )}
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-slate-300">
                        {usageLabel(sport, position, d)}
                      </span>
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-center text-slate-300">{d.result}</span>
                    </div>
                    {d.absences.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {d.absences.map((a) => (
                          <span key={a} className="rounded-full bg-teal/15 px-2 py-0.5 text-[10px] font-medium text-teal">
                            {splitLabels[a] ?? a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Bar dataKey="value" radius={[10, 10, 0, 0]} maxBarSize={46} animationDuration={350} isAnimationActive={!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches}>
              {data.map((d) => (
                <Cell
                  key={d.key}
                  fill={d.push ? PUSH : d.hit ? 'url(#pp-volt)' : 'url(#pp-coral)'}
                  fillOpacity={d.push ? 0.7 : d.hit ? 1 : 0.85}
                  
                />
              ))}
              <LabelList dataKey="value" content={<ValueLabel />} />
            </Bar>
            <ReferenceLine
              y={threshold}
              stroke="#36D6C3"
              strokeWidth={2}
              strokeDasharray="6 6"
              ifOverflow="extendDomain"
              label={<ThresholdLabel />}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
