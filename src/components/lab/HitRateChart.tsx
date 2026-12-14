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
}

const shortDate = (iso: string) => {
  const [, m, d] = iso.split('-');
  return `${Number(m)}/${Number(d)}`;
};

export function HitRateChart({ data, threshold, side, sport, position, marketShort, yMax, splitLabels }: HitRateChartProps) {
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
        <text x={0} y={32} textAnchor="middle" fontSize={10} fill="rgba(255,255,255,0.4)">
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
        fill={inside ? '#090B10' : d.hit ? '#BBFF00' : '#FF8FA3'}
        style={{ fontVariantNumeric: 'tabular-nums' }}
      >
        {fmtNum(d.value)}
      </text>
    );
  };

  // ---------------------------------------------------------------- Threshold label pill
  const ThresholdLabel = (props: { viewBox?: { x?: number; y?: number; width?: number } }) => {
    const vb = props.viewBox ?? {};
    const text = `${side === 'over' ? '≥' : '<'} ${fmtNum(threshold)}`;
    const w = text.length * 7 + 18;
    const x = (vb.x ?? 0) + (vb.width ?? 0) - w;
    const y = (vb.y ?? 0) - 11;
    return (
      <g>
        <rect x={x} y={y} width={w} height={22} rx={11} fill="#0E121B" stroke="#00E5FF" strokeOpacity={0.7} />
        <text x={x + w / 2} y={y + 15} textAnchor="middle" fontSize={11} fontWeight={700} fill="#00E5FF">
          {text}
        </text>
      </g>
    );
  };

  return (
    <div className="-mx-2 overflow-x-auto no-scrollbar sm:mx-0">
      <div style={{ minWidth: Math.max(320, data.length * 40) }} className="h-[300px] sm:h-[340px]">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 30, right: 8, left: -8, bottom: 4 }} barCategoryGap={dense ? '16%' : '24%'}>
            <defs>
              <linearGradient id="pp-volt" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#D4FF4D" />
                <stop offset="1" stopColor="#BBFF00" />
              </linearGradient>
              <linearGradient id="pp-coral" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="#FF6B86" />
                <stop offset="1" stopColor="#FF4D6D" />
              </linearGradient>
              <filter id="pp-glow" x="-50%" y="-20%" width="200%" height="140%">
                <feGaussianBlur in="SourceAlpha" stdDeviation="5" result="blur" />
                <feFlood floodColor="#BBFF00" floodOpacity="0.28" />
                <feComposite in2="blur" operator="in" result="glow" />
                <feMerge>
                  <feMergeNode in="glow" />
                  <feMergeNode in="SourceGraphic" />
                </feMerge>
              </filter>
            </defs>
            <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
            <XAxis dataKey="key" tick={<OpponentTick />} interval={0} axisLine={false} tickLine={false} height={48} />
            <YAxis
              domain={[0, yTop]}
              ticks={yTicks}
              tick={{ fill: 'rgba(255,255,255,0.35)', fontSize: 11 }}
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
                  <div className="min-w-[190px] rounded-3xl border border-white/10 bg-[#0E121B]/95 p-3.5 text-xs shadow-bento backdrop-blur-xl">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-semibold text-white">
                        {d.home ? 'vs' : '@'} {d.opponent}
                      </span>
                      <span className="text-white/45">{new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    </div>
                    <div className="mt-2.5 flex items-end justify-between gap-3">
                      <div>
                        <div className="font-display text-2xl font-bold num" style={{ color: d.hit ? '#BBFF00' : '#FF4D6D' }}>
                          {fmtNum(d.value)}
                        </div>
                        <div className="text-white/50">{marketShort}</div>
                      </div>
                      <span
                        className="rounded-full px-2.5 py-1 font-bold num"
                        style={{ background: d.hit ? 'rgba(187,255,0,0.15)' : 'rgba(255,77,109,0.15)', color: d.hit ? '#BBFF00' : '#FF4D6D' }}
                      >
                        {d.margin >= 0 ? '+' : ''}
                        {fmtNum(d.margin)} vs line
                      </span>
                    </div>
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-white/70">
                        {usageLabel(sport, position, d)}
                      </span>
                      <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-center text-white/70">{d.result}</span>
                    </div>
                    {d.absences.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {d.absences.map((a) => (
                          <span key={a} className="rounded-full bg-violet/20 px-2 py-0.5 text-[10px] font-medium text-violet-200">
                            {splitLabels[a] ?? a}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                );
              }}
            />
            <Bar dataKey="value" radius={[10, 10, 0, 0]} maxBarSize={46} animationDuration={450} isAnimationActive>
              {data.map((d) => (
                <Cell
                  key={d.key}
                  fill={d.hit ? 'url(#pp-volt)' : 'url(#pp-coral)'}
                  fillOpacity={d.hit ? 1 : 0.8}
                  filter={d.hit ? 'url(#pp-glow)' : undefined}
                />
              ))}
              <LabelList dataKey="value" content={<ValueLabel />} />
            </Bar>
            <ReferenceLine
              y={threshold}
              stroke="#00E5FF"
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
