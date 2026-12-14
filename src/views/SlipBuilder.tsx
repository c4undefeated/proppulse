import { ArrowLeftRight, Info, Layers, Link2, Plus, Trash2, X } from 'lucide-react';
import { useMemo } from 'react';
import { BOOKS, MARKETS } from '../data/constants';
import type { SlipLeg } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { legId, useSlip } from '../context/SlipContext';
import {
  americanToDecimal,
  americanToProb,
  bestPrice,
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
import { Bento } from '../components/ui/Bento';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { BookDot } from '../components/ui/BookBadge';

const QUICK_STAKES = [5, 10, 25, 50, 100];
const money = (n: number) => n.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

export function SlipBuilder() {
  const { dataset, index } = useData();
  const { openPlayer, go } = useNav();
  const { legs, stake, setStake, remove, clear, add } = useSlip();

  // ------------------------------------------------------------------ per-leg model probability
  const legModels = useMemo(
    () =>
      legs.map((leg) => {
        const player = index.players.get(leg.playerId);
        const prop = index.props.get(`${leg.playerId}:${leg.market}`);
        const logs = index.logsByPlayer.get(leg.playerId) ?? [];
        const hit = summarize(logs.slice(0, 20), leg.market, leg.line, leg.side);
        const sharp = prop ? sharpBook(prop) : undefined;
        const fair = sharp && sharp.line === leg.line ? devig(sharp.over, sharp.under, leg.side) : americanToProb(leg.odds);
        // Blend sample hit rate with the sharp market (sample-size weighted) to tame small-sample noise.
        const w = hit.total / (hit.total + 20);
        const p = hit.total ? w * hit.rate + (1 - w) * fair : fair;
        return { leg, player, prop, hit, fair, p };
      }),
    [legs, index],
  );

  // ------------------------------------------------------------------ pairwise correlation
  const pairs = useMemo(() => {
    const out: { a: SlipLeg; b: SlipLeg; stats: CorrelationStats; lift: number }[] = [];
    for (let i = 0; i < legs.length; i++) {
      for (let j = i + 1; j < legs.length; j++) {
        const s = legPairStats(index, legs[i], legs[j]);
        if (!s) continue;
        const shrunk = 1 + ((s.lift || 1) - 1) * (s.shared / (s.shared + 10));
        out.push({ a: legs[i], b: legs[j], stats: s, lift: Math.min(2.5, Math.max(0.4, shrunk)) });
      }
    }
    return out;
  }, [legs, index]);

  const decimal = legs.reduce((acc, l) => acc * americanToDecimal(l.odds), 1);
  const independent = legModels.reduce((acc, m) => acc * m.p, 1);
  const corrFactor = pairs.reduce((acc, p) => acc * p.lift, 1);
  const minLeg = legModels.length ? Math.min(...legModels.map((m) => m.p)) : 0;
  const adjusted = legs.length ? Math.min(minLeg, independent * corrFactor) : 0;
  const implied = legs.length ? 1 / decimal : 0;
  const ev = legs.length ? adjusted * decimal - 1 : 0;
  const payout = stake * decimal;

  // ------------------------------------------------------------------ suggestions
  const suggestions = useMemo(() => {
    const ids = new Set(legs.map((l) => l.id));
    const slipPlayers = new Set(legs.map((l) => l.playerId));
    return dataset.correlations
      .map((c) => correlationStats(index, c))
      .filter((s) => s.shared >= 5 && !s.pair.legs.every((l) => ids.has(legId(l.playerId, l.market, l.side))))
      .sort((a, b) => {
        const rel = (s: CorrelationStats) => (s.pair.legs.some((l) => slipPlayers.has(l.playerId)) ? 1 : 0);
        return rel(b) - rel(a) || b.coHitRate - a.coHitRate;
      })
      .slice(0, 4);
  }, [dataset.correlations, index, legs]);

  const flip = (leg: SlipLeg) => {
    const prop = index.props.get(`${leg.playerId}:${leg.market}`);
    if (!prop) return;
    const side = leg.side === 'over' ? 'under' : 'over';
    const best = bestPrice(prop, side);
    remove(leg.id);
    add({ id: legId(leg.playerId, leg.market, side), playerId: leg.playerId, market: leg.market, side, line: best.line, odds: best.odds, book: best.book }, `Flipped to ${side}`);
  };

  const stackSuggestion = (s: CorrelationStats) =>
    add(
      s.pair.legs.map((l) => {
        const prop = index.props.get(`${l.playerId}:${l.market}`)!;
        const best = bestPrice(prop, l.side);
        return { id: legId(l.playerId, l.market, l.side), playerId: l.playerId, market: l.market, side: l.side, line: best.line, odds: best.odds, book: best.book };
      }),
      'Stack added to slip',
    );

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      <div className="space-y-5 xl:col-span-7">
        <Bento
          title="Your Slip"
          subtitle={legs.length ? `${legs.length} leg${legs.length === 1 ? '' : 's'} · saved on this device` : 'Add legs from Player Lab, Leaders or the +EV scanner'}
          icon={<Layers size={15} />}
          action={
            legs.length > 0 && (
              <button className="pill pill-sm pill-coral" onClick={clear}>
                <Trash2 size={12} /> Clear
              </button>
            )
          }
        >
          {!legs.length ? (
            <div className="flex flex-col items-center gap-4 rounded-3xl border border-dashed border-white/10 px-6 py-12 text-center">
              <span className="grid h-14 w-14 place-items-center rounded-full bg-violet/15 text-violet-200">
                <Layers size={24} />
              </span>
              <div>
                <p className="font-display text-lg font-semibold">Build a correlated parlay</p>
                <p className="mt-1 max-w-sm text-sm text-white/50">Stack same-game props with high co-hit rates, or tap any sportsbook price to add a leg.</p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button className="pill pill-volt" onClick={() => go({ view: 'lab' })}>
                  Open Player Lab
                </button>
                <button className="pill pill-idle" onClick={() => go({ view: 'leaders' })}>
                  Browse Leaders
                </button>
              </div>
            </div>
          ) : (
            <ul className="space-y-2.5">
              {legModels.map(({ leg, player, hit, p }) => {
                if (!player) return null;
                return (
                  <li key={leg.id} className="bento-inset flex items-center gap-3 p-3 animate-float-in">
                    <button onClick={() => openPlayer(player.id, leg.market)} className="shrink-0" aria-label={`Open ${player.name}`}>
                      <PlayerAvatar player={player} size="md" />
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{player.name}</p>
                      <p className="truncate text-sm">
                        <span className={leg.side === 'over' ? 'font-semibold text-volt' : 'font-semibold text-cyan'}>{leg.side === 'over' ? 'Over' : 'Under'}</span>{' '}
                        <span className="num">{fmtNum(leg.line)}</span> <span className="text-white/55">{MARKETS[leg.market].label}</span>
                      </p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-white/45 num">
                        <span className="rounded-full bg-white/[0.06] px-2 py-0.5">
                          L20 {hit.hits}/{hit.total}
                        </span>
                        <span className="rounded-full bg-white/[0.06] px-2 py-0.5">Model {fmtPct(p)}</span>
                        <span className="rounded-full bg-white/[0.06] px-2 py-0.5">{player.nextGame.label}</span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] py-0.5 pl-0.5 pr-2.5 text-sm font-bold num">
                        <BookDot book={leg.book} className="h-5 min-w-5 text-[8px]" />
                        {fmtOdds(leg.odds)}
                      </span>
                      <span className="flex gap-1">
                        <button className="icon-btn h-7 w-7" onClick={() => flip(leg)} aria-label="Flip over/under" title="Flip side">
                          <ArrowLeftRight size={13} />
                        </button>
                        <button className="icon-btn h-7 w-7 hover:text-coral" onClick={() => remove(leg.id)} aria-label="Remove leg">
                          <X size={13} />
                        </button>
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Bento>

        {pairs.length > 0 && (
          <Bento title="Correlation Map" subtitle="Historical same-game co-hit rate for every connected pair in your slip" icon={<Link2 size={15} />}>
            <div className="space-y-2">
              {pairs.map(({ a, b, stats, lift }) => {
                const pa = index.players.get(a.playerId)!;
                const pb = index.players.get(b.playerId)!;
                return (
                  <div key={`${a.id}|${b.id}`} className="flex flex-wrap items-center gap-2 rounded-3xl bg-white/[0.03] p-2.5 text-xs">
                    <span className="rounded-full bg-white/[0.06] px-2.5 py-1 font-medium">
                      {pa.lastName} {a.side === 'over' ? 'O' : 'U'} {fmtNum(a.line)} {MARKETS[a.market].short}
                    </span>
                    <span className="text-white/30">+</span>
                    <span className="rounded-full bg-white/[0.06] px-2.5 py-1 font-medium">
                      {pb.lastName} {b.side === 'over' ? 'O' : 'U'} {fmtNum(b.line)} {MARKETS[b.market].short}
                    </span>
                    <span className="ml-auto flex items-center gap-1.5">
                      <span className="rounded-full border border-cyan/40 bg-cyan/10 px-2.5 py-1 font-bold text-cyan num">
                        {fmtPct(stats.coHitRate)} co-hit ({stats.coHits}/{stats.shared})
                      </span>
                      <span className={cn('rounded-full px-2.5 py-1 font-bold num', lift >= 1 ? 'bg-volt/15 text-volt' : 'bg-coral/15 text-coral')}>{lift.toFixed(2)}×</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </Bento>
        )}
      </div>

      <div className="space-y-5 xl:col-span-5">
        <Bento title="Parlay Math" subtitle="Correlation-adjusted probability vs. the price you're getting" icon={<Info size={15} />}>
          <div className="grid grid-cols-2 gap-3">
            <div className="bento-inset px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Parlay odds</p>
              <p className="font-display text-2xl font-bold num">{legs.length ? fmtOdds(decimalToAmerican(decimal)) : '—'}</p>
              <p className="text-xs text-white/40 num">{legs.length ? `${decimal.toFixed(2)} dec · ${fmtPct(implied, 1)} implied` : 'no legs yet'}</p>
            </div>
            <div className="bento-inset px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Model hit prob</p>
              <p className="font-display text-2xl font-bold text-cyan num">{legs.length ? fmtPct(adjusted, 1) : '—'}</p>
              <p className="text-xs text-white/40 num">{legs.length ? `${fmtPct(independent, 1)} if independent` : ' '}</p>
            </div>
            <div className="bento-inset px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Correlation boost</p>
              <p className={cn('font-display text-2xl font-bold num', corrFactor >= 1 ? 'text-volt' : 'text-coral')}>
                {legs.length > 1 ? `${corrFactor >= 1 ? '+' : ''}${fmtPct(corrFactor - 1)}` : '—'}
              </p>
              <p className="text-xs text-white/40 num">{pairs.length} linked pair{pairs.length === 1 ? '' : 's'}</p>
            </div>
            <div className="bento-inset px-4 py-3">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">Expected value</p>
              <p className={cn('font-display text-2xl font-bold num', ev >= 0 ? 'text-volt' : 'text-coral')}>
                {legs.length ? `${ev >= 0 ? '+' : ''}${fmtPct(ev, 1)}` : '—'}
              </p>
              <p className="text-xs text-white/40 num">{legs.length ? `${ev >= 0 ? '+' : ''}${money(ev * stake)} on ${money(stake)}` : ' '}</p>
            </div>
          </div>

          <div className="mt-4 space-y-3">
            <label className="flex items-center gap-3 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-4 pr-1.5">
              <span className="text-sm text-white/55">Stake</span>
              <span className="text-white/40">$</span>
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={stake}
                onChange={(e) => setStake(Math.max(0, Number(e.target.value) || 0))}
                className="no-spin w-full min-w-0 bg-transparent font-display text-lg font-bold text-white outline-none num"
                aria-label="Stake"
              />
              <span className="shrink-0 rounded-full bg-volt px-4 py-2 text-sm font-bold text-obsidian shadow-volt num">To win {money(Math.max(0, payout - stake))}</span>
            </label>
            <div className="flex flex-wrap gap-2">
              {QUICK_STAKES.map((s) => (
                <button key={s} className={cn('pill pill-sm', stake === s ? 'pill-violet' : 'pill-idle')} onClick={() => setStake(s)}>
                  ${s}
                </button>
              ))}
            </div>
            <p className="rounded-2xl bg-white/[0.04] px-3.5 py-2.5 text-[11px] leading-relaxed text-white/45">
              Model probability blends each leg's L20 hit rate with Pinnacle's no-vig price, then applies shrunken pairwise co-hit lift. Sportsbooks price same-game
              correlation too, so an SGP will usually pay less than the straight multiplied odds shown here
              {legs.some((l) => l.book !== legs[0]?.book) ? ` — and legs from different books (${[...new Set(legs.map((l) => BOOKS[l.book].abbr))].join(', ')}) can't be combined into one ticket` : ''}.
            </p>
          </div>
        </Bento>

        <Bento title="Suggested Stacks" subtitle="Highest historical co-hit rates at current lines" icon={<Link2 size={15} />}>
          <div className="space-y-2.5">
            {suggestions.map((s) => {
              const [a, b] = s.pair.legs.map((l) => ({ l, p: index.players.get(l.playerId)!, prop: index.props.get(`${l.playerId}:${l.market}`)! }));
              return (
                <div key={s.pair.id} className="bento-inset flex items-center gap-3 p-3">
                  <span className="flex shrink-0 -space-x-3">
                    <PlayerAvatar player={a.p} size="sm" className="ring-2 ring-[#121621]" />
                    {b.p.id !== a.p.id && <PlayerAvatar player={b.p} size="sm" className="ring-2 ring-[#121621]" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{s.pair.label}</p>
                    <p className="truncate text-xs text-white/50">
                      {a.p.lastName} {a.l.side === 'over' ? 'O' : 'U'} {fmtNum(a.prop.line)} {MARKETS[a.l.market].short} + {b.p.lastName} {b.l.side === 'over' ? 'O' : 'U'}{' '}
                      {fmtNum(b.prop.line)} {MARKETS[b.l.market].short}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-cyan/40 bg-cyan/10 px-2 py-1 text-xs font-bold text-cyan num">{fmtPct(s.coHitRate)}</span>
                  <button className="icon-btn shrink-0 border-volt/50 bg-volt/15 text-volt" onClick={() => stackSuggestion(s)} aria-label={`Stack ${s.pair.label}`}>
                    <Plus size={15} />
                  </button>
                </div>
              );
            })}
          </div>
        </Bento>
      </div>
    </div>
  );
}
