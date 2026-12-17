import { Activity, ArrowRight, CalendarDays, Flame, Rows3, Layers, Radar, Search, Sparkles, TrendingUp } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { BOOKS, LEAGUES, LEAGUE_META, MARKETS } from '../data/constants';
import type { BookKey, Player, Sport } from '../data/types';
import { useData } from '../context/DataContext';
import { excludedNote, splitReliable } from '../lib/quality';
import { useNav } from '../context/NavContext';
import { useSearch } from '../context/SearchContext';
import { americanToProb, fmtNum, propRow, type PropRow, edgeOf } from '../lib/analytics';
import { cn } from '../lib/cn';
import { absTime, relTime } from '../lib/freshness';
import { gameKey, gameTime, matchupLabel } from '../lib/format';
import { Bento } from '../components/ui/Bento';
import { DemoTag, FreshBadge } from '../components/ui/Freshness';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { Sparkline } from '../components/ui/Sparkline';
import { PropCard } from '../components/props/PropCard';
import { InfoTip } from '../components/ui/InfoTip';
import { C } from '../lib/theme';

function Kpi({ label, value, sub, icon, tone = 'text-text' }: { label: string; value: ReactNode; sub?: ReactNode; icon: ReactNode; tone?: string }) {
  return (
    <div className="bento flex items-center gap-3 !p-4">
      <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.05] text-slate-300 sm:grid">{icon}</span>
      <div className="min-w-0">
        <p className="eyebrow">{label}</p>
        <p className={cn('font-display text-xl font-bold leading-tight num', tone)}>{value}</p>
        {sub && <p className="line-clamp-2 text-[11px] text-muted">{sub}</p>}
      </div>
    </div>
  );
}

/** Top rows by Edge Score with at most `perLeague` per league, so one sport can't fill the page. */
const diversified = (rows: PropRow[], n: number, perLeague = 2): PropRow[] => {
  const out: PropRow[] = [];
  const count: Partial<Record<Sport, number>> = {};
  const seenPlayer = new Set<string>();
  for (const r of rows) {
    if (out.length >= n) break;
    if ((count[r.player.sport] ?? 0) >= perLeague || seenPlayer.has(r.player.id)) continue;
    count[r.player.sport] = (count[r.player.sport] ?? 0) + 1;
    seenPlayer.add(r.player.id);
    out.push(r);
  }
  return out;
};

