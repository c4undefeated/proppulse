import { ArrowDownRight, ArrowUpRight, Flame, Plus, Sparkles, Trophy, Check } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BOOKS, MARKETS, SPORT_STATS, TEAM_COUNT, ordinal } from '../data/constants';
import type { Side, Sport, StatKey } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { legId, useSlip } from '../context/SlipContext';
import { fmtNum, fmtOdds, fmtPct, propRow, type HitSummary, type PropRow } from '../lib/analytics';
import { cn } from '../lib/cn';
import { Bento } from '../components/ui/Bento';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { EdgeRing } from '../components/ui/EdgeRing';
import { MiniBars } from '../components/ui/MiniBars';
import { BookDot } from '../components/ui/BookBadge';
import { rankTone } from '../components/lab/MatchupMatrix';

type SortKey = 'edge' | 'l10' | 'l20' | 'streak' | 'move';
type SideFilter = 'best' | Side;

const SORTS: { value: SortKey; label: string }[] = [
  { value: 'edge', label: 'Edge Score' },
  { value: 'l10', label: 'L10 Hit %' },
  { value: 'l20', label: 'L20 Hit %' },
  { value: 'streak', label: 'Streak' },
  { value: 'move', label: 'Line Move' },
];

const sorter: Record<SortKey, (a: PropRow, b: PropRow) => number> = {
  edge: (a, b) => b.edge.score - a.edge.score,
  l10: (a, b) => b.l10.rate - a.l10.rate || b.l20.rate - a.l20.rate,
  l20: (a, b) => b.l20.rate - a.l20.rate || b.l10.rate - a.l10.rate,
  streak: (a, b) => b.l20.streak - a.l20.streak || b.edge.score - a.edge.score,
  move: (a, b) => Math.abs(b.move / b.prop.openLine) - Math.abs(a.move / a.prop.openLine),
};

const HitChip = ({ label, s }: { label: string; s: HitSummary }) => (
  <span
    className={cn(
      'inline-flex flex-col items-center rounded-2xl px-2.5 py-1 leading-tight',
      s.rate >= 0.7 ? 'bg-volt/15 text-volt' : s.rate >= 0.5 ? 'bg-white/[0.06] text-white' : 'bg-coral/15 text-coral',
    )}
    title={`${s.hits}/${s.total}`}
  >
    <span className="text-[9px] font-semibold uppercase tracking-wider opacity-60">{label}</span>
    <span className="text-sm font-bold num">{Math.round(s.rate * 100)}%</span>
  </span>
);

