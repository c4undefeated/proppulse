import { BarChart3, Plus, UserMinus, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { MARKETS, TEAM_COUNT, ordinal } from '../data/constants';
import type { Side, StatKey } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { legId, useSlip } from '../context/SlipContext';
import { applyTimeframe, bestPrice, edgeScore, fmtNum, fmtOdds, isHit, matchupRank, summarize, type Timeframe } from '../lib/analytics';
import { cn } from '../lib/cn';
import { Bento } from '../components/ui/Bento';
import { PillButton, PillGroup } from '../components/ui/Pill';
import { PlayerPicker } from '../components/lab/PlayerPicker';
import { PlayerHeader } from '../components/lab/PlayerHeader';
import { HitRateChart, type ChartDatum } from '../components/lab/HitRateChart';
import { ThresholdControl } from '../components/lab/ThresholdControl';
import { MatchupMatrix } from '../components/lab/MatchupMatrix';
import { EdgeBreakdownCard } from '../components/lab/EdgeBreakdown';
import { OddsStrip } from '../components/lab/OddsStrip';
import { CorrelatedStacks } from '../components/lab/CorrelatedStacks';

const DEFAULT_PLAYER = 'higgins';

const TIMEFRAMES: { value: Timeframe; label: string; hint: string }[] = [
  { value: 'L5', label: 'L5', hint: 'Last 5 games' },
  { value: 'L10', label: 'L10', hint: 'Last 10 games' },
  { value: 'L20', label: 'L20', hint: 'Last 20 games' },
  { value: 'H2H', label: 'H2H', hint: 'Head-to-head vs. next opponent' },
];

function StatTile({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: 'volt' | 'coral' | 'plain' }) {
  return (
    <div className="bento-inset px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-white/45">{label}</p>
      <p className={cn('mt-1 font-display text-2xl font-bold num sm:text-[28px]', tone === 'volt' ? 'text-volt drop-shadow-[0_0_12px_rgba(187,255,0,0.35)]' : tone === 'coral' ? 'text-coral' : 'text-white')}>
        {value}
        {sub && <span className="ml-1.5 text-sm font-semibold text-white/45">{sub}</span>}
      </p>
    </div>
  );
}

export function PlayerLab() {
  const { dataset, index } = useData();
  const { route, openPlayer } = useNav();
  const { add, legs } = useSlip();

  const player = index.players.get(route.playerId ?? '') ?? index.players.get(DEFAULT_PLAYER) ?? dataset.players[0];
  const market: StatKey = route.market && player.markets.includes(route.market) ? route.market : player.markets[0];
  const prop = index.props.get(`${player.id}:${market}`);
  const allLogs = useMemo(() => index.logsByPlayer.get(player.id) ?? [], [index, player.id]);
  const def = MARKETS[market];

  const [split, setSplit] = useState<string>('all');
  const [timeframe, setTimeframe] = useState<Timeframe>('L10');
  const [side, setSide] = useState<Side>('over');
  const [threshold, setThreshold] = useState<number>(prop?.line ?? 0);

  // Reset the research controls whenever the player or market changes.
  useEffect(() => {
    setThreshold(prop?.line ?? 0);
    setSide('over');
  }, [player.id, market, prop?.line]);
  useEffect(() => {
    setSplit('all');
  }, [player.id]);

  const splitLabels = useMemo(() => Object.fromEntries(player.splits.map((s) => [s.id, s.label])), [player]);
  const splitCounts = useMemo(
    () => Object.fromEntries(player.splits.map((s) => [s.id, allLogs.filter((l) => l.absences.includes(s.id)).length])),
    [player, allLogs],
  );

  const filtered = useMemo(() => {
    const base = split === 'all' ? allLogs : allLogs.filter((l) => l.absences.includes(split));
    return applyTimeframe(base, timeframe, player.nextGame.opponent);
  }, [allLogs, split, timeframe, player.nextGame.opponent]);

  const summary = summarize(filtered, market, threshold, side);
  const allValues = allLogs.map((l) => l.stats[market] ?? 0);
  const sliderMax = Math.ceil(Math.max(...allValues, (prop?.line ?? 1) * 1.6) / def.step) * def.step;
  const rawMax = Math.max(...allValues, threshold, 1) * 1.12;
  const yStep = 10 ** Math.floor(Math.log10(rawMax)) / 2;
  const yMax = Math.ceil(rawMax / yStep) * yStep;

  const chartData: ChartDatum[] = [...filtered].reverse().map((l) => {
    const v = l.stats[market] ?? 0;
    return {
      key: l.id,
      value: v,
      date: l.date,
      opponent: l.opponent,
      home: l.home,
      result: l.result,
      hit: isHit(v, threshold, side),
      margin: v - threshold,
      minutes: l.minutes,
      snaps: l.snaps,
      snapPct: l.snapPct,
      absences: l.absences,
    };
  });

  const rank = matchupRank(index, player, market);
  const best = prop ? bestPrice(prop, side) : null;
  const edge = edgeScore(summary.rate, rank, TEAM_COUNT[player.sport], side, best?.odds ?? -110);
  const rate = summary.total ? summary.rate : 0;
  const delta = summary.avg - threshold;
  const slipId = legId(player.id, market, side);
  const inSlip = legs.some((l) => l.id === slipId);

  return (
    <div className="space-y-5">
      <PlayerPicker players={dataset.players} selectedId={player.id} onSelect={(id) => openPlayer(id)} />
      <PlayerHeader player={player} edge={edge.score} />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* ------------------------------------------------------------- Hit-rate research bento */}
        <Bento
          className="xl:col-span-8"
          title={`${def.label} Hit Rate`}
          subtitle={`${summary.total} game${summary.total === 1 ? '' : 's'} · ${split === 'all' ? 'All games' : splitLabels[split]} · ${TIMEFRAMES.find((t) => t.value === timeframe)?.hint}`}
          icon={<BarChart3 size={15} />}
          action={
            prop &&
            best && (
              <PillButton
                active={inSlip}
                tone="violet"
                size="sm"
                onClick={() =>
                  add(
                    { id: slipId, playerId: player.id, market, side, line: best.line, odds: best.odds, book: best.book },
                    `${player.lastName} ${side === 'over' ? 'O' : 'U'} ${fmtNum(best.line)} ${def.short} added`,
                  )
                }
              >
                <Plus size={13} strokeWidth={2.6} />
                {side === 'over' ? 'O' : 'U'} {fmtNum(best.line)} <span className="opacity-70">{fmtOdds(best.odds)}</span>
              </PillButton>
            )
          }
        >
          <div className="space-y-4">
            <PillGroup
              ariaLabel="Market"
              value={market}
              onChange={(m) => openPlayer(player.id, m)}
              options={player.markets.map((k) => ({ value: k, label: MARKETS[k].short, hint: MARKETS[k].label }))}
            />

            <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div role="group" aria-label="Teammate injury splits" className="flex gap-2 overflow-x-auto no-scrollbar">
                <PillButton size="sm" tone="cyan" active={split === 'all'} onClick={() => setSplit('all')}>
                  <Users size={13} /> All Games
                </PillButton>
                {player.splits.map((s) => (
                  <PillButton key={s.id} size="sm" tone="cyan" active={split === s.id} onClick={() => setSplit(split === s.id ? 'all' : s.id)} disabled={!splitCounts[s.id]}>
                    <UserMinus size={13} /> {s.label}
                    <span className="rounded-full bg-black/25 px-1.5 text-[10px] num">{splitCounts[s.id]}</span>
                  </PillButton>
                ))}
              </div>
              <PillGroup ariaLabel="Timeframe" size="sm" tone="violet" value={timeframe} onChange={setTimeframe} options={TIMEFRAMES} className="shrink-0" />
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
              />
            ) : (
              <div className="grid h-[300px] place-items-center rounded-3xl border border-dashed border-white/10 text-sm text-white/45">
                No games match this filter{timeframe === 'H2H' ? ` vs. ${player.nextGame.opponent}` : ''}.
              </div>
            )}

            <ThresholdControl
              threshold={threshold}
              onThreshold={setThreshold}
              side={side}
              onSide={setSide}
              line={prop?.line ?? threshold}
              min={(prop?.line ?? 0) % def.step}
              max={sliderMax}
              step={def.step}
              marketShort={def.short}
            />

            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <StatTile
                label="Hit Rate"
                value={summary.total ? `${Math.round(rate * 100)}%` : '—'}
                sub={summary.total ? `(${summary.hits}/${summary.total})` : undefined}
                tone={rate >= 0.6 ? 'volt' : rate <= 0.4 && summary.total ? 'coral' : 'plain'}
              />
              <StatTile label="Average" value={summary.total ? fmtNum(summary.avg) : '—'} />
              <StatTile label="Median" value={summary.total ? fmtNum(summary.median) : '—'} />
              <StatTile
                label={`Avg vs ${side === 'over' ? '≥' : '<'} ${fmtNum(threshold)}`}
                value={summary.total ? `${delta >= 0 ? '+' : ''}${fmtNum(delta)}` : '—'}
                sub={summary.streak > 1 ? `🔥${summary.streak}` : undefined}
                tone={!summary.total ? 'plain' : (side === 'over' ? delta >= 0 : delta < 0) ? 'volt' : 'coral'}
              />
            </div>
          </div>
        </Bento>

        {/* ------------------------------------------------------------- Right rail */}
        <div className="space-y-5 xl:col-span-4">
          {best && (
            <EdgeBreakdownCard
              edge={edge}
              hitRate={summary.rate}
              rankLabel={rank ? `${player.nextGame.opponent} ${ordinal(rank)} vs ${player.position}` : 'n/a'}
              bestBook={best.book}
              bestOdds={best.odds}
            />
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
