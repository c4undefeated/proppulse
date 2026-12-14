import { Activity, ArrowDownRight, ArrowUpRight, Check, Plus, Radar, Zap } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { BOOKS, BOOK_ORDER, MARKETS } from '../data/constants';
import type { BookKey, PropLine, Sport } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { legId, useSlip } from '../context/SlipContext';
import { americanToProb, evRows, fmtNum, fmtOdds, fmtPct } from '../lib/analytics';
import { cn } from '../lib/cn';
import { Bento } from '../components/ui/Bento';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { BookDot } from '../components/ui/BookBadge';
import { Sparkline } from '../components/ui/Sparkline';

interface MoveRow {
  prop: PropLine;
  move: number;
  pct: number;
  steam: boolean;
  juiceShift: number; // change in implied over probability (open → now)
  reverse: boolean;
}

const analyseMove = (prop: PropLine): MoveRow => {
  const mv = prop.movement;
  const move = prop.line - prop.openLine;
  const lateIdx = Math.max(0, mv.length - 4);
  const lateMove = mv[mv.length - 1].line - mv[lateIdx].line;
  const juiceShift = americanToProb(mv[mv.length - 1].over) - americanToProb(mv[0].over);
  return {
    prop,
    move,
    pct: prop.openLine ? move / prop.openLine : 0,
    steam: move !== 0 && Math.abs(lateMove) >= Math.abs(move) * 0.5,
    juiceShift,
    reverse: move !== 0 && Math.sign(juiceShift) === -Math.sign(move) && Math.abs(juiceShift) > 0.05,
  };
};

function Kpi({ label, value, tone, icon }: { label: string; value: string; tone: string; icon: ReactNode }) {
  return (
    <div className="bento animate-float-in flex items-center gap-3 !p-4">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full" style={{ background: `${tone}22`, color: tone }}>
        {icon}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">{label}</p>
        <p className="font-display text-xl font-bold num" style={{ color: tone }}>
          {value}
        </p>
      </div>
    </div>
  );
}

