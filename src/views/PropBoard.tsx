import { Filter, Flame, Rows3, RotateCcw, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BOOKS, BOOK_ORDER, LEAGUES, LEAGUE_META, MARKETS, SPORT_STATS, TEAM_COUNT, ordinal } from '../data/constants';
import type { BookKey, Side, Sport, StatKey } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { americanToDecimal, americanToProb, devig, fmtNum, fmtPct, propRow, sharpBook, summarize, type PropRow, edgeOf } from '../lib/analytics';
import { legProbability } from '../lib/parlay';
import { modelValue } from '../lib/ev';
import { cn } from '../lib/cn';
import { dayLabel, gameDayKey, gameKey, gameTime, oppShort } from '../lib/format';
import { fold } from '../lib/search';
import { Bento } from '../components/ui/Bento';
import { EdgeRing } from '../components/ui/EdgeRing';
import { EmptyState } from '../components/ui/EmptyState';
import { DemoTag, FreshBadge } from '../components/ui/Freshness';
import { PropWarnings } from '../components/ui/PropWarnings';
import { InfoTip } from '../components/ui/InfoTip';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { rankText } from '../components/lab/MatchupMatrix';
import { HitChip, MoveTag, PriceTag, SaveButton, SideTag, SlipButton } from '../components/props/PropBits';

type SortKey = 'edge' | 'l10' | 'l20' | 'ev' | 'streak' | 'move' | 'time';
type SideFilter = 'best' | Side;
type RankingMode = 'value' | 'hitRate';

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'edge', label: 'Edge Score' },
  { value: 'l10', label: 'L10 hit rate' },
  { value: 'l20', label: 'L20 hit rate' },
  { value: 'ev', label: 'Expected value' },
  { value: 'streak', label: 'Hit streak' },
  { value: 'move', label: 'Line movement' },
  { value: 'time', label: 'Game time' },
];

interface BoardRow extends PropRow {
  /** Price shown: the best price, or the selected book's price when a book filter is set. */
  price: { book: BookKey; odds: number; line: number };
  /** EV of `price` vs. the sharp no-vig probability; null when no sharp book quotes the same line. */
  ev: number | null;
  modelEv: number | null;
}

const evAt = (r: PropRow, price: BoardRow['price']): number | null => {
  const sharp = sharpBook(r.prop);
  if (!sharp || sharp.line !== price.line || sharp.book === price.book) return null;
  return devig(sharp.over, sharp.under, r.side) * americanToDecimal(price.odds) - 1;
};

const sorter: Record<SortKey, (a: BoardRow, b: BoardRow) => number> = {
  edge: (a, b) => edgeOf(b) - edgeOf(a),
  l10: (a, b) => b.l10.rate - a.l10.rate || b.l20.rate - a.l20.rate,
  l20: (a, b) => b.l20.rate - a.l20.rate || b.l10.rate - a.l10.rate,
  ev: (a, b) => (b.ev ?? -9) - (a.ev ?? -9),
  streak: (a, b) => b.l20.streak - a.l20.streak || edgeOf(b) - edgeOf(a),
  move: (a, b) => Math.abs(b.move / (b.prop.openLine || 1)) - Math.abs(a.move / (a.prop.openLine || 1)),
  time: (a, b) => Date.parse(a.player.nextGame.startsAt) - Date.parse(b.player.nextGame.startsAt) || edgeOf(b) - edgeOf(a),
};

const num = (v: string | undefined, d: number) => (v !== undefined && v !== '' && !Number.isNaN(Number(v)) ? Number(v) : d);

