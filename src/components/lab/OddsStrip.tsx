import { ArrowDownRight, ArrowRight, ArrowUpRight, LineChart as LineIcon, Plus, Check } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BOOKS, BOOK_ORDER } from '../../data/constants';
import type { Player, PropLine, Side } from '../../data/types';
import { americanToDecimal, bestPrice, fmtNum, fmtOdds } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { legId, useSlip } from '../../context/SlipContext';
import { Bento } from '../ui/Bento';
import { BookDot } from '../ui/BookBadge';

export function OddsStrip({ player, prop, side, marketLabel }: { player: Player; prop: PropLine; side: Side; marketLabel: string }) {
  const { legs, add, remove } = useSlip();
  const best = bestPrice(prop, side);
  const move = prop.line - prop.openLine;
  const MoveIcon = move > 0 ? ArrowUpRight : move < 0 ? ArrowDownRight : ArrowRight;
  const chart = prop.movement.map((p) => ({
    t: new Date(p.t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric' }),
    line: p.line,
    odds: p[side],
  }));
  const lines = prop.movement.map((p) => p.line);
  const lo = Math.min(...lines);
  const hi = Math.max(...lines);
  const pad = Math.max(0.5, (hi - lo) * 0.25);
  const id = legId(player.id, prop.market, side);
  const sideLabel = side === 'over' ? 'O' : 'U';

  return (
    <Bento
      title="Line Movement & Multi-Book Odds"
      subtitle={`${marketLabel} · ${side === 'over' ? 'Over' : 'Under'} prices · tap a book to add it to your slip`}
      icon={<LineIcon size={15} />}
      action={
        <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-sm font-semibold num">
          <span className="text-white/50">Open {fmtNum(prop.openLine)}</span>
          <MoveIcon size={15} className={move === 0 ? 'text-white/40' : 'text-cyan'} />
          <span className="text-white">Now {fmtNum(prop.line)}</span>
          {move !== 0 && (
            <span className={cn('rounded-full px-1.5 text-xs', move > 0 ? 'bg-cyan/15 text-cyan' : 'bg-coral/15 text-coral')}>
              {move > 0 ? '+' : ''}
              {fmtNum(move)}
            </span>
          )}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="bento-inset h-[150px] p-2">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
              <CartesianGrid vertical={false} stroke="rgba(255,255,255,0.05)" />
              <XAxis dataKey="t" tick={{ fill: 'rgba(255,255,255,0.35)', fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={24} />
              <YAxis domain={[lo - pad, hi + pad]} tick={{ fill: 'rgba(255,255,255,0.35)', fontSize: 10 }} axisLine={false} tickLine={false} width={48} tickFormatter={(v: number) => fmtNum(v)} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload as (typeof chart)[number];
                  return (
                    <div className="rounded-full border border-white/10 bg-[#0E121B]/95 px-3 py-1.5 text-xs shadow-bento num">
                      <span className="text-white/50">{d.t}</span> · <span className="font-semibold text-white">{fmtNum(d.line)}</span>{' '}
                      <span className="text-cyan">{fmtOdds(d.odds)}</span>
                    </div>
                  );
                }}
              />
              <Line type="stepAfter" dataKey="line" stroke="#00E5FF" strokeWidth={2.5} dot={{ r: 2.5, fill: '#00E5FF', strokeWidth: 0 }} activeDot={{ r: 5, fill: '#BBFF00' }} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="fade-x -mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 py-1 no-scrollbar lg:grid lg:grid-cols-3 lg:overflow-visible lg:[mask-image:none]">
          {BOOK_ORDER.map((bk) => {
            const b = prop.books.find((x) => x.book === bk);
            if (!b) return null;
            const isBest = b.book === best.book;
            const inSlip = legs.some((l) => l.id === id && l.book === b.book);
            const offLine = b.line !== prop.line;
            return (
              <button
                key={bk}
                onClick={() =>
                  inSlip
                    ? remove(id)
                    : add({ id, playerId: player.id, market: prop.market, side, line: b.line, odds: b[side], book: b.book }, `${player.lastName} ${sideLabel} ${fmtNum(b.line)} @ ${BOOKS[b.book].name} added`)
                }
                className={cn(
                  'group relative flex min-w-[128px] snap-start flex-col gap-1.5 rounded-3xl border p-3 text-left transition-all duration-300 hover:scale-[1.03] active:scale-95',
                  isBest ? 'border-volt bg-volt text-obsidian shadow-volt' : 'border-white/10 bg-white/[0.04] text-white hover:bg-white/[0.08]',
                )}
                style={{ transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }}
                aria-label={`${BOOKS[b.book].name} ${sideLabel} ${b.line} at ${fmtOdds(b[side])}`}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5">
                    <BookDot book={b.book} className={isBest ? 'ring-2 ring-obsidian/20' : ''} />
                    <span className={cn('text-xs font-semibold', isBest ? 'text-obsidian/80' : 'text-white/70')}>{BOOKS[b.book].name}</span>
                  </span>
                  <span className={cn('grid h-5 w-5 place-items-center rounded-full', inSlip ? 'bg-violet text-white' : isBest ? 'bg-obsidian/15' : 'bg-white/10 opacity-0 group-hover:opacity-100')}>
                    {inSlip ? <Check size={11} /> : <Plus size={11} />}
                  </span>
                </span>
                <span className="flex items-baseline justify-between gap-2">
                  <span className={cn('font-display text-xl font-bold num', !isBest && 'text-white')}>{fmtOdds(b[side])}</span>
                  <span className={cn('text-xs font-semibold num', isBest ? 'text-obsidian/70' : offLine ? 'text-amber-200' : 'text-white/45')}>
                    {sideLabel} {fmtNum(b.line)}
                  </span>
                </span>
                <span className={cn('text-[10px] font-medium num', isBest ? 'text-obsidian/60' : 'text-white/35')}>
                  {isBest ? 'BEST PRICE' : `${side === 'over' ? 'U' : 'O'} ${fmtOdds(b[side === 'over' ? 'under' : 'over'])}`} · {americanToDecimal(b[side]).toFixed(2)}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </Bento>
  );
}