export function EvScanner() {
  const { dataset, index } = useData();
  const { openPlayer } = useNav();
  const { add, legs } = useSlip();
  const [sport, setSport] = useState<'ALL' | Sport>('ALL');
  const [book, setBook] = useState<'ALL' | BookKey>('ALL');
  const [minEv, setMinEv] = useState(1);

  const props = useMemo(
    () => dataset.props.filter((p) => sport === 'ALL' || index.players.get(p.playerId)?.sport === sport),
    [dataset.props, index, sport],
  );
  const allEv = useMemo(() => evRows(index, props), [index, props]);
  const positive = allEv.filter((r) => r.ev > 0);
  const shown = allEv.filter((r) => r.ev * 100 >= minEv && (book === 'ALL' || r.book === book)).slice(0, 24);
  const moves = useMemo(
    () =>
      props
        .map(analyseMove)
        .filter((m) => m.move !== 0)
        .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)),
    [props],
  );

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="+EV prices" value={`${positive.length}`} tone="#BBFF00" icon={<Zap size={18} />} />
        <Kpi label="Top EV" value={positive[0] ? `+${fmtPct(positive[0].ev, 1)}` : '—'} tone="#00E5FF" icon={<Radar size={18} />} />
        <Kpi
          label="Avg +EV"
          value={positive.length ? `+${fmtPct(positive.reduce((s, r) => s + r.ev, 0) / positive.length, 1)}` : '—'}
          tone="#8B5CF6"
          icon={<Activity size={18} />}
        />
        <Kpi label="Steam moves" value={`${moves.filter((m) => m.steam).length}`} tone="#FF4D6D" icon={<ArrowUpRight size={18} />} />
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* ------------------------------------------------------------------ +EV board */}
        <Bento
          className="xl:col-span-7"
          title="+EV Scanner"
          subtitle="Soft-book prices vs. Pinnacle no-vig fair odds (multiplicative de-vig), same line only"
          icon={<Zap size={15} />}
        >
          <div className="mb-4 space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <PillGroup
                ariaLabel="Sport"
                value={sport}
                onChange={setSport}
                options={[
                  { value: 'ALL', label: 'All' },
                  { value: 'NFL', label: '🏈 NFL' },
                  { value: 'NBA', label: '🏀 NBA' },
                ]}
              />
            </div>
            <PillGroup
              ariaLabel="Sportsbook"
              size="sm"
              tone="violet"
              value={book}
              onChange={setBook}
              options={[{ value: 'ALL' as const, label: 'All books' }, ...BOOK_ORDER.filter((b) => !BOOKS[b].sharp).map((b) => ({ value: b, label: BOOKS[b].name }))]}
            />
            <div className="bento-inset flex items-center gap-3 px-3 py-1.5">
              <span className="shrink-0 text-xs font-medium text-white/55">Min EV</span>
              <input
                type="range"
                min={0}
                max={8}
                step={0.5}
                value={minEv}
                onChange={(e) => setMinEv(Number(e.target.value))}
                className="pill-range flex-1"
                style={{ ['--pct' as string]: `${(minEv / 8) * 100}%` }}
                aria-label="Minimum EV percent"
              />
              <span className="w-14 shrink-0 rounded-full bg-cyan/15 py-1 text-center text-xs font-bold text-cyan num">+{fmtNum(minEv)}%</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {shown.map((r) => {
              const id = legId(r.player.id, r.prop.market, r.side);
              const inSlip = legs.some((l) => l.id === id && l.book === r.book);
              return (
                <article key={`${r.prop.id}-${r.side}-${r.book}`} className="bento-inset flex flex-col gap-3 p-3.5 transition-transform duration-300 hover:scale-[1.01]">
                  <div className="flex items-start justify-between gap-2">
                    <button className="flex min-w-0 items-center gap-2.5 text-left" onClick={() => openPlayer(r.player.id, r.prop.market)}>
                      <PlayerAvatar player={r.player} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{r.player.name}</span>
                        <span className="block truncate text-xs text-white/50">
                          <span className={r.side === 'over' ? 'text-volt' : 'text-cyan'}>{r.side === 'over' ? 'Over' : 'Under'}</span> {fmtNum(r.prop.line)}{' '}
                          {MARKETS[r.prop.market].short}
                        </span>
                      </span>
                    </button>
                    <span className="shrink-0 rounded-full bg-volt px-2.5 py-1 text-xs font-bold text-obsidian shadow-volt num">+{fmtPct(r.ev, 1)}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
                    <span className="flex flex-col items-center gap-0.5 rounded-2xl bg-white/[0.05] py-1.5">
                      <BookDot book={r.book} className="h-5 min-w-5 text-[8px]" />
                      <span className="font-bold text-white num">{fmtOdds(r.odds)}</span>
                    </span>
                    <span className="flex flex-col justify-center rounded-2xl bg-white/[0.05] py-1.5">
                      <span className="text-white/45">Fair</span>
                      <span className="font-bold text-white num">{fmtOdds(r.fairOdds)}</span>
                    </span>
                    <span className="flex flex-col justify-center rounded-2xl bg-white/[0.05] py-1.5">
                      <span className="text-white/45">¼ Kelly</span>
                      <span className="font-bold text-white num">{fmtPct(r.kelly, 1)}</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-white/45 num">
                      Fair {fmtPct(r.fairProb, 1)} · L20 hit{' '}
                      <span className={r.modelHit >= r.fairProb ? 'text-volt' : 'text-coral'}>{fmtPct(r.modelHit)}</span>
                    </span>
                    <button
                      className={cn('pill pill-sm', inSlip ? 'pill-violet' : 'pill-idle')}
                      onClick={() =>
                        add(
                          { id, playerId: r.player.id, market: r.prop.market, side: r.side, line: r.prop.line, odds: r.odds, book: r.book },
                          `${r.player.lastName} ${r.side === 'over' ? 'O' : 'U'} ${fmtNum(r.prop.line)} @ ${BOOKS[r.book].name} added`,
                        )
                      }
                    >
                      {inSlip ? <Check size={12} /> : <Plus size={12} />} Slip
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
          {!shown.length && <p className="py-10 text-center text-sm text-white/45">No prices clear +{fmtNum(minEv)}% EV with these filters.</p>}
        </Bento>

        {/* ------------------------------------------------------------------ Line movement */}
        <Bento
          className="xl:col-span-5"
          title="Line Movement"
          subtitle="Open → current consensus · Steam = half or more of the move in the latest snapshots · Reverse juice = price moved against the line"
          icon={<Activity size={15} />}
        >
          <div className="space-y-2">
            {moves.map((m) => {
              const p = index.players.get(m.prop.playerId)!;
              const up = m.move > 0;
              return (
                <button
                  key={m.prop.id}
                  onClick={() => openPlayer(p.id, m.prop.market)}
                  className="flex w-full items-center gap-3 rounded-3xl border border-white/[0.06] bg-white/[0.025] p-2.5 text-left transition-all duration-300 hover:border-white/15 hover:bg-white/[0.05] active:scale-[0.99]"
                >
                  <PlayerAvatar player={p} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">
                      {p.lastName} <span className="font-normal text-white/50">{MARKETS[m.prop.market].short}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-white/75 num">
                        Open {fmtNum(m.prop.openLine)} → Now {fmtNum(m.prop.line)}
                      </span>
                      {m.steam && <span className="rounded-full bg-coral/15 px-2 py-0.5 font-semibold text-coral">Steam</span>}
                      {m.reverse && <span className="rounded-full bg-violet/20 px-2 py-0.5 font-semibold text-violet-200">Reverse juice</span>}
                    </span>
                  </span>
                  <Sparkline values={m.prop.movement.map((x) => x.line)} width={84} height={34} color={up ? '#00E5FF' : '#FF4D6D'} className="hidden shrink-0 sm:block" />
                  <span className={cn('flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1 text-xs font-bold num', up ? 'bg-cyan/15 text-cyan' : 'bg-coral/15 text-coral')}>
                    {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                    {`${up ? '+' : ''}${fmtNum(m.move)}`}
                  </span>
                </button>
              );
            })}
          </div>
        </Bento>
      </div>
    </div>
  );
}
