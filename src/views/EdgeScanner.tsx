import { Activity, ArrowDownRight, ArrowUpRight, BookOpen, ChevronDown, Radar, Zap } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { BOOKS, BOOK_ORDER, LEAGUES, LEAGUE_META, MARKETS } from '../data/constants';
import type { BookKey, PropLine, Sport } from '../data/types';
import { useData } from '../context/DataContext';
import { excludedNote, splitReliable } from '../lib/quality';
import { useNav } from '../context/NavContext';
import { americanToProb, evRows, fmtNum, fmtOdds, fmtPct, propRow, type EvRow } from '../lib/analytics';
import { cn } from '../lib/cn';
import { oppShort } from '../lib/format';
import { C } from '../lib/theme';
import { Bento } from '../components/ui/Bento';
import { BookDot } from '../components/ui/BookBadge';
import { EdgeRing } from '../components/ui/EdgeRing';
import { EmptyState } from '../components/ui/EmptyState';
import { DemoTag, FreshBadge } from '../components/ui/Freshness';
import { InfoTip } from '../components/ui/InfoTip';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { Sparkline } from '../components/ui/Sparkline';
import { MoveTag, SaveButton, SideTag, SlipButton } from '../components/props/PropBits';

interface MoveRow {
  prop: PropLine;
  move: number;
  pct: number;
  steam: boolean;
  juiceShift: number; // change in implied over probability (open → now)
  reverse: boolean;
}

const analyseMove = (prop: PropLine): MoveRow | null => {
  const mv = prop.movement;
  if (mv.length < 2) return null; // no history → no movement claims
  const move = prop.line - prop.openLine;
  const lateIdx = Math.max(0, mv.length - 4);
  const lateMove = mv[mv.length - 1].line - mv[lateIdx].line;
  const juiceShift = americanToProb(mv[mv.length - 1].over) - americanToProb(mv[0].over);
  return {
    prop,
    move,
    pct: prop.openLine ? move / Math.abs(prop.openLine) : 0,
    steam: move !== 0 && Math.abs(lateMove) >= Math.abs(move) * 0.5,
    juiceShift,
    reverse: move !== 0 && Math.sign(juiceShift) === -Math.sign(move) && Math.abs(juiceShift) > 0.05,
  };
};

function Kpi({ label, value, sub, icon, info }: { label: string; value: string; sub?: string; icon: ReactNode; info?: 'ev' | 'lineMove' | 'fairOdds' }) {
  return (
    <div className="bento flex items-center gap-3 !p-4">
      <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.05] text-slate-300 sm:grid">{icon}</span>
      <div className="min-w-0">
        <p className="eyebrow flex items-center gap-1">
          {label} {info && <InfoTip term={info} />}
        </p>
        <p className="font-display text-xl font-bold leading-tight num">{value}</p>
        {sub && <p className="line-clamp-2 text-[11px] text-muted">{sub}</p>}
      </div>
    </div>
  );
}

