import { AlertTriangle, ArrowLeftRight, BookmarkPlus, Calculator, Layers, Link2, Plus, Trash2, X } from 'lucide-react';
import { useMemo } from 'react';
import { BOOKS, BOOK_ORDER, MARKETS } from '../data/constants';
import type { BookKey, SlipLeg } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { usePicks } from '../context/PicksContext';
import { legId, useSlip } from '../context/SlipContext';
import {
  americanToDecimal,
  americanToProb,
  bestPriceOrNull,
  correlationStats,
  decimalToAmerican,
  devig,
  fmtNum,
  fmtOdds,
  fmtPct,
  legPairStats,
  sharpBook,
  summarize,
  type CorrelationStats,
} from '../lib/analytics';
import { cn } from '../lib/cn';
import { gameKey, sideLetter, sideWord } from '../lib/format';
import { Bento } from '../components/ui/Bento';
import { EmptyState } from '../components/ui/EmptyState';
import { DemoTag, FreshBadge } from '../components/ui/Freshness';
import { InfoTip } from '../components/ui/InfoTip';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { BookDot } from '../components/ui/BookBadge';

const QUICK_STAKES = [5, 10, 25, 50, 100];
const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

function Metric({ label, value, sub, tone, info }: { label: string; value: string; sub?: string; tone?: string; info?: 'parlay' | 'modelProb' | 'coHit' | 'ev' }) {
  return (
    <div className="bento-inset px-4 py-3">
      <p className="eyebrow flex items-center gap-1">
        {label} {info && <InfoTip term={info} />}
      </p>
      <p className={cn('font-display text-2xl font-bold num', tone)}>{value}</p>
      {sub && <p className="text-xs text-muted num">{sub}</p>}
    </div>
  );
}