function RangeField({ label, value, min, max, step, onChange, format, info }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; format: (v: number) => string; info?: 'hitRate' | 'edgeScore' | 'ev' }) {
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between gap-2 text-xs text-muted">
        <span className="flex items-center gap-1">
          {label} {info && <InfoTip term={info} />}
        </span>
        <span className={cn('font-semibold num', value > min ? 'text-accent' : 'text-slate-400')}>{value > min ? format(value) : 'Any'}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="pill-range"
        style={{ ['--pct' as string]: `${((value - min) / (max - min)) * 100}%` }}
        aria-label={label}
        aria-valuetext={value > min ? format(value) : 'Any'}
      />
    </label>
  );
}

/** How many rows were shown per set of filters, so coming Back from the Lab restores the same list. */
const shownCount = new Map<string, number>();
const filterKey = (p: Record<string, string>) => new URLSearchParams(Object.entries(p).sort(([a], [b]) => a.localeCompare(b))).toString();

export function PropBoard() {
  const { dataset, index } = useData();
  const { openPlayer, route, setParams } = useNav();
  const p = route.params;
  const [showFilters, setShowFilters] = useState(false);
  const [limit, setLimitState] = useState(() => shownCount.get(filterKey(p)) ?? 40);
  const setLimit = (n: number | ((l: number) => number)) =>
    setLimitState((l) => {
      const v = typeof n === 'function' ? n(l) : n;
      shownCount.set(filterKey(p), v);
      return v;
    });

  const sport = (p.sport as Sport | undefined) ?? 'ALL';
  const market = (p.market as StatKey | undefined) ?? 'ALL';
  const side = (p.side as SideFilter | undefined) ?? 'best';
  const book = (p.book as BookKey | undefined) ?? 'ALL';
  const ranking = (p.ranking as RankingMode | undefined) ?? 'value';
  const sort = (p.sort as SortKey | undefined) ?? (ranking === 'value' ? 'ev' : 'edge');
  const team = p.team ?? 'ALL';
  const game = p.game ?? 'ALL';
  const day = p.day ?? 'ALL';
  const q = p.q ?? '';
  const minHit = num(p.minHit, 0);
  const minEdge = num(p.minEdge, 0);
  const minEv = num(p.minEv, -1);

  const set = (patch: Record<string, string | number | undefined>) => {
    const next: Record<string, string> = { ...p };
    Object.entries(patch).forEach(([k, v]) => {
      if (v === undefined || v === 'ALL' || v === '') delete next[k];
      else next[k] = String(v);
    });
    setLimitState(40);
    setParams(next);
  };

  // Every prop, with model EV calculated independently for each side at the exact posted line.
  const all = useMemo(() => {
    const out: BoardRow[] = [];
    dataset.props.forEach((prop) => {
      const player = index.players.get(prop.playerId);
      if (!player) return;
      const logs = index.logsByPlayer.get(player.id) ?? [];
      const candidates = (['over', 'under'] as Side[]).map((candidateSide) => {
        const quotes = prop.books.filter((quote) => Math.abs(quote.line - prop.line) < 1e-9);
        const selected = book === 'ALL'
          ? quotes.reduce<(typeof quotes)[number] | null>((best, quote) =>
              !best || americanToDecimal(quote[candidateSide]) > americanToDecimal(best[candidateSide]) ? quote : best, null)
          : quotes.find((quote) => quote.book === book) ?? null;
        const hit = summarize(logs.slice(0, 20), prop.market, prop.line, candidateSide);
        const sharp = sharpBook(prop);
        const sharpFair = sharp && Math.abs(sharp.line - prop.line) < 1e-9
          ? devig(sharp.over, sharp.under, candidateSide)
          : null;
        const anchor = sharpFair ?? (selected ? americanToProb(selected[candidateSide]) : null);
        const probability = legProbability(hit.hits, hit.total, anchor);
        const pushProbability = Number.isInteger(prop.line) && hit.games > 0 ? hit.pushes / hit.games : Number.isInteger(prop.line) ? null : 0;
        const value = selected ? modelValue(probability, selected[candidateSide], pushProbability) : null;
        return { side: candidateSide, modelEv: value?.expectedValue ?? null };
      });
      const forcedSide = side === 'best' ? null : side;
      const highRateRow = propRow(index, prop, forcedSide ?? undefined);
      if (!highRateRow) return;
      const chosenSide = forcedSide ?? (ranking === 'value'
        ? (candidates[0].modelEv !== null || candidates[1].modelEv !== null
            ? ((candidates[0].modelEv ?? -Infinity) >= (candidates[1].modelEv ?? -Infinity) ? 'over' : 'under')
            : highRateRow.side)
        : highRateRow.side);
      const candidate = candidates.find((item) => item.side === chosenSide)!;
      const r = propRow(index, prop, chosenSide);
      if (!r) return;
      let price: BoardRow['price'] = r.best;
      if (book !== 'ALL') {
        const b = prop.books.find((x) => x.book === book);
        if (!b) return;
        price = { book: b.book, odds: b[chosenSide], line: b.line };
      }
      out.push({ ...r, price, ev: evAt(r, price), modelEv: candidate.modelEv });
    });
    return out;
  }, [dataset.props, index, side, book, ranking]);

  // Option lists come from the data (only values that exist).
  const options = useMemo(() => {
    const inSport = all.filter((r) => sport === 'ALL' || r.player.sport === sport);
    const teams = [...new Set(inSport.filter((r) => r.player.sport !== 'UFC').map((r) => `${r.player.sport}:${r.player.team}`))].sort();
    const games = new Map<string, string>();
    inSport.forEach((r) => {
      const k = gameKey(r.player);
      if (!games.has(k)) {
        const pl = r.player;
        const label = pl.sport === 'UFC' ? `${pl.lastName} vs ${pl.nextGame.opponentName ?? pl.nextGame.opponent}` : pl.nextGame.home ? `${pl.nextGame.opponent} @ ${pl.team}` : `${pl.team} @ ${pl.nextGame.opponent}`;
        games.set(k, `${label} · ${dayLabel(gameDayKey(pl))}`);
      }
    });
    const days = [...new Set(inSport.map((r) => gameDayKey(r.player)))].sort();
    const books = BOOK_ORDER.filter((b) => dataset.props.some((x) => x.books.some((y) => y.book === b)));
    return { teams, games: [...games.entries()].sort((a, b) => a[1].localeCompare(b[1])), days, books };
  }, [all, sport, dataset.props]);

  const rows = useMemo(() => {
    const needle = fold(q);
    return all
      .filter((r) => {
        if (sport !== 'ALL' && r.player.sport !== sport) return false;
        if (market !== 'ALL' && r.prop.market !== market) return false;
        if (team !== 'ALL' && `${r.player.sport}:${r.player.team}` !== team) return false;
        if (game !== 'ALL' && gameKey(r.player) !== game) return false;
        if (day !== 'ALL' && gameDayKey(r.player) !== day) return false;
        if (minHit > 0 && (r.l10.total === 0 || r.l10.rate * 100 < minHit)) return false;
        if (minEdge > 0 && edgeOf(r) < minEdge) return false;
        const activeEv = ranking === 'value' ? r.modelEv : r.ev;
        if (minEv > -1 && (activeEv === null || activeEv * 100 < minEv)) return false;
        if (needle && !fold(`${r.player.name} ${r.player.team} ${r.player.teamName} ${MARKETS[r.prop.market].label}`).includes(needle)) return false;
        return true;
      })
      .sort(ranking === 'value' && sort === 'ev' ? (a, b) => (b.modelEv ?? -9) - (a.modelEv ?? -9) : sorter[sort]);
  }, [all, sport, market, team, game, day, minHit, minEdge, minEv, q, sort, ranking]);

  const marketOptions: StatKey[] = sport === 'ALL' ? LEAGUES.flatMap((l) => SPORT_STATS[l.key]) : SPORT_STATS[sport];
  const activeCount = [market !== 'ALL', team !== 'ALL', game !== 'ALL', day !== 'ALL', book !== 'ALL', minHit > 0, minEdge > 0, minEv > -1].filter(Boolean).length;
  const anyFilter = activeCount > 0 || sport !== 'ALL' || q !== '' || side !== 'best';

  const chips: { label: string; clear: () => void }[] = [
    market !== 'ALL' && { label: MARKETS[market as StatKey]?.label ?? market, clear: () => set({ market: undefined }) },
    team !== 'ALL' && { label: team.split(':')[1], clear: () => set({ team: undefined }) },
    game !== 'ALL' && { label: options.games.find(([k]) => k === game)?.[1] ?? 'Game', clear: () => set({ game: undefined }) },
    day !== 'ALL' && { label: dayLabel(day), clear: () => set({ day: undefined }) },
    book !== 'ALL' && { label: `${BOOKS[book as BookKey]?.name ?? book} prices`, clear: () => set({ book: undefined }) },
    minHit > 0 && { label: `L10 ≥ ${minHit}%`, clear: () => set({ minHit: undefined }) },
    minEdge > 0 && { label: `Edge ≥ ${minEdge}`, clear: () => set({ minEdge: undefined }) },
    minEv > -1 && { label: `EV ≥ ${minEv}%`, clear: () => set({ minEv: undefined }) },
  ].filter(Boolean) as { label: string; clear: () => void }[];

  const filterPanel = (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Market</span>
        <select className="field" value={market} onChange={(e) => set({ market: e.target.value })}>
          <option value="ALL">All markets</option>
          {marketOptions.map((k) => (
            <option key={k} value={k}>
              {sport === 'ALL' ? `${MARKETS[k].sport} · ` : ''}
              {MARKETS[k].label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Game</span>
        <select className="field" value={game} onChange={(e) => set({ game: e.target.value })}>
          <option value="ALL">All games</option>
          {options.games.map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Team</span>
        <select className="field" value={team} onChange={(e) => set({ team: e.target.value })}>
          <option value="ALL">All teams</option>
          {options.teams.map((t) => (
            <option key={t} value={t}>
              {sport === 'ALL' ? t.replace(':', ' · ') : t.split(':')[1]}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 block text-xs text-muted">Date</span>
        <select className="field" value={day} onChange={(e) => set({ day: e.target.value })}>
          <option value="ALL">Any date</option>
          {options.days.map((d) => (
            <option key={d} value={d}>
              {dayLabel(d)}
            </option>
          ))}
        </select>
      </label>
      <label className="block">
        <span className="mb-1 flex items-center gap-1 text-xs text-muted">
          Sportsbook <InfoTip term="bestPrice" />
        </span>
        <select className="field" value={book} onChange={(e) => set({ book: e.target.value })}>
          <option value="ALL">Best price across books</option>
          {options.books.map((b) => (
            <option key={b} value={b}>
              {BOOKS[b].name} only
            </option>
          ))}
        </select>
      </label>
      <RangeField label="Min L10 hit rate" info="hitRate" value={minHit} min={0} max={90} step={5} onChange={(v) => set({ minHit: v || undefined })} format={(v) => `${v}%`} />
      <RangeField label="Min Edge Score" info="edgeScore" value={minEdge} min={0} max={90} step={5} onChange={(v) => set({ minEdge: v || undefined })} format={(v) => `${v}`} />
      <RangeField label="Min expected value" info="ev" value={minEv} min={-1} max={8} step={0.5} onChange={(v) => set({ minEv: v > -1 ? v : undefined })} format={(v) => `${v >= 0 ? '+' : ''}${v}%`} />
    </div>
  );

  return (
    <div className="space-y-4">
      <Bento
        title="Prop Board"
        subtitle={`${rows.length} of ${all.length} props · hit rates at the current consensus line · tap a prop to research it`}
        icon={<Rows3 size={15} />}
        badge={<DemoTag className="ml-1" />}
        bodyClassName="space-y-3"
      >
        {/* search + league */}
        <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center">
          <label className="relative flex min-w-0 items-center lg:w-72 lg:shrink-0">
            <Search size={15} className="pointer-events-none absolute left-3.5 text-slate-500" />
            <input value={q} onChange={(e) => set({ q: e.target.value })} placeholder="Filter by player, team or market" className="field pl-9 pr-9" aria-label="Filter props by player, team or market" />
            {q && (
              <button className="absolute right-2 grid h-7 w-7 place-items-center rounded-full text-slate-400 hover:bg-white/10" onClick={() => set({ q: undefined })} aria-label="Clear text filter">
                <X size={13} />
              </button>
            )}
          </label>
          <PillGroup
            ariaLabel="League"
            className="fade-x min-w-0 flex-1 py-0.5"
            value={sport}
            onChange={(s) => set({ sport: s, market: undefined, team: undefined, game: undefined })}
            options={[{ value: 'ALL' as const, label: 'All leagues' }, ...LEAGUES.map((l) => ({ value: l.key, label: `${l.emoji} ${l.label}` }))]}
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PillGroup
            ariaLabel="Board ranking"
            size="sm"
            tone="violet"
            value={ranking}
            onChange={(v) => set({ ranking: v, sort: undefined })}
            options={[
              { value: 'value' as const, label: 'Best Value (+EV)', hint: 'Rank by PropPulse model expected value' },
              { value: 'hitRate' as const, label: 'High Hit Rate', hint: 'Rank by recent L10/L20 hit rates' },
            ]}
          />
          <PillGroup
            ariaLabel="Over or under"
            size="sm"
            tone="cyan"
            value={side}
            onChange={(v) => set({ side: v === 'best' ? undefined : v })}
            options={[
              { value: 'best' as const, label: 'Best side', hint: 'The side with the better recent hit rate' },
              { value: 'over' as const, label: 'Overs' },
              { value: 'under' as const, label: 'Unders' },
            ]}
          />
          <button className={cn('pill pill-sm', showFilters || activeCount ? 'pill-violet' : 'pill-idle')} onClick={() => setShowFilters((s) => !s)} aria-expanded={showFilters} aria-controls="board-filters">
            <Filter size={12} /> Filters{activeCount ? ` · ${activeCount}` : ''}
          </button>
          <label className="ml-auto flex items-center gap-2 text-xs text-muted">
            Sort
            <select className="field w-auto py-1.5 pl-3 text-xs" value={sort} onChange={(e) => set({ sort: e.target.value === 'edge' ? undefined : e.target.value })}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {showFilters && (
          <div id="board-filters" className="bento-inset animate-fade-in p-4">
            {filterPanel}
          </div>
        )}

        {(chips.length > 0 || anyFilter) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {chips.map((c) => (
              <button key={c.label} onClick={c.clear} className="inline-flex items-center gap-1 rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-xs text-accent hover:bg-accent/15" aria-label={`Remove filter ${c.label}`}>
                {c.label} <X size={11} />
              </button>
            ))}
            {anyFilter && (
              <button className="pill pill-ghost pill-sm" onClick={() => setParams({})}>
                <RotateCcw size={12} /> Reset all
              </button>
            )}
          </div>
        )}
      </Bento>

      {rows.length === 0 ? (
        <div className="bento">
          <EmptyState
            icon={<Filter size={20} />}
            title="No props match these filters"
            action={
              <button className="pill pill-idle" onClick={() => setParams({})}>
                <RotateCcw size={13} /> Reset filters
              </button>
            }
          >
            Try lowering the minimum hit rate, Edge Score or EV, or widening the league and market.
          </EmptyState>
        </div>
      ) : (
        <>
          {/* ---------------------------------------------------------------- desktop table */}
          <div className="bento hidden !p-0 lg:block">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-sm">
                <thead>
                  <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-muted">
                    <th scope="col" className="py-3 pl-5 pr-2 font-semibold">Player</th>
                    <th scope="col" className="px-2 font-semibold">Prop</th>
                    <th scope="col" className="px-2 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        Hit rate <InfoTip term="timeframes" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 text-right font-semibold">
                      <span className="inline-flex items-center gap-1">
                        L10 avg <InfoTip term="average" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 text-center font-semibold">
                      <span className="inline-flex items-center gap-1">
                        Opp <InfoTip term="matchup" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 font-semibold">Price</th>
                    <th scope="col" className="px-2 text-right font-semibold">
                      <span className="inline-flex items-center gap-1">
                        EV <InfoTip term="ev" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 text-center font-semibold">
                      <span className="inline-flex items-center gap-1">
                        Edge <InfoTip term="edgeScore" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        Move <InfoTip term="lineMove" />
                      </span>
                    </th>
                    <th scope="col" className="px-2 font-semibold">Updated</th>
                    <th scope="col" className="py-3 pl-2 pr-5">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, limit).map((r) => (
                    <tr
                      key={`${r.prop.id}-${r.side}`}
                      className="group cursor-pointer border-b border-white/[0.04] transition-colors last:border-0 hover:bg-white/[0.03]"
                      onClick={() => openPlayer(r.player.id, r.prop.market, r.side)}
                    >
                      <td className="py-2.5 pl-5 pr-2">
                        <button className="flex min-w-0 items-center gap-2.5 text-left" onClick={(e) => (e.stopPropagation(), openPlayer(r.player.id, r.prop.market, r.side))}>
                          <PlayerAvatar player={r.player} size="sm" />
                          <span className="min-w-0">
                            <span className="block max-w-[180px] truncate font-semibold group-hover:underline group-hover:decoration-white/30 group-hover:underline-offset-4">{r.player.name}</span>
                            <span className="block max-w-[200px] truncate text-xs text-muted">
                              {LEAGUE_META[r.player.sport].emoji} {r.player.team} {oppShort(r.player)} · {gameTime(r.player)}
                            </span>
                          </span>
                        </button>
                      </td>
                      <td className="px-2">
                        <div className="flex items-center gap-2">
                          <SideTag side={r.side} line={r.prop.line} />
                          <span className="max-w-[120px] truncate text-xs text-muted">{MARKETS[r.prop.market].short}</span>
                        </div>
                      </td>
                      <td className="px-2">
                        <div className="flex items-center gap-1">
                          <HitChip label="L5" s={r.l5} />
                          <HitChip label="L10" s={r.l10} />
                          <HitChip label="L20" s={r.l20} />
                          {r.l20.streak >= 3 && (
                            <span className="ml-0.5 inline-flex items-center gap-0.5 text-xs font-semibold text-warn num" title={`${r.l20.streak} straight hits`}>
                              <Flame size={12} />
                              {r.l20.streak}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-2 text-right font-semibold num">{r.l10.total ? fmtNum(r.l10.avg) : '—'}</td>
                      <td className="px-2 text-center text-xs font-semibold num">
                        {r.rank ? <span className={rankText(r.rank, TEAM_COUNT[r.player.sport])}>{ordinal(r.rank)}</span> : <span className="text-slate-600">—</span>}
                      </td>
                      <td className="px-2">
                        <PriceTag book={r.price.book} odds={r.price.odds} />
                        {r.price.line !== r.prop.line && <span className="ml-1 text-[10px] text-warn num">@ {fmtNum(r.price.line)}</span>}
                      </td>
                      <td className={cn('px-2 text-right text-xs font-semibold num', (ranking === 'value' ? r.modelEv : r.ev) === null ? 'text-slate-600' : (ranking === 'value' ? r.modelEv! : r.ev!) >= 0 ? 'text-pos' : 'text-slate-400')}>
                        {(ranking === 'value' ? r.modelEv : r.ev) === null ? '—' : `${(ranking === 'value' ? r.modelEv! : r.ev!) >= 0 ? '+' : ''}${fmtPct(ranking === 'value' ? r.modelEv! : r.ev!, 1)}`}
                      </td>
                      <td className="px-2 text-center">
                        <EdgeRing score={r.edge?.score ?? null} size="sm" showLabel={false} />
                      </td>
                      <td className="px-2">
                        <MoveTag prop={r.prop} />
                      </td>
                      <td className="px-2">
                        <FreshBadge at={r.prop.updatedAt} compact />
                        <PropWarnings prop={r.prop} className="mt-1" />
                      </td>
                      <td className="py-2.5 pl-2 pr-5">
                        <div className="flex justify-end gap-1.5">
                          <SaveButton player={r.player} market={r.prop.market} side={r.side} line={r.price.line} odds={r.price.odds} book={r.price.book} />
                          <SlipButton player={r.player} market={r.prop.market} side={r.side} line={r.price.line} odds={r.price.odds} book={r.price.book} />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* ---------------------------------------------------------------- mobile / tablet cards */}
          <ul className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:hidden">
            {rows.slice(0, limit).map((r) => (
              <li key={`${r.prop.id}-${r.side}`}>
                <article className="bento flex flex-col gap-3 !p-3.5" onClick={() => openPlayer(r.player.id, r.prop.market, r.side)}>
                  <div className="flex items-start gap-3">
                    <PlayerAvatar player={r.player} size="sm" />
                    <div className="min-w-0 flex-1">
                      <button className="block max-w-full truncate text-left text-[15px] font-semibold" onClick={(e) => (e.stopPropagation(), openPlayer(r.player.id, r.prop.market, r.side))}>
                        {r.player.name}
                      </button>
                      <p className="truncate text-xs text-muted">
                        {LEAGUE_META[r.player.sport].emoji} {r.player.team} {oppShort(r.player)} · {gameTime(r.player)}
                      </p>
                    </div>
                    <EdgeRing score={r.edge?.score ?? null} size="sm" showLabel={false} />
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <SideTag side={r.side} line={r.prop.line} />
                      <span className="truncate text-sm text-muted">{MARKETS[r.prop.market].label}</span>
                    </div>
                    <MoveTag prop={r.prop} />
                  </div>
                  <div className="flex items-center gap-1">
                    <HitChip label="L5" s={r.l5} />
                    <HitChip label="L10" s={r.l10} />
                    <HitChip label="L20" s={r.l20} />
                    <span className="ml-auto text-right text-[11px] leading-tight text-muted num">
                      L10 avg <span className="block text-sm font-semibold text-text">{r.l10.total ? fmtNum(r.l10.avg) : '—'}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <PriceTag book={r.price.book} odds={r.price.odds} />
                      {(ranking === 'value' ? r.modelEv : r.ev) !== null && <span className={cn('text-xs font-semibold num', (ranking === 'value' ? r.modelEv! : r.ev!) >= 0 ? 'text-pos' : 'text-slate-400')}>EV {(ranking === 'value' ? r.modelEv! : r.ev!) >= 0 ? '+' : ''}{fmtPct(ranking === 'value' ? r.modelEv! : r.ev!, 1)}</span>}
                      <FreshBadge at={r.prop.updatedAt} compact />
                      <PropWarnings prop={r.prop} />
                    </div>
                    <div className="flex gap-1.5">
                      <SaveButton player={r.player} market={r.prop.market} side={r.side} line={r.price.line} odds={r.price.odds} book={r.price.book} />
                      <SlipButton player={r.player} market={r.prop.market} side={r.side} line={r.price.line} odds={r.price.odds} book={r.price.book} />
                    </div>
                  </div>
                </article>
              </li>
            ))}
          </ul>

          {rows.length > limit && (
            <div className="flex justify-center">
              <button className="pill pill-idle" onClick={() => setLimit((l) => l + 40)}>
                Show more ({rows.length - limit} left)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
