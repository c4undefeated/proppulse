import { BarChart3, ChevronLeft, Minus, TrendingDown, TrendingUp, UserMinus, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { MARKETS, TEAM_COUNT, ordinal } from '../data/constants';
import type { GameLog, Side, StatKey } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { applyTimeframe, bestPriceOrNull, edgeScore, fmtNum, isHit, isPush, matchupRank, statValues, summarize, trendOf, type HitSummary, type Timeframe } from '../lib/analytics';
import { cn } from '../lib/cn';
import { Bento } from '../components/ui/Bento';
import { InfoTip } from '../components/ui/InfoTip';
import { PillButton, PillGroup } from '../components/ui/Pill';
import { PlayerPicker } from '../components/lab/PlayerPicker';
import { PlayerHeader } from '../components/lab/PlayerHeader';
import { RoleShiftCard } from '../components/lab/RoleShiftCard';
import { HitRateChart, type ChartDatum } from '../components/lab/HitRateChart';
import { ThresholdControl } from '../components/lab/ThresholdControl';
import { MatchupMatrix } from '../components/lab/MatchupMatrix';
import { EdgeBreakdownCard } from '../components/lab/EdgeBreakdown';
import { OddsStrip } from '../components/lab/OddsStrip';
import { CorrelatedStacks } from '../components/lab/CorrelatedStacks';
import { CustomLegButton } from '../components/lab/CustomLegButton';
import { NAV_ITEMS } from '../components/Navigation';

/** − / + and the slider move the threshold by half a unit in every market. */
const THRESHOLD_STEP = 0.5;
import { SaveButton, SlipButton } from '../components/props/PropBits';

const DEFAULT_PLAYER = 'higgins';

const TIMEFRAMES: { value: Timeframe; label: string; hint: string }[] = [
  { value: 'L5', label: 'L5', hint: 'Last 5 games' },
  { value: 'L10', label: 'L10', hint: 'Last 10 games' },
  { value: 'L20', label: 'L20', hint: 'Last 20 games' },
  { value: 'H2H', label: 'H2H', hint: 'Head-to-head vs. next opponent' },
];

/** One column of the performance strip: hit rate + average for a sample. */
function SampleTile({ label, s, active, onClick }: { label: string; s: HitSummary; active?: boolean; onClick?: () => void }) {
  const empty = s.total === 0;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      {...(onClick ? { onClick, type: 'button' as const, 'aria-pressed': active } : {})}
      className={cn(
        'flex min-w-0 flex-col rounded-2xl border px-3 py-2.5 text-left transition-colors',
        active ? 'border-accent/40 bg-accent/[0.08]' : 'border-white/[0.06] bg-white/[0.025]',
        onClick && !active && 'hover:border-white/15 hover:bg-white/[0.05]',
      )}
    >
      <span className="eyebrow">{label}</span>
      <span className={cn('mt-0.5 font-display text-xl font-bold num', empty ? 'text-slate-500' : s.rate >= 0.6 ? 'text-accent' : s.rate < 0.45 ? 'text-neg' : 'text-text')}>
        {empty ? '—' : `${Math.round(s.rate * 100)}%`}
      </span>
      <span className="text-[11px] text-muted num">{empty ? (s.pushes ? `${s.pushes} push` : 'No games') : `${s.hits}/${s.total}${s.pushes ? ` · ${s.pushes} push` : ''} · avg ${fmtNum(s.avg)}`}</span>
    </Tag>
  );
}

function StatTile({ label, value, sub, tone, info }: { label: string; value: string; sub?: string; tone?: 'pos' | 'neg' | 'plain'; info?: 'hitRate' | 'average' | 'trend' }) {
  return (
    <div className="bento-inset px-4 py-3">
      <p className="eyebrow flex items-center gap-1">
        {label} {info && <InfoTip term={info} />}
      </p>
      <p className={cn('mt-1 font-display text-2xl font-bold num', tone === 'pos' ? 'text-accent' : tone === 'neg' ? 'text-neg' : 'text-text')}>
        {value}
        {sub && <span className="ml-1.5 text-sm font-semibold text-muted">{sub}</span>}
      </p>
    </div>
  );
}