export function SlipBuilder() {
  const { dataset, index, demo } = useData();
  const { openPlayer, go } = useNav();
  const { legs, stake, setStake, remove, clear, add } = useSlip();
  const { save, findOpen } = usePicks();

  // ------------------------------------------------------------------ per-leg model probability
  const legModels = useMemo(
    () =>
      legs.map((leg) => {
        const player = index.players.get(leg.playerId);
        const prop = index.props.get(`${leg.playerId}:${leg.market}`);
        const logs = index.logsByPlayer.get(leg.playerId) ?? [];
        const hit = summarize(logs.slice(0, 20), leg.market, leg.line, leg.side);
        const sharp = prop ? sharpBook(prop) : undefined;
        const sharpFair = sharp && sharp.line === leg.line ? devig(sharp.over, sharp.under, leg.side) : null;
        const implied = americanToProb(leg.odds);
        // Market anchor: sharp no-vig when available, otherwise this price's implied probability.
        const fair = sharpFair ?? implied;
        // Blend sample hit rate with the market anchor (sample-size weighted) to tame small-sample noise.
        const w = hit.total / (hit.total + 20);
        const p = hit.total ? w * hit.rate + (1 - w) * fair : fair;
        // A leg whose price is no longer offered (line moved / book dropped it) is flagged, not silently repriced.
        const live = prop?.books.find((b) => b.book === leg.book);
        const priceChanged = !live || live.line !== leg.line || live[leg.side] !== leg.odds;
        return { leg, player, prop, hit, implied, sharpFair, p, priceChanged, live };
      }),
    [legs, index],
  );

  // ------------------------------------------------------------------ pairwise correlation
  const { pairs, thin } = useMemo(() => {
    const out: { a: SlipLeg; b: SlipLeg; stats: CorrelationStats; lift: number }[] = [];
    const thinPairs: { a: SlipLeg; b: SlipLeg }[] = [];
    for (let i = 0; i < legs.length; i++) {
      for (let j = i + 1; j < legs.length; j++) {
        const s = legPairStats(index, legs[i], legs[j]);
        if (!s) {
          // Same game but too few shared games to measure: say so instead of guessing.
          const pa = index.players.get(legs[i].playerId);
          const pb = index.players.get(legs[j].playerId);
          if (pa && pb && gameKey(pa) === gameKey(pb)) thinPairs.push({ a: legs[i], b: legs[j] });
          continue;
        }
        const shrunk = 1 + ((s.lift || 1) - 1) * (s.shared / (s.shared + 10));
        out.push({ a: legs[i], b: legs[j], stats: s, lift: Math.min(2.5, Math.max(0.4, shrunk)) });
      }
    }
    return { pairs: out, thin: thinPairs };
  }, [legs, index]);

  const decimal = legs.reduce((acc, l) => acc * americanToDecimal(l.odds), 1);
  const independent = legModels.reduce((acc, m) => acc * m.p, 1);
  const corrFactor = pairs.reduce((acc, p) => acc * p.lift, 1);
  const minLeg = legModels.length ? Math.min(...legModels.map((m) => m.p)) : 0;
  const adjusted = legs.length ? Math.min(minLeg, independent * corrFactor) : 0;
  const implied = legs.length ? 1 / decimal : 0;
  const ev = legs.length ? adjusted * decimal - 1 : 0;
  const payout = stake * decimal;
  const books = [...new Set(legs.map((l) => l.book))];

  // ------------------------------------------------------------------ suggestions
  const suggestions = useMemo(() => {
    const ids = new Set(legs.map((l) => l.id));
    const slipPlayers = new Set(legs.map((l) => l.playerId));
    return dataset.correlations
      .map((c) => correlationStats(index, c))
      .filter((s) => s.shared >= 5 && !s.pair.legs.every((l) => ids.has(legId(l.playerId, l.market, l.side))))
      .filter((s) => s.pair.legs.every((l) => (index.props.get(`${l.playerId}:${l.market}`)?.books.length ?? 0) > 0))
      .sort((a, b) => {
        const rel = (s: CorrelationStats) => (s.pair.legs.some((l) => slipPlayers.has(l.playerId)) ? 1 : 0);
        return rel(b) - rel(a) || b.coHitRate - a.coHitRate;
      })
      .slice(0, 4);
  }, [dataset.correlations, index, legs]);

  const flip = (leg: SlipLeg) => {
    const side = leg.side === 'over' ? 'under' : 'over';
    const best = bestPriceOrNull(index.props.get(`${leg.playerId}:${leg.market}`), side);
    if (!best) return;
    remove(leg.id);
    add({ id: legId(leg.playerId, leg.market, side), playerId: leg.playerId, market: leg.market, side, line: best.line, odds: best.odds, book: best.book }, `Switched to ${side}`);
  };

  const switchBook = (leg: SlipLeg, book: BookKey) => {
    const b = index.props.get(`${leg.playerId}:${leg.market}`)?.books.find((x) => x.book === book);
    if (!b) return;
    add({ ...leg, book, line: b.line, odds: b[leg.side] }, `Now using ${BOOKS[book].name} ${fmtOdds(b[leg.side])}`);
  };

  const stackSuggestion = (s: CorrelationStats) =>
    add(
      s.pair.legs.flatMap((l) => {
        const best = bestPriceOrNull(index.props.get(`${l.playerId}:${l.market}`), l.side);
        return best ? [{ id: legId(l.playerId, l.market, l.side), playerId: l.playerId, market: l.market, side: l.side, line: best.line, odds: best.odds, book: best.book }] : [];
      }),
      'Stack added to slip',
    );

  const saveAll = () => {
    let n = 0;
    legModels.forEach(({ leg, player }) => {
      if (!player || findOpen(leg.playerId, leg.market, leg.side)) return;
      save({
        playerId: player.id,
        playerName: player.name,
        sport: player.sport,
        team: player.team,
        opponent: player.nextGame.opponent,
        market: leg.market,
        side: leg.side,
        line: leg.line,
        odds: leg.odds,
        book: leg.book,
        gameAt: player.nextGame.startsAt || null,
        demo,
        status: 'pending',
      });
      n++;
    });
    return n;
  };

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      <div className="space-y-5 xl:col-span-7">
        <Bento
          title="Your slip"
          subtitle={legs.length ? `${legs.length} leg${legs.length === 1 ? '' : 's'} · saved on this device` : 'Add legs from the Prop Board, Player Lab or Edge Scanner'}
          icon={<Layers size={15} />}
          badge={<DemoTag className="ml-1" />}
          action={
            legs.length > 0 && (
              <div className="flex gap-1.5">
                <button className="pill pill-sm pill-idle" onClick={() => saveAll()} title="Save every leg to My Picks as pending">
                  <BookmarkPlus size={12} /> Track
                </button>
                <button className="pill pill-sm pill-coral" onClick={clear}>
                  <Trash2 size={12} /> Clear
                </button>
              </div>
            )
          }
        >
          {!legs.length ? (
            <EmptyState
              icon={<Layers size={22} />}
              title="Build a parlay"
              action={
                <>
                  <button className="pill pill-volt" onClick={() => go({ view: 'board' })}>
                    Browse the Prop Board
                  </button>
                  <button className="pill pill-idle" onClick={() => go({ view: 'lab' })}>
                    Open Player Lab
                  </button>
                </>
              }
            >
              Stack same-game props with a measured co-hit history, or tap + on any price to add a leg. The math on the right updates as you go.
            </EmptyState>
          ) : (
            <ul className="space-y-2.5">
              {legModels.map(({ leg, player, prop, hit, implied: legImplied, sharpFair, p, priceChanged, live }) => {
                if (!player) {
                  return (
                    <li key={leg.id} className="bento-inset flex items-center justify-between gap-3 p-3 text-sm text-muted">
                      This leg's player isn't in the current data set.
                      <button className="icon-btn h-8 w-8" onClick={() => remove(leg.id)} aria-label="Remove leg">
                        <X size={13} />
                      </button>
                    </li>
                  );
                }
                const quoting = BOOK_ORDER.filter((bk) => prop?.books.some((b) => b.book === bk));
                return (
                  <li key={leg.id} className="bento-inset animate-float-in p-3">
                    <div className="flex items-start gap-3">
                      <button onClick={() => openPlayer(player.id, leg.market)} className="shrink-0" aria-label={`Open ${player.name} in Player Lab`}>
                        <PlayerAvatar player={player} size="md" />
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold">{player.name}</p>
                        <p className="truncate text-sm">
                          <span className={leg.side === 'over' ? 'font-semibold text-accent' : 'font-semibold text-teal'}>{sideWord(leg.side)}</span> <span className="num">{fmtNum(leg.line)}</span>{' '}
                          <span className="text-muted">{MARKETS[leg.market].label}</span>
                        </p>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        <button className="icon-btn h-8 w-8" onClick={() => flip(leg)} aria-label={`Switch to ${leg.side === 'over' ? 'under' : 'over'}`} title="Switch over/under">
                          <ArrowLeftRight size={13} />
                        </button>
                        <button className="icon-btn h-8 w-8 hover:text-neg" onClick={() => remove(leg.id)} aria-label={`Remove ${player.lastName} from slip`}>
                          <X size={13} />
                        </button>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.05] py-0.5 pl-0.5 pr-1">
                        <BookDot book={leg.book} className="h-6 min-w-6" />
                        <span className="sr-only">Sportsbook</span>
                        <select
                          value={leg.book}
                          onChange={(e) => switchBook(leg, e.target.value as BookKey)}
                          className="cursor-pointer bg-transparent py-1 pr-1 text-sm font-bold text-text outline-none num"
                          aria-label={`Sportsbook for ${player.lastName}`}
                        >
                          {quoting.length ? (
                            quoting.map((bk) => {
                              const b = prop!.books.find((x) => x.book === bk)!;
                              return (
                                <option key={bk} value={bk} className="bg-surface">
                                  {BOOKS[bk].abbr} {fmtOdds(b[leg.side])}
                                  {b.line !== leg.line ? ` @ ${fmtNum(b.line)}` : ''}
                                </option>
                              );
                            })
                          ) : (
                            <option value={leg.book}>
                              {BOOKS[leg.book].abbr} {fmtOdds(leg.odds)}
                            </option>
                          )}
                        </select>
                      </label>
                      <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] text-muted num" title="Implied probability of this price">
                        Implied {fmtPct(legImplied, 1)}
                      </span>
                      <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] text-muted num" title={sharpFair !== null ? 'Pinnacle no-vig fair probability' : 'No sharp price at this line'}>
                        Fair {sharpFair !== null ? fmtPct(sharpFair, 1) : '—'}
                      </span>
                      <span className="rounded-full bg-teal/10 px-2.5 py-1 text-[11px] font-semibold text-teal num" title="Model estimate: L20 hit rate blended with the market">
                        Model {fmtPct(p, 1)}
                      </span>
                      <span className="rounded-full bg-white/[0.05] px-2.5 py-1 text-[11px] text-muted num">
                        L20 {hit.total ? `${hit.hits}/${hit.total}` : '—'}
                      </span>
                      {prop && <FreshBadge at={prop.updatedAt} compact />}
                    </div>
                    {priceChanged && (
                      <p className="mt-2 flex items-start gap-1.5 text-[11px] text-warn">
                        <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                        {live
                          ? `${BOOKS[leg.book].name} now shows ${sideLetter(leg.side)} ${fmtNum(live.line)} ${fmtOdds(live[leg.side])} — the slip still uses the price you added.`
                          : `${BOOKS[leg.book].name} no longer lists this prop in the current data.`}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Bento>

        {(pairs.length > 0 || thin.length > 0) && (
          <Bento title="Correlation map" subtitle="Historical same-game co-hit rate for each linked pair in your slip" icon={<Link2 size={15} />} info="coHit">
            <div className="space-y-2">
              {pairs.map(({ a, b, stats, lift }) => {
                const pa = index.players.get(a.playerId)!;
                const pb = index.players.get(b.playerId)!;
                return (
                  <div key={`${a.id}|${b.id}`} className="flex flex-wrap items-center gap-2 rounded-3xl bg-white/[0.03] p-2.5 text-xs">
                    <span className="rounded-full bg-white/[0.06] px-2.5 py-1 font-medium">
                      {pa.lastName} {sideLetter(a.side)} {fmtNum(a.line)} {MARKETS[a.market].short}
                    </span>
                    <span className="text-slate-600">+</span>
                    <span className="rounded-full bg-white/[0.06] px-2.5 py-1 font-medium">
                      {pb.lastName} {sideLetter(b.side)} {fmtNum(b.line)} {MARKETS[b.market].short}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5">
                      <span className="rounded-full border border-teal/30 bg-teal/10 px-2.5 py-1 font-bold text-teal num">
                        {fmtPct(stats.coHitRate)} co-hit ({stats.coHits}/{stats.shared})
                      </span>
                      <span className={cn('rounded-full px-2.5 py-1 font-bold num', lift >= 1 ? 'bg-accent/15 text-accent' : 'bg-neg/15 text-neg')} title="Applied (shrunk) lift">
                        {lift.toFixed(2)}×
                      </span>
                    </span>
                  </div>
                );
              })}
              {thin.map(({ a, b }) => {
                const pa = index.players.get(a.playerId)!;
                const pb = index.players.get(b.playerId)!;
                return (
                  <p key={`${a.id}|${b.id}`} className="rounded-3xl border border-dashed border-white/10 p-2.5 text-xs text-muted">
                    {pa.lastName} + {pb.lastName} are in the same game, but fewer than 5 shared games exist — no correlation adjustment is applied.
                  </p>
                );
              })}
            </div>
          </Bento>
        )}
      </div>

      <div className="space-y-5 xl:col-span-5">
        <Bento title="Parlay math" subtitle="Estimates from historical data and market prices — not guarantees" icon={<Calculator size={15} />} info="parlay" className="xl:sticky xl:top-24">
          <div className="grid grid-cols-2 gap-3">
            <Metric label="Combined odds" value={legs.length ? fmtOdds(decimalToAmerican(decimal)) : '—'} sub={legs.length ? `${decimal.toFixed(2)} decimal · ${fmtPct(implied, 1)} implied` : 'No legs yet'} />
            <Metric label="Est. hit chance" info="modelProb" value={legs.length ? fmtPct(adjusted, 1) : '—'} sub={legs.length ? `${fmtPct(independent, 1)} if legs were independent` : undefined} tone="text-teal" />
            <Metric
              label="Correlation adj."
              info="coHit"
              value={legs.length > 1 && pairs.length ? `${corrFactor >= 1 ? '+' : ''}${fmtPct(corrFactor - 1)}` : '—'}
              sub={pairs.length ? `${pairs.length} measured pair${pairs.length === 1 ? '' : 's'}` : legs.length > 1 ? 'No measured pairs' : undefined}
              tone={corrFactor >= 1 ? 'text-accent' : 'text-neg'}
            />
            <Metric
              label="Est. value"
              info="ev"
              value={legs.length ? `${ev >= 0 ? '+' : ''}${fmtPct(ev, 1)}` : '—'}
              sub={legs.length ? `${ev >= 0 ? '+' : '−'}${money(Math.abs(ev * stake))} on ${money(stake)} (model)` : undefined}
              tone={ev >= 0 ? 'text-pos' : 'text-neg'}
            />
          </div>

          <div className="mt-4 space-y-3">
            <label className="flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-4 pr-1.5">
              <span className="text-sm text-muted">Stake</span>
              <span className="text-slate-500">$</span>
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(Math.max(0, Number(e.target.value) || 0))}
                className="no-spin w-full min-w-0 bg-transparent font-display text-lg font-bold text-text outline-none num"
                aria-label="Stake in dollars"
              />
              <span className="shrink-0 rounded-full bg-accent px-3.5 py-2 text-sm font-bold text-ink num">Pays {money(legs.length ? payout : 0)}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {QUICK_STAKES.map((s) => (
                <button key={s} className={cn('pill pill-sm', stake === s ? 'pill-violet' : 'pill-idle')} onClick={() => setStake(s)}>
                  ${s}
                </button>
              ))}
            </div>
            {legs.length > 0 && <p className="text-xs text-muted num">Profit if every leg wins: {money(Math.max(0, payout - stake))}</p>}
            <div className="space-y-2 rounded-2xl bg-white/[0.04] px-3.5 py-3 text-[11px] leading-relaxed text-muted">
              <p>
                <strong className="text-slate-300">How this is estimated:</strong> each leg's L20 hit rate is blended with Pinnacle's no-vig price (or the leg's own implied price when
                Pinnacle isn't quoting), then multiplied with the measured, shrunk co-hit lift of linked pairs. Pairs with under 5 shared games get no adjustment.
              </p>
              <p>Sportsbooks price same-game correlation too, so a real same-game parlay usually pays less than these multiplied odds.</p>
              {books.length > 1 && (
                <p className="text-warn">
                  Legs come from different books ({books.map((b) => BOOKS[b].abbr).join(', ')}). They can't be placed as one ticket — pick a single book per leg in the selectors above.
                </p>
              )}
            </div>
          </div>
        </Bento>

        <Bento title="Suggested stacks" subtitle="Highest measured co-hit rates at current lines" icon={<Link2 size={15} />} info="coHit">
          {suggestions.length ? (
            <div className="space-y-2.5">
              {suggestions.map((s) => {
                const [a, b] = s.pair.legs.map((l) => ({ l, p: index.players.get(l.playerId)!, prop: index.props.get(`${l.playerId}:${l.market}`)! }));
                return (
                  <div key={s.pair.id} className="bento-inset flex items-center gap-3 p-3">
                    <span className="flex shrink-0 -space-x-3">
                      <PlayerAvatar player={a.p} size="sm" className="ring-2 ring-surface" />
                      {b.p.id !== a.p.id && <PlayerAvatar player={b.p} size="sm" className="ring-2 ring-surface" />}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{s.pair.label}</p>
                      <p className="truncate text-xs text-muted">
                        {a.p.lastName} {sideLetter(a.l.side)} {fmtNum(a.prop.line)} {MARKETS[a.l.market].short} + {b.p.lastName} {sideLetter(b.l.side)} {fmtNum(b.prop.line)} {MARKETS[b.l.market].short}
                      </p>
                      <p className="text-[11px] text-slate-500 num">
                        {s.coHits}/{s.shared} games together
                      </p>
                    </div>
                    <span className="shrink-0 rounded-full border border-teal/30 bg-teal/10 px-2 py-1 text-xs font-bold text-teal num">{fmtPct(s.coHitRate)}</span>
                    <button className="icon-btn shrink-0 border-accent/40 bg-accent/10 text-accent" onClick={() => stackSuggestion(s)} aria-label={`Add stack: ${s.pair.label}`}>
                      <Plus size={15} />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-6 text-center text-sm text-muted">No correlated pairs have enough shared games right now.</p>
          )}
        </Bento>
      </div>
    </div>
  );
}