export function Dashboard() {
  const { dataset, index, demo, fresh, dataset: { generatedAt } } = useData();
  const { go, openPlayer } = useNav();
  const { openSearch } = useSearch();

  // Featured edges come only from props whose prices are current and whose player/game match.
  const reliable = useMemo(() => splitReliable(dataset.props, fresh), [dataset.props, fresh]);
  const rows = useMemo(
    () =>
      reliable.ok
        .map((p) => propRow(index, p))
        .filter((r): r is PropRow => !!r)
        .sort((a, b) => edgeOf(b) - edgeOf(a)),
    [reliable, index],
  );
  const leftOut = excludedNote(reliable.excluded, reliable.left);

  const featured = useMemo(() => diversified(rows, 6), [rows]);

  const stats = useMemo(() => {
    const books = new Set<BookKey>();
    const games = new Map<string, { player: Player; props: number }>();
    const leagues = new Map<Sport, number>();
    dataset.props.forEach((p) => {
      p.books.forEach((b) => books.add(b.book));
      const pl = index.players.get(p.playerId);
      if (!pl) return;
      leagues.set(pl.sport, (leagues.get(pl.sport) ?? 0) + 1);
      const k = gameKey(pl);
      const g = games.get(k);
      if (g) g.props += 1;
      else games.set(k, { player: pl, props: 1 });
    });
    const upcoming = [...games.values()]
      .filter((g) => !Number.isNaN(Date.parse(g.player.nextGame.startsAt)))
      .sort((a, b) => Date.parse(a.player.nextGame.startsAt) - Date.parse(b.player.nextGame.startsAt));
    return { books: [...books], games: upcoming, leagues };
  }, [dataset.props, index]);

  const moves = useMemo(
    () =>
      dataset.props
        .filter((p) => p.movement.length > 1 && p.line !== p.openLine && index.players.has(p.playerId))
        .map((p) => ({ prop: p, player: index.players.get(p.playerId)!, pct: p.openLine ? (p.line - p.openLine) / Math.abs(p.openLine) : 0 }))
        .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
        .slice(0, 6),
    [dataset.props, index],
  );

  // Trending: players whose props moved most, plus active hit streaks at the current line.
  const trending = useMemo(() => {
    const by = new Map<string, { player: Player; move: number; streak: number; best: PropRow | null }>();
    rows.forEach((r) => {
      const e = by.get(r.player.id) ?? { player: r.player, move: 0, streak: 0, best: null };
      const mv = r.prop.openLine ? Math.abs(r.move / r.prop.openLine) : 0;
      e.move = Math.max(e.move, mv);
      if (r.l20.streak > e.streak) {
        e.streak = r.l20.streak;
        e.best = r;
      }
      if (!e.best) e.best = r;
      by.set(r.player.id, e);
    });
    return [...by.values()]
      .map((e) => ({ ...e, heat: e.move * 100 + e.streak * 2.5 }))
      .filter((e) => e.heat > 0)
      .sort((a, b) => b.heat - a.heat)
      .slice(0, 6);
  }, [rows]);

  const sharpQuoted = dataset.props.filter((p) => p.books.some((b) => BOOKS[b.book].sharp)).length;

  return (
    <div className="space-y-5">
      {/* ----------------------------------------------------------------- Intro + quick actions */}
      <section className="bento overflow-hidden !p-5 sm:!p-7">
        <div aria-hidden className="pointer-events-none absolute inset-0 rounded-bento bg-[radial-gradient(60%_80%_at_0%_0%,rgba(163,247,107,0.08),transparent_60%),radial-gradient(50%_70%_at_100%_100%,rgba(54,214,195,0.07),transparent_60%)]" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <p className="eyebrow">Today's board</p>
              <DemoTag />
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold tracking-tight sm:text-3xl">
              {rows.length} player props across {stats.leagues.size} {stats.leagues.size === 1 ? 'league' : 'leagues'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-muted">
              Ranked by Edge Score — recent hit rate, opponent matchup and price value combined. Open any prop to see the full history behind it.
              {generatedAt && (
                <>
                  {' '}
                  {demo ? 'Demo snapshot from' : 'Odds as of'} <span className="text-slate-300">{absTime(generatedAt)}</span>
                  {!demo && ` (${relTime(generatedAt)})`}.
                </>
              )}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            <button className="pill pill-volt" onClick={() => go({ view: 'board' })}>
              <Rows3 size={15} /> Prop Board
            </button>
            <button className="pill pill-idle" onClick={() => openSearch()}>
              <Search size={15} /> Search
            </button>
            <button className="pill pill-idle" onClick={() => go({ view: 'edge' })}>
              <Radar size={15} /> Edge Scanner
            </button>
            <button className="pill pill-idle" onClick={() => go({ view: 'slip' })}>
              <Layers size={15} /> Build a slip
            </button>
          </div>
        </div>
      </section>

      {/* ----------------------------------------------------------------- Market overview */}
      <section aria-label="Market overview" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Active props" value={rows.length} sub={`${dataset.players.length} players tracked`} icon={<Rows3 size={18} />} />
        <Kpi label="Sportsbooks" value={stats.books.length} sub={stats.books.map((b) => BOOKS[b].abbr).join(' · ')} icon={<Activity size={18} />} />
        <Kpi label="Upcoming games" value={stats.games.length} sub={stats.games[0] ? `Next: ${gameTime(stats.games[0].player)}` : 'None scheduled'} icon={<CalendarDays size={18} />} />
        <Kpi
          label="Sharp-priced props"
          value={sharpQuoted}
          sub={`${dataset.props.length ? Math.round((sharpQuoted / dataset.props.length) * 100) : 0}% have Pinnacle fair odds`}
          icon={<Radar size={18} />}
        />
      </section>

      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar" role="group" aria-label="Leagues">
        {LEAGUES.map((l) => {
          const n = stats.leagues.get(l.key) ?? 0;
          return (
            <button
              key={l.key}
              disabled={!n}
              onClick={() => go({ view: 'board', params: { sport: l.key } })}
              className="flex shrink-0 items-center gap-2 rounded-full border border-white/[0.08] bg-surface/70 py-1.5 pl-2 pr-3.5 text-sm transition-colors hover:border-white/20 hover:bg-white/[0.06] disabled:opacity-40"
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-white/[0.05]" aria-hidden>
                {l.emoji}
              </span>
              <span className="font-semibold">{l.label}</span>
              <span className="rounded-full bg-white/[0.06] px-1.5 text-[11px] text-muted num">{n}</span>
            </button>
          );
        })}
      </div>

      {/* ----------------------------------------------------------------- Featured edges */}
      <section aria-labelledby="featured-title">
        <div className="mb-3 flex items-end justify-between gap-3 px-1">
          <div>
            <h2 id="featured-title" className="flex items-center gap-2 font-display text-lg font-semibold">
              <Sparkles size={17} className="text-accent" /> Featured edges <InfoTip term="edgeScore" />
            </h2>
            <p className="text-xs text-muted">Highest Edge Scores, at most two per league. A high score is a reason to research, not a guaranteed result.</p>
            {leftOut && <p className="mt-1 text-xs text-warn">{leftOut}</p>}
          </div>
          <button className="pill pill-ghost pill-sm shrink-0" onClick={() => go({ view: 'board', params: { sort: 'edge' } })}>
            All props <ArrowRight size={13} />
          </button>
        </div>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {featured.map((r, i) => (
            <PropCard key={r.prop.id} r={r} rank={i + 1} />
          ))}
        </div>
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* --------------------------------------------------------------- Line movement */}
        <Bento
          className="xl:col-span-7"
          title="Recent line movement"
          subtitle="Biggest open → current changes in the consensus line"
          icon={<Activity size={15} />}
          info="lineMove"
          action={
            <button className="pill pill-ghost pill-sm" onClick={() => go({ view: 'edge' })}>
              Scanner <ArrowRight size={13} />
            </button>
          }
        >
          {moves.length ? (
            <ul className="space-y-2">
              {moves.map(({ prop, player, pct }) => {
                const up = prop.line > prop.openLine;
                const last = prop.movement[prop.movement.length - 1];
                const first = prop.movement[0];
                const juice = americanToProb(last.over) - americanToProb(first.over);
                return (
                  <li key={prop.id}>
                    <button
                      onClick={() => openPlayer(player.id, prop.market)}
                      className="flex w-full items-center gap-3 rounded-3xl border border-white/[0.05] bg-white/[0.02] p-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.05]"
                    >
                      <PlayerAvatar player={player} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">
                          {player.name} <span className="font-normal text-muted">· {MARKETS[prop.market].short}</span>
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted num">
                          <span>
                            {fmtNum(prop.openLine)} → <span className="font-semibold text-text">{fmtNum(prop.line)}</span>
                          </span>
                          <span>Over juice {juice >= 0 ? '+' : '−'}{Math.abs(juice * 100).toFixed(1)} pts</span>
                          <FreshBadge at={prop.updatedAt} compact />
                        </span>
                      </span>
                      <Sparkline values={prop.movement.map((x) => x.line)} width={80} height={32} color={up ? C.teal : C.neg} className="hidden shrink-0 sm:block" />
                      <span className={cn('shrink-0 rounded-full px-2 py-1 text-xs font-bold num', up ? 'bg-teal/15 text-teal' : 'bg-neg/15 text-neg')}>
                        {up ? '+' : '−'}
                        {Math.abs(pct * 100).toFixed(1)}%
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="py-8 text-center text-sm text-muted">No line has moved from its opener yet.</p>
          )}
        </Bento>

        {/* --------------------------------------------------------------- Trending */}
        <Bento className="xl:col-span-5" title="Trending players" subtitle="Biggest line moves and active hit streaks at the current line" icon={<TrendingUp size={15} />}>
          {trending.length ? (
            <ul className="space-y-2">
              {trending.map(({ player, move, streak, best }) => (
                <li key={player.id}>
                  <button
                    onClick={() => openPlayer(player.id, best?.prop.market, best?.side)}
                    className="flex w-full items-center gap-3 rounded-3xl p-2 text-left transition-colors hover:bg-white/[0.05]"
                  >
                    <PlayerAvatar player={player} size="sm" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{player.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {LEAGUE_META[player.sport].emoji} {matchupLabel(player)}
                      </span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1 text-[11px] num">
                      {streak >= 3 && best && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-warn/10 px-2 py-0.5 font-semibold text-warn">
                          <Flame size={11} /> {streak} straight · {MARKETS[best.prop.market].short}
                        </span>
                      )}
                      {move > 0 && <span className="text-muted">Line moved {(move * 100).toFixed(1)}%</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-8 text-center text-sm text-muted">Nothing is moving yet.</p>
          )}
        </Bento>
      </div>

      {/* ----------------------------------------------------------------- Upcoming games */}
      <Bento title="Upcoming games & events" subtitle="Games with at least one tracked prop, soonest first" icon={<CalendarDays size={15} />}>
        <div className="-mx-1 flex snap-x gap-2.5 overflow-x-auto px-1 pb-1 no-scrollbar">
          {stats.games.slice(0, 12).map(({ player, props }) => (
            <button
              key={gameKey(player)}
              onClick={() => go({ view: 'board', params: { game: gameKey(player) } })}
              className="flex min-w-[200px] snap-start flex-col gap-1 rounded-3xl border border-white/[0.06] bg-white/[0.025] p-3.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.05]"
            >
              <span className="eyebrow">
                {LEAGUE_META[player.sport].emoji} {player.sport}
                {player.nextGame.event ? ` · ${player.nextGame.event}` : ''}
              </span>
              <span className="font-display text-[15px] font-semibold">
                {player.sport === 'UFC' ? `${player.lastName} ${matchupLabel(player)}` : player.nextGame.home ? `${player.nextGame.opponent} @ ${player.team}` : `${player.team} @ ${player.nextGame.opponent}`}
              </span>
              <span className="text-xs text-muted">{gameTime(player)}</span>
              <span className="mt-1 text-[11px] text-slate-400 num">
                {props} prop{props === 1 ? '' : 's'}
              </span>
            </button>
          ))}
        </div>
      </Bento>
    </div>
  );
}