export function PlayerLab() {
  const { dataset, index } = useData();
  const { route, openPlayer, origin, backToOrigin } = useNav();

  const player = index.players.get(route.playerId ?? '') ?? index.players.get(DEFAULT_PLAYER) ?? dataset.players[0];
  // Explicit market from the route, else the first market with a posted line, else the first market.
  const market: StatKey =
    route.market && player.markets.includes(route.market)
      ? route.market
      : (player.markets.find((m) => index.props.has(`${player.id}:${m}`)) ?? player.markets[0]);
  const prop = index.props.get(`${player.id}:${market}`);
  const allLogs = useMemo(() => index.logsByPlayer.get(player.id) ?? [], [index, player.id]);
  const def = MARKETS[market];

  const [split, setSplit] = useState<string>('all');
  const [timeframe, setTimeframe] = useState<Timeframe>('L10');
  const [side, setSide] = useState<Side>(route.side ?? 'over');
  const [threshold, setThreshold] = useState<number>(prop?.line ?? 0);

  // Reset the research controls whenever the player or market changes.
  useEffect(() => {
    setThreshold(prop?.line ?? (statValues(allLogs.slice(0, 10), market).sort((a, b) => a - b)[4] ?? 0));
    // The side the prop was opened on (Board, Edge, a slip leg, …), else Over.
    setSide(route.side ?? 'over');
  }, [player.id, market, prop?.line, route.side]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    setSplit('all');
  }, [player.id]);

  const splitLabels = useMemo(() => Object.fromEntries(player.splits.map((s) => [s.id, s.label])), [player]);
  const splitCounts = useMemo(
    () => Object.fromEntries(player.splits.map((s) => [s.id, allLogs.filter((l) => l.absences.includes(s.id)).length])),
    [player, allLogs],
  );

  const base = useMemo(() => (split === 'all' ? allLogs : allLogs.filter((l) => l.absences.includes(split))), [allLogs, split]);
  const filtered = useMemo(() => applyTimeframe(base, timeframe, player.nextGame.opponent), [base, timeframe, player.nextGame.opponent]);
  // Only games where this stat was recorded are charted / counted.
  const charted = useMemo(() => filtered.filter((l): l is GameLog => typeof l.stats[market] === 'number'), [filtered, market]);

  // At the posted sportsbook line an exact whole-number landing is a push (as books settle it);
  // any other threshold is the Lab's own "≥ / <" research rule, which never pushes.
  const inclusive = !prop || threshold !== prop.line;
  const summary = summarize(filtered, market, threshold, side, inclusive);
  const season = allLogs[0]?.season;
  const strip = {
    season: summarize(base.filter((l) => l.season === season), market, threshold, side, inclusive),
    l20: summarize(applyTimeframe(base, 'L20'), market, threshold, side, inclusive),
    l10: summarize(applyTimeframe(base, 'L10'), market, threshold, side, inclusive),
    l5: summarize(applyTimeframe(base, 'L5'), market, threshold, side, inclusive),
    h2h: summarize(applyTimeframe(base, 'H2H', player.nextGame.opponent), market, threshold, side, inclusive),
  };
  const trend = trendOf(base, market);

  const allValues = statValues(allLogs, market);
  // Top of the slider: a round number above every game, the line and whatever was typed.
  const sliderMax = Math.ceil(Math.max(...allValues, (prop?.line ?? 1) * 1.6, threshold, def.step) / def.step) * def.step;
  const rawMax = Math.max(...allValues, threshold, 1) * 1.12;
  const yStep = 10 ** Math.floor(Math.log10(rawMax)) / 2;
  const yMax = Math.ceil(rawMax / yStep) * yStep;

  const chartData: ChartDatum[] = [...charted].reverse().map((l) => {
    const v = l.stats[market] as number;
    return {
      key: l.id,
      value: v,
      date: l.date,
      opponent: l.opponent,
      home: l.home,
      result: l.result,
      hit: isHit(v, threshold, side, inclusive),
      push: isPush(v, threshold, inclusive),
      margin: v - threshold,
      minutes: l.minutes,
      snaps: l.snaps,
      snapPct: l.snapPct,
      absences: l.absences,
    };
  });

  const rank = matchupRank(index, player, market);
  const best = bestPriceOrNull(prop, side);
  // No posted price → no Edge Score (never invent a price to score against).
  const edge = best && summary.total ? edgeScore(summary.rate, rank, TEAM_COUNT[player.sport], side, best.odds) : null;
  const delta = summary.avg - threshold;
  const TrendIcon = trend.direction === 'up' ? TrendingUp : trend.direction === 'down' ? TrendingDown : Minus;

  return (
    <div className="space-y-5">
      {origin && (
        <button type="button" className="pill pill-idle -mb-1" onClick={backToOrigin} data-lab-back>
          <ChevronLeft size={16} /> Back to {NAV_ITEMS.find((n) => n.view === origin.view)?.label ?? 'previous page'}
        </button>
      )}
      <PlayerPicker players={dataset.players} selectedId={player.id} onSelect={(id) => openPlayer(id)} />
      <PlayerHeader player={player} edge={edge?.score ?? null} prop={prop ?? null} />
      <RoleShiftCard player={player} logs={allLogs} roster={dataset.players} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* ------------------------------------------------------------- Hit-rate research bento */}
        <Bento
          className="xl:col-span-8"
          title={`${def.label}`}
          subtitle={`${summary.games} game${summary.games === 1 ? '' : 's'} · ${split === 'all' ? 'All games' : splitLabels[split]} · ${TIMEFRAMES.find((t) => t.value === timeframe)?.hint}${prop ? '' : ' · no posted line — using a research threshold'}`}
          icon={<BarChart3 size={15} />}
          info="hitRate"
          action={
            best && (
              <div className="flex items-center gap-1.5">
                <SaveButton player={player} market={market} side={side} line={best.line} odds={best.odds} book={best.book} />
                <SlipButton player={player} market={market} side={side} line={best.line} odds={best.odds} book={best.book} size="pill" />
              </div>
            )
          }
        >
          <div className="space-y-4">
            <PillGroup
              ariaLabel="Market"
              className="fade-x py-0.5"
              value={market}
              onChange={(m) => openPlayer(player.id, m)}
              options={player.markets.map((k) => ({ value: k, label: MARKETS[k].short, hint: MARKETS[k].label }))}
            />

            {/* Performance strip: every sample at the current threshold, tap to chart it */}
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              <SampleTile label="L5" s={strip.l5} active={timeframe === 'L5'} onClick={() => setTimeframe('L5')} />
              <SampleTile label="L10" s={strip.l10} active={timeframe === 'L10'} onClick={() => setTimeframe('L10')} />
              <SampleTile label="L20" s={strip.l20} active={timeframe === 'L20'} onClick={() => setTimeframe('L20')} />
              <SampleTile label={`H2H ${player.nextGame.opponent}`} s={strip.h2h} active={timeframe === 'H2H'} onClick={() => setTimeframe('H2H')} />
              <SampleTile label={season ? `${season} season` : 'Season'} s={strip.season} />
            </div>

            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div role="group" aria-label="Teammate and situational splits" className="fade-x flex gap-2 overflow-x-auto py-0.5 no-scrollbar">
                <PillButton size="sm" tone="cyan" active={split === 'all'} onClick={() => setSplit('all')}>
                  <Users size={13} /> All games
                </PillButton>
                {player.splits.map((s) => (
                  <PillButton key={s.id} size="sm" tone="cyan" active={split === s.id} onClick={() => setSplit(split === s.id ? 'all' : s.id)} disabled={!splitCounts[s.id]} title={splitCounts[s.id] ? undefined : 'No games in this split'}>
                    <UserMinus size={13} /> {s.label}
                    <span className="rounded-full bg-black/25 px-1.5 text-[10px] num">{splitCounts[s.id]}</span>
                  </PillButton>
                ))}
              </div>
              <PillGroup ariaLabel="Timeframe" size="sm" value={timeframe} onChange={setTimeframe} options={TIMEFRAMES} className="shrink-0" />
            </div>

            {chartData.length ? (
              <HitRateChart
                data={chartData}
                threshold={threshold}
                side={side}
                sport={player.sport}
                position={player.position}
                marketShort={def.short}
                yMax={yMax}
                splitLabels={splitLabels}
                inclusive={inclusive}
              />
            ) : (
              <div className="grid h-[260px] place-items-center rounded-3xl border border-dashed border-white/10 px-6 text-center text-sm text-muted">
                {timeframe === 'H2H' ? `No recorded games vs. ${player.nextGame.opponent} in this sample.` : `No recorded ${def.label.toLowerCase()} in this sample.`}
              </div>
            )}

            <ThresholdControl
              threshold={threshold}
              onThreshold={setThreshold}
              side={side}
              onSide={setSide}
              line={prop?.line ?? threshold}
              hasLine={!!prop}
              min={0}
              max={sliderMax}
              step={THRESHOLD_STEP}
              marketShort={def.short}
              inclusive={inclusive}
            />

            <CustomLegButton player={player} market={market} threshold={threshold} side={side} prop={prop} logs={allLogs} />

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatTile
                label="Hit rate"
                info="hitRate"
                value={summary.total ? `${Math.round(summary.rate * 100)}%` : '—'}
                sub={summary.total ? `${summary.hits}/${summary.total}${summary.pushes ? ` · ${summary.pushes} push` : ''}` : summary.pushes ? `${summary.pushes} push` : undefined}
                tone={!summary.total ? 'plain' : summary.rate >= 0.6 ? 'pos' : summary.rate <= 0.4 ? 'neg' : 'plain'}
              />
              <StatTile label="Average" info="average" value={summary.games ? fmtNum(summary.avg) : '—'} sub={summary.games ? `${delta >= 0 ? '+' : '−'}${fmtNum(Math.abs(delta))} vs line` : undefined} tone={!summary.games ? 'plain' : (side === 'over' ? delta >= 0 : delta < 0) ? 'pos' : 'neg'} />
              <StatTile label="Median" info="average" value={summary.games ? fmtNum(summary.median) : '—'} sub={summary.streak > 1 ? `${summary.streak} straight` : undefined} />
              <div className="bento-inset px-4 py-3">
                <p className="eyebrow flex items-center gap-1">
                  Trend <InfoTip term="trend" />
                </p>
                <p className={cn('mt-1 flex items-center gap-1.5 font-display text-2xl font-bold num', trend.direction === 'up' ? 'text-accent' : trend.direction === 'down' ? 'text-neg' : 'text-text')}>
                  {trend.direction === 'unknown' ? (
                    '—'
                  ) : (
                    <>
                      <TrendIcon size={20} aria-hidden />
                      {trend.direction === 'flat' ? 'Steady' : `${trend.delta! > 0 ? '+' : '−'}${fmtNum(Math.abs(trend.delta!))}`}
                    </>
                  )}
                </p>
                <p className="text-[11px] text-muted num">{trend.l5Avg !== null && trend.l20Avg !== null ? `L5 ${fmtNum(trend.l5Avg)} vs L20 ${fmtNum(trend.l20Avg)}` : 'Not enough games'}</p>
              </div>
            </div>
          </div>
        </Bento>

        {/* ------------------------------------------------------------- Right rail */}
        <div className="space-y-5 xl:col-span-4">
          {edge && best ? (
            <EdgeBreakdownCard
              edge={edge}
              hitRate={summary.rate}
              sampleLabel={`${summary.hits}/${summary.total} ${timeframe}`}
              rankLabel={rank ? `${player.nextGame.opponent} ${ordinal(rank)} vs ${player.position}` : 'No rank data — neutral'}
              bestBook={best.book}
              bestOdds={best.odds}
            />
          ) : (
            <Bento title="Edge Score" icon={<BarChart3 size={15} />} info="edgeScore">
              <p className="text-sm text-muted">
                {!prop
                  ? 'No sportsbook is posting this market for the next game, so there is no price to score.'
                  : !allLogs.some((l) => typeof l.stats[market] === 'number')
                    ? `No ${def.label.toLowerCase()} game logs are stored for ${player.name} yet, so there is no hit rate to score yet. Sportsbook prices are listed below.`
                    : 'No games in this sample — pick a wider timeframe or split.'}
              </p>
            </Bento>
          )}
          <MatchupMatrix player={player} index={index} market={market} />
        </div>

        {prop && (
          <div className="xl:col-span-12">
            <OddsStrip player={player} prop={prop} side={side} marketLabel={def.label} />
          </div>
        )}

        <div className="xl:col-span-12">
          <CorrelatedStacks player={player} dataset={dataset} index={index} />
        </div>
      </div>
    </div>
  );
}