function Explainer() {
  const [open, setOpen] = useState(false);
  return (
    <section className="bento !p-0">
      <button className="flex w-full items-center gap-3 px-5 py-4 text-left sm:px-6" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="edge-explainer">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.06] text-accent">
          <BookOpen size={15} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-display text-[15px] font-semibold">How the scanner works</span>
          <span className="block text-xs text-muted">Fair odds, expected value and Edge Score in plain language</span>
        </span>
        <ChevronDown size={18} className={cn('shrink-0 text-muted transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div id="edge-explainer" className="grid animate-fade-in grid-cols-1 gap-3 border-t border-white/[0.06] px-5 pb-5 pt-4 text-sm leading-relaxed text-slate-300 sm:px-6 md:grid-cols-3">
          <div className="bento-inset p-4">
            <p className="font-semibold text-text">1 · Fair odds</p>
            <p className="mt-1 text-muted">
              Pinnacle is treated as the sharp benchmark. Its over and under prices are de-vigged (margin removed proportionally) to get a fair probability. If Pinnacle isn't quoting
              the same line, no fair price is shown — a soft book is never substituted.
            </p>
          </div>
          <div className="bento-inset p-4">
            <p className="font-semibold text-text">2 · Expected value</p>
            <p className="mt-1 text-muted">
              EV = fair probability × decimal odds − 1. A +3% EV price returns $3 per $100 <em>on average over many bets</em> if the fair probability is right. Any single bet can and
              often will lose.
            </p>
          </div>
          <div className="bento-inset p-4">
            <p className="font-semibold text-text">3 · Edge Score</p>
            <p className="mt-1 text-muted">
              A separate 0–100 research rank: 45% L10 hit rate, 30% matchup softness, 25% how far the hit rate beats the best price's implied probability. It uses history, so it can
              disagree with EV — when both agree, the prop is worth a closer look.
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

export function EdgeScanner() {
  const { dataset, index, fresh } = useData();
  const { openPlayer } = useNav();
  const [sport, setSport] = useState<'ALL' | Sport>('ALL');
  const [book, setBook] = useState<'ALL' | BookKey>('ALL');
  const [minEv, setMinEv] = useState(1);
  const [limit, setLimit] = useState(20);

  const props = useMemo(() => dataset.props.filter((p) => sport === 'ALL' || index.players.get(p.playerId)?.sport === sport), [dataset.props, index, sport]);
  // Stale prices or a player/game mismatch would rank misleading EV: left out, and said so.
  const reliable = useMemo(() => splitReliable(props, fresh), [props, fresh]);
  const allEv = useMemo(() => evRows(index, reliable.ok), [index, reliable]);
  const leftOut = excludedNote(reliable.excluded, reliable.left);
  const sharpCoverage = props.filter((p) => p.books.some((b) => BOOKS[b.book].sharp)).length;
  const positive = allEv.filter((r) => r.ev > 0);
  const shown = allEv.filter((r) => r.ev * 100 >= minEv && (book === 'ALL' || r.book === book));
  const edgeOf = useMemo(() => {
    const m = new Map<string, number | null>();
    allEv.forEach((r) => {
      const k = `${r.prop.id}:${r.side}`;
      if (!m.has(k)) m.set(k, propRow(index, r.prop, r.side)?.edge?.score ?? null);
    });
    return m;
  }, [allEv, index]);
  const moves = useMemo(
    () =>
      props
        .map(analyseMove)
        .filter((m): m is MoveRow => !!m && m.move !== 0)
        .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)),
    [props],
  );
  const books = BOOK_ORDER.filter((b) => !BOOKS[b].sharp && dataset.props.some((p) => p.books.some((x) => x.book === b)));

  const row = (r: EvRow) => {
    const edge = edgeOf.get(`${r.prop.id}:${r.side}`) ?? null;
    return { edge };
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="+EV prices" value={`${positive.length}`} sub={`of ${allEv.length} soft-book prices checked`} icon={<Zap size={18} />} info="ev" />
        <Kpi label="Top EV" value={positive[0] ? `+${fmtPct(positive[0].ev, 1)}` : '—'} sub={positive[0] ? `${positive[0].player.lastName} · ${BOOKS[positive[0].book].abbr}` : 'None right now'} icon={<Radar size={18} />} />
        <Kpi label="Sharp coverage" value={`${sharpCoverage}/${props.length}`} sub="Props with Pinnacle fair odds" icon={<Activity size={18} />} info="fairOdds" />
        <Kpi label="Steam moves" value={`${moves.filter((m) => m.steam).length}`} sub={`${moves.length} lines moved from open`} icon={<ArrowUpRight size={18} />} info="lineMove" />
      </div>

      <Explainer />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* ------------------------------------------------------------------ +EV board */}
        <Bento
          className="xl:col-span-8"
          title="+EV prices"
          subtitle="Soft-book prices vs. Pinnacle no-vig fair odds, same line only. EV is an estimate, not a promise."
          icon={<Zap size={15} />}
          info="ev"
          badge={<DemoTag className="ml-1" />}
        >
          {leftOut && (
            <p role="status" className="mb-3 rounded-2xl border border-warn/25 bg-warn/[0.08] px-3 py-2 text-xs text-amber-100/90">
              {leftOut} Their prices can’t be trusted right now; they still show on the Board with a warning.
            </p>
          )}
          <div className="mb-4 space-y-2.5">
            <PillGroup
              ariaLabel="League"
              className="fade-x max-w-full py-0.5"
              value={sport}
              onChange={(s) => {
                setSport(s);
                setLimit(20);
              }}
              options={[{ value: 'ALL', label: 'All' }, ...LEAGUES.map((l) => ({ value: l.key, label: `${l.emoji} ${l.label}` }))]}
            />
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <select className="field sm:w-56" value={book} onChange={(e) => setBook(e.target.value as 'ALL' | BookKey)} aria-label="Sportsbook">
                <option value="ALL">All sportsbooks</option>
                {books.map((b) => (
                  <option key={b} value={b}>
                    {BOOKS[b].name}
                  </option>
                ))}
              </select>
              <div className="bento-inset flex flex-1 items-center gap-3 px-3 py-1">
                <span className="shrink-0 text-xs font-medium text-muted">Min EV</span>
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
                  aria-valuetext={`${minEv}%`}
                />
                <span className="w-14 shrink-0 rounded-full bg-pos/10 py-1 text-center text-xs font-bold text-pos num">+{fmtNum(minEv)}%</span>
              </div>
            </div>
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={<Zap size={20} />} title={`No prices clear +${fmtNum(minEv)}% EV`}>
              {sharpCoverage === 0 ? 'No props in this view have a Pinnacle price, so fair odds can\'t be calculated.' : 'Lower the minimum EV or widen the league and book filters.'}
            </EmptyState>
          ) : (
            <>
              <ul className="space-y-2.5">
                {shown.slice(0, limit).map((r) => {
                  const { edge } = row(r);
                  return (
                    <li key={`${r.prop.id}-${r.side}-${r.book}`} className="bento-inset p-3.5">
                      <div className="flex items-start gap-3">
                        <button className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => openPlayer(r.player.id, r.prop.market, r.side)}>
                          <PlayerAvatar player={r.player} size="sm" />
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold">{r.player.name}</span>
                            <span className="block truncate text-xs text-muted">
                              {LEAGUE_META[r.player.sport].emoji} {r.player.team} {oppShort(r.player)} · {MARKETS[r.prop.market].label}
                            </span>
                          </span>
                        </button>
                        <span className="shrink-0 rounded-full bg-pos/15 px-2.5 py-1 text-sm font-bold text-pos num" title="Expected value per $1 staked">
                          +{fmtPct(r.ev, 1)}
                        </span>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <SideTag side={r.side} line={r.prop.line} />
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] py-0.5 pl-0.5 pr-2.5 text-sm font-bold num">
                          <BookDot book={r.book} className="h-5 min-w-5 text-[8px]" />
                          {fmtOdds(r.odds)}
                        </span>
                        <MoveTag prop={r.prop} />
                        <FreshBadge at={r.prop.updatedAt} compact />
                      </div>

                      <dl className="mt-3 grid grid-cols-3 gap-1.5 text-center text-[11px] sm:grid-cols-6">
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="flex items-center justify-center gap-0.5 text-muted">Implied</dt>
                          <dd className="font-bold text-text num">{fmtPct(r.implied, 1)}</dd>
                        </div>
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="text-muted">{BOOKS[r.sharp].abbr} price</dt>
                          <dd className="font-bold text-text num">{fmtOdds(r.sharpOdds)}</dd>
                        </div>
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="text-muted">Fair odds</dt>
                          <dd className="font-bold text-text num">{fmtOdds(r.fairOdds)}</dd>
                        </div>
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="text-muted">Fair prob</dt>
                          <dd className="font-bold text-text num">{fmtPct(r.fairProb, 1)}</dd>
                        </div>
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="text-muted">L20 hit</dt>
                          <dd className={cn('font-bold num', r.modelHit >= r.fairProb ? 'text-accent' : 'text-neg')}>{fmtPct(r.modelHit)}</dd>
                        </div>
                        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
                          <dt className="text-muted">¼ Kelly</dt>
                          <dd className="font-bold text-text num">{fmtPct(r.kelly, 1)}</dd>
                        </div>
                      </dl>

                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2 text-xs text-muted">
                          <EdgeRing score={edge} size="sm" showLabel={false} />
                          Edge Score
                        </span>
                        <div className="flex gap-1.5">
                          <SaveButton player={r.player} market={r.prop.market} side={r.side} line={r.prop.line} odds={r.odds} book={r.book} />
                          <SlipButton player={r.player} market={r.prop.market} side={r.side} line={r.prop.line} odds={r.odds} book={r.book} size="pill" />
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {shown.length > limit && (
                <div className="mt-4 flex justify-center">
                  <button className="pill pill-idle" onClick={() => setLimit((l) => l + 20)}>
                    Show more ({shown.length - limit} left)
                  </button>
                </div>
              )}
            </>
          )}
        </Bento>

        {/* ------------------------------------------------------------------ Line movement */}
        <Bento className="xl:col-span-4" title="Line movement" subtitle="Open → current consensus line" icon={<Activity size={15} />} info="lineMove">
          {moves.length === 0 ? (
            <EmptyState title="No lines have moved">Movement appears once a prop has more than one recorded snapshot.</EmptyState>
          ) : (
            <ul className="space-y-2">
              {moves.slice(0, 14).map((m) => {
                const p = index.players.get(m.prop.playerId);
                if (!p) return null;
                const up = m.move > 0;
                return (
                  <li key={m.prop.id}>
                    <button
                      onClick={() => openPlayer(p.id, m.prop.market)}
                      className="flex w-full items-center gap-3 rounded-3xl border border-white/[0.05] bg-white/[0.02] p-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.05]"
                    >
                      <PlayerAvatar player={p} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {p.lastName} <span className="font-normal text-muted">{MARKETS[m.prop.market].short}</span>
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                          <span className="text-slate-300 num">
                            {fmtNum(m.prop.openLine)} → {fmtNum(m.prop.line)}
                          </span>
                          {m.steam && <span className="rounded-full bg-warn/10 px-2 py-0.5 font-semibold text-warn">Steam</span>}
                          {m.reverse && <span className="rounded-full bg-teal/10 px-2 py-0.5 font-semibold text-teal">Reverse juice</span>}
                        </span>
                      </span>
                      <Sparkline values={m.prop.movement.map((x) => x.line)} width={64} height={30} color={up ? C.teal : C.neg} className="hidden shrink-0 sm:block xl:hidden 2xl:block" />
                      <span className={cn('flex shrink-0 items-center gap-0.5 rounded-full px-2 py-1 text-xs font-bold num', up ? 'bg-teal/15 text-teal' : 'bg-neg/15 text-neg')}>
                        {up ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                        {`${up ? '+' : ''}${fmtNum(m.move)}`}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Bento>
      </div>
    </div>
  );
}