export function Leaders() {
  const { dataset, index } = useData();
  const { openPlayer } = useNav();
  const { add, legs } = useSlip();
  const [sport, setSport] = useState<'ALL' | Sport>('ALL');
  const [market, setMarket] = useState<'ALL' | StatKey>('ALL');
  const [sort, setSort] = useState<SortKey>('edge');
  const [sideFilter, setSideFilter] = useState<SideFilter>('best');

  const rows = useMemo(() => {
    return dataset.props
      .map((p) => propRow(index, p, sideFilter === 'best' ? undefined : sideFilter))
      .filter((r): r is PropRow => !!r)
      .filter((r) => (sport === 'ALL' || r.player.sport === sport) && (market === 'ALL' || r.prop.market === market))
      .sort(sorter[sort]);
  }, [dataset.props, index, sport, market, sort, sideFilter]);

  const feed = useMemo(
    () =>
      dataset.props
        .map((p) => propRow(index, p))
        .filter((r): r is PropRow => !!r && (sport === 'ALL' || r.player.sport === sport))
        .sort(sorter.edge)
        .slice(0, 3),
    [dataset.props, index, sport],
  );

  const marketOptions: StatKey[] = sport === 'ALL' ? [...SPORT_STATS.NFL, ...SPORT_STATS.NBA] : SPORT_STATS[sport];

  const addRow = (r: PropRow) =>
    add(
      { id: legId(r.player.id, r.prop.market, r.side), playerId: r.player.id, market: r.prop.market, side: r.side, line: r.best.line, odds: r.best.odds, book: r.best.book },
      `${r.player.lastName} ${r.side === 'over' ? 'O' : 'U'} ${fmtNum(r.best.line)} ${MARKETS[r.prop.market].short} added`,
    );

  return (
    <div className="space-y-5">
      {/* --------------------------------------------------------------- Edge feed */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {feed.map((r, i) => (
          <button
            key={r.prop.id}
            onClick={() => openPlayer(r.player.id, r.prop.market)}
            className="bento group animate-float-in text-left transition-transform duration-300 hover:scale-[1.015] active:scale-[0.99]"
            style={{ animationDelay: `${i * 60}ms` }}
          >
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 rounded-3xl opacity-60"
              style={{ background: `radial-gradient(70% 80% at 0% 0%, ${r.player.teamColor}40, transparent 60%)` }}
            />
            <div className="relative flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <PlayerAvatar player={r.player} size="md" />
                <div>
                  <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-volt">
                    <Sparkles size={11} /> #{i + 1} Edge
                  </p>
                  <p className="font-display text-lg font-bold leading-tight">{r.player.name}</p>
                  <p className="text-xs text-white/50">
                    {r.player.team} · {r.player.nextGame.label} {r.player.nextGame.home ? 'vs' : '@'} {r.player.nextGame.opponent}
                  </p>
                </div>
              </div>
              <EdgeRing score={r.edge.score} size="sm" showLabel={false} />
            </div>
            <div className="relative mt-4 flex items-end justify-between gap-3">
              <div>
                <p className="font-display text-2xl font-bold">
                  <span className={r.side === 'over' ? 'text-volt' : 'text-cyan'}>{r.side === 'over' ? 'Over' : 'Under'}</span> {fmtNum(r.prop.line)}
                </p>
                <p className="text-sm text-white/55">{MARKETS[r.prop.market].label}</p>
              </div>
              <MiniBars values={r.recent} line={r.prop.line} side={r.side} height={40} />
            </div>
            <div className="relative mt-3 flex flex-wrap gap-1.5 text-xs">
              <span className="rounded-full bg-volt/15 px-2.5 py-1 font-semibold text-volt num">L10 {r.l10.hits}/{r.l10.total}</span>
              <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-white/70 num">L20 {fmtPct(r.l20.rate)}</span>
              {r.rank && <span className={cn('rounded-full border px-2.5 py-1 num', rankTone(r.rank, TEAM_COUNT[r.player.sport]))}>Matchup {ordinal(r.rank)}</span>}
              <span className="rounded-full bg-white/[0.06] px-2.5 py-1 text-white/70 num">
                {fmtOdds(r.best.odds)} {BOOKS[r.best.book].abbr}
              </span>
            </div>
          </button>
        ))}
      </div>

      {/* --------------------------------------------------------------- Cheat sheet */}
      <Bento
        title="Prop Leaders Cheat Sheet"
        subtitle={`${rows.length} props · hit rates at the current consensus line · tap a row to research`}
        icon={<Trophy size={15} />}
      >
        <div className="mb-4 flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <PillGroup
              ariaLabel="Sport"
              value={sport}
              onChange={(s) => {
                setSport(s);
                setMarket('ALL');
              }}
              options={[
                { value: 'ALL', label: 'All' },
                { value: 'NFL', label: '🏈 NFL' },
                { value: 'NBA', label: '🏀 NBA' },
              ]}
            />
            <span className="hidden h-6 w-px bg-white/10 sm:block" />
            <PillGroup
              ariaLabel="Side"
              tone="cyan"
              value={sideFilter}
              onChange={setSideFilter}
              options={[
                { value: 'best', label: 'Best side' },
                { value: 'over', label: 'Overs' },
                { value: 'under', label: 'Unders' },
              ]}
            />
          </div>
          <PillGroup
            ariaLabel="Market"
            size="sm"
            tone="violet"
            value={market}
            onChange={setMarket}
            options={[{ value: 'ALL' as const, label: 'All markets' }, ...marketOptions.map((k) => ({ value: k, label: MARKETS[k].short, hint: MARKETS[k].label }))]}
          />
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-xs text-white/40">Sort</span>
            <PillGroup ariaLabel="Sort" size="sm" value={sort} onChange={setSort} options={SORTS} />
          </div>
        </div>

        <div className="space-y-2">
          {rows.map((r) => {
            const id = legId(r.player.id, r.prop.market, r.side);
            const inSlip = legs.some((l) => l.id === id);
            const MoveIcon = r.move >= 0 ? ArrowUpRight : ArrowDownRight;
            return (
              <div
                key={`${r.prop.id}-${r.side}`}
                className="group grid cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2.5 rounded-3xl border border-white/[0.06] bg-white/[0.025] p-3 transition-all duration-300 hover:border-white/15 hover:bg-white/[0.05] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_230px_84px_150px_44px_36px]"
                onClick={() => openPlayer(r.player.id, r.prop.market)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => e.key === 'Enter' && openPlayer(r.player.id, r.prop.market)}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <PlayerAvatar player={r.player} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{r.player.name}</p>
                    <p className="truncate text-xs text-white/45">
                      {r.player.team} · {r.player.position} · {r.player.nextGame.home ? 'vs' : '@'} {r.player.nextGame.opponent}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-2 lg:justify-start">
                  <span className={cn('rounded-full px-3 py-1 text-sm font-bold num', r.side === 'over' ? 'bg-volt/15 text-volt' : 'bg-cyan/15 text-cyan')}>
                    {r.side === 'over' ? 'O' : 'U'} {fmtNum(r.prop.line)}
                  </span>
                  <span className="truncate text-xs text-white/55">{MARKETS[r.prop.market].short}</span>
                  {r.move !== 0 && (
                    <span className="hidden items-center text-[11px] text-white/40 num sm:inline-flex" title={`Opened ${r.prop.openLine}`}>
                      <MoveIcon size={12} className="text-cyan" />
                      {fmtNum(Math.abs(r.move))}
                    </span>
                  )}
                </div>

                <div className="col-span-2 flex flex-wrap items-center gap-1.5 lg:col-span-1">
                  <HitChip label="L5" s={r.l5} />
                  <HitChip label="L10" s={r.l10} />
                  <HitChip label="L20" s={r.l20} />
                  {r.l20.streak >= 3 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-400/15 px-2 py-1 text-xs font-semibold text-orange-300 num">
                      <Flame size={12} /> {r.l20.streak}
                    </span>
                  )}
                </div>

                <div className="hidden lg:block">
                  <MiniBars values={r.recent} line={r.prop.line} side={r.side} />
                </div>

                <div className="col-span-2 flex items-center gap-2 lg:contents">
                <div className="flex flex-1 items-center gap-2">
                  {r.rank && (
                    <span className={cn('rounded-full border px-2.5 py-1 text-xs font-semibold num', rankTone(r.rank, TEAM_COUNT[r.player.sport]))} title="Opponent rank vs. position">
                      {ordinal(r.rank)}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] py-0.5 pl-0.5 pr-2.5 text-xs font-semibold num">
                    <BookDot book={r.best.book} className="h-5 min-w-5 text-[8px]" />
                    {fmtOdds(r.best.odds)}
                  </span>
                </div>

                <EdgeRing score={r.edge.score} size="sm" showLabel={false} className="justify-self-end" />

                <button
                  className={cn('icon-btn justify-self-end', inSlip && 'border-violet bg-violet text-white')}
                  onClick={(e) => {
                    e.stopPropagation();
                    addRow(r);
                  }}
                  aria-label={inSlip ? 'In slip' : 'Add to slip'}
                >
                  {inSlip ? <Check size={15} /> : <Plus size={15} />}
                </button>
                </div>
              </div>
            );
          })}
          {!rows.length && <p className="py-10 text-center text-sm text-white/45">No props match these filters.</p>}
        </div>
      </Bento>
    </div>
  );
}
