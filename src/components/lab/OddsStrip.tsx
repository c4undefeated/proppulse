import { ArrowDownRight, ArrowRight, ArrowUpRight, Check, LineChart as LineIcon, Plus } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { BOOKS, BOOK_ORDER } from '../../data/constants';
import type { Player, PropLine, Side } from '../../data/types';
import { americanToProb, bestPrice, devig, fmtNum, fmtOdds, fmtPct, sharpBook } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { sideLetter } from '../../lib/format';
import { C } from '../../lib/theme';
import { legId, useSlip } from '../../context/SlipContext';
import { Bento } from '../ui/Bento';
import { BookDot } from '../ui/BookBadge';
import { FreshBadge } from '../ui/Freshness';
import { PropWarnings } from '../ui/PropWarnings';
import { InfoTip } from '../ui/InfoTip';

export function OddsStrip({ player, prop, side, marketLabel }: { player: Player; prop: PropLine; side: Side; marketLabel: string }) {
  const { legs, add, remove } = useSlip();
  const best = bestPrice(prop, side);
  const sharp = sharpBook(prop);
  const fair = sharp && sharp.line === prop.line ? devig(sharp.over, sharp.under, side) : null;
  const move = prop.line - prop.openLine;
  const MoveIcon = move > 0 ? ArrowUpRight : move < 0 ? ArrowDownRight : ArrowRight;
  const hasHistory = prop.movement.length > 1;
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
  const s = sideLetter(side);
  const ordered = BOOK_ORDER.map((bk) => prop.books.find((x) => x.book === bk)).filter((b): b is NonNullable<typeof b> => !!b);

  return (
    <Bento
      title="Odds comparison & line movement"
      subtitle={`${marketLabel} · ${side === 'over' ? 'Over' : 'Under'} prices at every book · tap a price to add it to your slip`}
      icon={<LineIcon size={15} />}
      info="bestPrice"
      action={
        <span className="inline-flex flex-wrap items-center justify-end gap-1.5">
          <PropWarnings prop={prop} showPulled />
          <FreshBadge at={prop.updatedAt} />
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        {/* ------------------------------------------------------------ book table */}
        <div className="min-w-0">
          <div className="-mx-1 overflow-x-auto px-1">
            <table className="selectable w-full min-w-[440px] text-sm">
              <caption className="sr-only">
                {marketLabel} prices by sportsbook. Best {side} price highlighted.
              </caption>
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-muted">
                  <th scope="col" className="pb-2 font-semibold">Book</th>
                  <th scope="col" className="pb-2 font-semibold">Line</th>
                  <th scope="col" className="pb-2 font-semibold">Over</th>
                  <th scope="col" className="pb-2 font-semibold">Under</th>
                  <th scope="col" className="pb-2 font-semibold">
                    <span className="inline-flex items-center gap-1">
                      Implied {s} <InfoTip term="impliedProb" />
                    </span>
                  </th>
                  <th scope="col" className="pb-2">
                    <span className="sr-only">Add</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((b) => {
                  const isBest = b.book === best.book;
                  const inSlip = legs.some((l) => l.id === id && l.book === b.book);
                  const lineDiff = b.line - prop.line;
                  return (
                    <tr key={b.book} className={cn('border-t border-white/[0.05]', isBest && 'bg-accent/[0.06]')}>
                      <td className="py-2 pr-2">
                        <span className="flex items-center gap-2">
                          <BookDot book={b.book} />
                          <span className="font-medium">{BOOKS[b.book].name}</span>
                          {BOOKS[b.book].sharp && <span className="rounded-full bg-white/[0.06] px-1.5 text-[10px] font-semibold text-muted">sharp</span>}
                          {isBest && <span className="rounded-full bg-accent/15 px-1.5 text-[10px] font-bold text-accent">best</span>}
                        </span>
                      </td>
                      <td className="py-2 pr-2 num">
                        {fmtNum(b.line)}
                        {lineDiff !== 0 && <span className="ml-1 text-[11px] text-warn">({lineDiff > 0 ? '+' : ''}{fmtNum(lineDiff)})</span>}
                      </td>
                      <td className={cn('py-2 pr-2 font-semibold num', side === 'over' ? 'text-text' : 'text-muted')}>{fmtOdds(b.over)}</td>
                      <td className={cn('py-2 pr-2 font-semibold num', side === 'under' ? 'text-text' : 'text-muted')}>{fmtOdds(b.under)}</td>
                      <td className="py-2 pr-2 text-muted num">{fmtPct(americanToProb(b[side]), 1)}</td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() =>
                            inSlip
                              ? remove(id)
                              : add({ id, playerId: player.id, market: prop.market, side, line: b.line, odds: b[side], book: b.book }, `${player.lastName} ${s} ${fmtNum(b.line)} @ ${BOOKS[b.book].name} added`)
                          }
                          className={cn('icon-btn h-8 w-8', inSlip && 'border-accent/50 bg-accent/15 text-accent')}
                          aria-pressed={inSlip}
                          aria-label={`${inSlip ? 'Remove' : 'Add'} ${BOOKS[b.book].name} ${s} ${fmtNum(b.line)} at ${fmtOdds(b[side])} ${inSlip ? 'from' : 'to'} slip`}
                        >
                          {inSlip ? <Check size={13} /> : <Plus size={13} />}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-muted">
            {fair !== null ? (
              <>
                Pinnacle no-vig fair probability for the {side}: <span className="font-semibold text-text num">{fmtPct(fair, 1)}</span>. Best price {fmtOdds(best.odds)} ({BOOKS[best.book].abbr})
                implies <span className="num">{fmtPct(americanToProb(best.odds), 1)}</span>.
              </>
            ) : (
              <>No sharp book is quoting this exact line, so no fair (no-vig) probability is shown.</>
            )}{' '}
            Lines that differ from the consensus ({fmtNum(prop.line)}) are marked in amber.
          </p>
        </div>

        {/* ------------------------------------------------------------ movement */}
        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="eyebrow flex items-center gap-1">
              Consensus line history <InfoTip term="lineMove" />
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-xs font-semibold num">
              <span className="text-muted">Open {fmtNum(prop.openLine)}</span>
              <MoveIcon size={13} className={move === 0 ? 'text-slate-500' : move > 0 ? 'text-teal' : 'text-neg'} />
              <span>Now {fmtNum(prop.line)}</span>
            </span>
          </div>
          {hasHistory ? (
            <div className="bento-inset h-[190px] p-2">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chart} margin={{ top: 8, right: 8, bottom: 0, left: -18 }}>
                  <CartesianGrid vertical={false} stroke={C.grid} />
                  <XAxis dataKey="t" tick={{ fill: C.axis, fontSize: 10 }} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis domain={[lo - pad, hi + pad]} tick={{ fill: C.axis, fontSize: 10 }} axisLine={false} tickLine={false} width={48} tickFormatter={(v: number) => fmtNum(v)} />
                  <Tooltip
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload as (typeof chart)[number];
                      return (
                        <div className="rounded-full border border-white/10 bg-elevated/95 px-3 py-1.5 text-xs shadow-pop num">
                          <span className="text-muted">{d.t}</span> · <span className="font-semibold text-text">{fmtNum(d.line)}</span> <span className="text-teal">{fmtOdds(d.odds)}</span>
                        </div>
                      );
                    }}
                  />
                  <Line type="stepAfter" dataKey="line" stroke={C.teal} strokeWidth={2.25} dot={{ r: 2.5, fill: C.teal, strokeWidth: 0 }} activeDot={{ r: 5, fill: C.accent }} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="grid h-[190px] place-items-center rounded-2xl border border-dashed border-white/10 px-6 text-center text-sm text-muted">
              Only one snapshot has been captured for this prop, so there's no movement to show yet.
            </div>
          )}
        </div>
      </div>
    </Bento>
  );
}
