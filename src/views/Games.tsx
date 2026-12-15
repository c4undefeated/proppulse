import { ArrowRightLeft, CalendarDays, ChevronDown, Radio } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BOOKS, LEAGUES, LEAGUE_META } from '../data/constants';
import type { Game, Player, Sport } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { fmtNum, fmtOdds } from '../lib/analytics';
import { cn } from '../lib/cn';
import { API_BASE, fetchJson } from '../lib/dataSource';
import { hasStarted, isLive, isOver, summarize, type SideLine } from '../lib/games';
import { Bento } from '../components/ui/Bento';
import { EmptyState } from '../components/ui/EmptyState';
import { FreshBadge } from '../components/ui/Freshness';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';

const REFRESH_MS = 60_000;
const last = (team: string) => team.split(' ').pop() ?? team;
const signedPt = (n: number | null) => (n === null ? '' : n > 0 ? `+${fmtNum(n)}` : n === 0 ? 'PK' : fmtNum(n));

function useGames() {
  const { demo } = useData();
  const [games, setGames] = useState<Game[] | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    if (demo || document.visibilityState !== 'visible') return;
    try {
      const r = await fetchJson<{ ok: boolean; games: Game[] }>(`${API_BASE}/get-games.php?sport=all`, 20_000);
      if (r.ok && Array.isArray(r.games)) {
        setGames(r.games);
        setError(false);
      }
    } catch {
      setError(true);
    }
  }, [demo]);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    const onVis = () => document.visibilityState === 'visible' && void load();
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [load]);
  return { games, error, demo };
}

export function Games() {
  const { games, error, demo } = useGames();
  const { route, setParams } = useNav();
  const sport = (route.params.sport as Sport | undefined) ?? 'ALL';

  const leagues = useMemo(() => LEAGUES.filter((l) => games?.some((g) => g.sport === l.key)), [games]);
  const days = useMemo(() => {
    const m = new Map<string, Game[]>();
    [...(games ?? [])]
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
      .filter((g) => sport === 'ALL' || g.sport === sport)
      .forEach((g) => {
        const d = new Date(g.startsAt);
        const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
        m.set(key, [...(m.get(key) ?? []), g]);
      });
    return [...m.values()];
  }, [games, sport]);
  const linesAt = useMemo(() => (games ?? []).reduce<string | null>((a, g) => (g.linesAt && (!a || g.linesAt > a) ? g.linesAt : a), null), [games]);

  if (demo) {
    return (
      <EmptyState icon={<CalendarDays size={22} />} title="Games need live data">
        Moneylines, spreads and totals come straight from PropLine. Demo mode has no simulated game lines, so this tab is empty until live data is on.
      </EmptyState>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PillGroup
          ariaLabel="League"
          size="sm"
          value={sport}
          onChange={(v) => setParams(v === 'ALL' ? {} : { sport: v })}
          options={[{ value: 'ALL' as const, label: 'All' }, ...leagues.map((l) => ({ value: l.key as Sport | 'ALL', label: `${l.emoji} ${l.key}` }))]}
        />
        {linesAt && <FreshBadge at={linesAt} />}
      </div>

      {games === null ? (
        <p className="px-1 text-sm text-muted">{error ? "Couldn't load games. Retrying every minute." : 'Loading games…'}</p>
      ) : !days.length ? (
        <EmptyState icon={<CalendarDays size={22} />} title="No games listed">
          PropLine has no {sport === 'ALL' ? '' : `${sport} `}games with lines in the next 8 days right now.
        </EmptyState>
      ) : (
        days.map((list) => (
          <Bento
            key={list[0].startsAt}
            title={new Date(list[0].startsAt).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })}
            icon={<CalendarDays size={15} />}
            subtitle={`${list.length} game${list.length === 1 ? '' : 's'} · best price across your books`}
          >
            <ul className="space-y-3">
              {list.map((g) => (
                <GameCard key={`${g.sport}:${g.eventId}`} g={g} />
              ))}
            </ul>
          </Bento>
        ))
      )}
      <p className="px-1 text-xs text-muted">
        Lines refresh with every sync (about every 15 minutes) and freeze at kickoff as the closing line. Spread and total show the line most books post, at the best price among them.
      </p>
    </div>
  );
}

function Cell({ s, kind }: { s: SideLine | undefined; kind: 'spread' | 'total-over' | 'total-under' | 'ml' }) {
  if (!s) return <div className="grid h-12 place-items-center rounded-2xl bg-white/[0.03] text-xs text-slate-600">—</div>;
  const moved = s.openPoint !== null && s.point !== null && s.openPoint !== s.point;
  const top = kind === 'ml' ? fmtOdds(s.price) : kind === 'spread' ? signedPt(s.point) : `${kind === 'total-over' ? 'O' : 'U'} ${fmtNum(s.point ?? 0)}`;
  return (
    <div className="flex h-12 flex-col items-center justify-center rounded-2xl bg-white/[0.04] leading-tight" title={`Best: ${BOOKS[s.book].name} · ${s.books} book${s.books === 1 ? '' : 's'}${moved ? ` · opened ${kind === 'spread' ? signedPt(s.openPoint) : fmtNum(s.openPoint ?? 0)}` : ''}`}>
      <span className="text-sm font-semibold num">{top}</span>
      <span className="text-[10px] text-muted num">
        {kind === 'ml' ? BOOKS[s.book].abbr : `${fmtOdds(s.price)} ${BOOKS[s.book].abbr}`}
      </span>
    </div>
  );
}

function Move({ label, from, to, spread }: { label: string; from: number | null; to: number | null; spread?: boolean }) {
  if (from === null || to === null || from === to) return null;
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] px-2 py-0.5 num" title="Moved since the line opened">
      <ArrowRightLeft size={11} className="text-teal" />
      {label} {spread ? signedPt(from) : fmtNum(from)} → {spread ? signedPt(to) : fmtNum(to)}
    </span>
  );
}

function GameCard({ g }: { g: Game }) {
  const [open, setOpen] = useState(false);
  const s = useMemo(() => summarize(g), [g]);
  const live = isLive(g);
  const over = isOver(g);
  const started = hasStarted(g);
  const scored = g.homeScore !== null && g.awayScore !== null && (live || over);
  const ufc = g.sport === 'UFC';
  const teams: { side: 'away' | 'home'; name: string; abbr: string; score: number | null }[] = [
    { side: 'away', name: g.away, abbr: g.awayAbbr, score: g.awayScore },
    { side: 'home', name: g.home, abbr: g.homeAbbr, score: g.homeScore },
  ];
  const time = new Date(g.startsAt).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const status = live ? 'Live' : g.status === 'final' ? 'Final' : over ? g.status[0].toUpperCase() + g.status.slice(1) : started ? 'Started' : time;
  const winner = g.status === 'final' && scored ? ((g.homeScore ?? 0) > (g.awayScore ?? 0) ? 'home' : (g.awayScore ?? 0) > (g.homeScore ?? 0) ? 'away' : null) : null;

  return (
    <li className="bento-inset p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          {LEAGUE_META[g.sport].emoji} {g.sport}
          <span className={cn('font-semibold', live ? 'text-teal' : g.status === 'final' ? 'text-slate-300' : 'text-muted')}>
            {live && <Radio size={11} className="mr-1 inline animate-pulse" />}
            {status}
          </span>
          {started && !over && !live && <span>· lines closed</span>}
        </span>
        <span className="grid grid-cols-3 gap-1.5 text-center font-semibold uppercase tracking-wide" style={{ width: ufc ? 72 : 198 }}>
          {ufc ? (
            <span className="col-span-3">Moneyline</span>
          ) : (
            <>
              <span>Spread</span>
              <span>Total</span>
              <span>Money</span>
            </>
          )}
        </span>
      </div>

      {teams.map((t, i) => (
        <div key={t.side} className={cn('flex items-center gap-2', i === 0 && 'mb-1.5')}>
          <div className="min-w-0 flex-1">
            <p className={cn('truncate text-sm font-semibold', winner && winner !== t.side && 'text-muted')}>
              {ufc ? t.name : last(t.name)}
              {scored && <span className="ml-2 font-display text-base num">{t.score}</span>}
            </p>
            {!ufc && <p className="truncate text-[11px] text-muted">{t.name.replace(` ${last(t.name)}`, '') || t.abbr}</p>}
          </div>
          <div className={cn('grid shrink-0 gap-1.5', ufc ? 'w-[72px] grid-cols-1' : 'w-[198px] grid-cols-3')}>
            {!ufc && <Cell s={s.spread[t.side]} kind="spread" />}
            {!ufc && <Cell s={t.side === 'away' ? s.total.over : s.total.under} kind={t.side === 'away' ? 'total-over' : 'total-under'} />}
            <Cell s={s.ml[t.side]} kind="ml" />
          </div>
        </div>
      ))}
      {s.ml.draw && (
        <div className="mt-1.5 flex items-center gap-2">
          <p className="min-w-0 flex-1 text-sm font-semibold text-muted">Draw</p>
          <div className="grid w-[198px] shrink-0 grid-cols-3 gap-1.5">
            <span />
            <span />
            <Cell s={s.ml.draw} kind="ml" />
          </div>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
        <Move label={`${g.homeAbbr || last(g.home)} spread`} from={s.spread.home?.openPoint ?? null} to={s.spread.home?.point ?? null} spread />
        <Move label="Total" from={s.total.over?.openPoint ?? null} to={s.total.over?.point ?? null} />
        <button className="ml-auto inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold text-accent hover:bg-white/[0.05]" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          Player props <ChevronDown size={13} className={cn('transition-transform', open && 'rotate-180')} />
        </button>
      </div>
      {open && <GamePlayers g={g} />}
    </li>
  );
}

function GamePlayers({ g }: { g: Game }) {
  const { dataset } = useData();
  const { openPlayer } = useNav();
  const rows = useMemo(() => {
    const count = new Map<string, number>();
    dataset.props.forEach((p) => count.set(p.playerId, (count.get(p.playerId) ?? 0) + 1));
    const start = Date.parse(g.startsAt);
    const inGame = (p: Player) =>
      p.sport === g.sport &&
      (p.nextGame.eventId === g.eventId ||
        (!p.nextGame.eventId && [g.homeAbbr, g.awayAbbr].includes(p.team) && Math.abs(Date.parse(p.nextGame.startsAt) - start) < 3 * 3600_000));
    return dataset.players
      .filter(inGame)
      .map((p) => ({ p, n: count.get(p.id) ?? 0 }))
      .filter((r) => r.n > 0)
      .sort((a, b) => b.n - a.n || a.p.lastName.localeCompare(b.p.lastName));
  }, [dataset, g]);

  if (!rows.length) return <p className="mt-3 text-xs text-muted">No player props listed for this game right now.</p>;
  return (
    <ul className="mt-3 grid grid-cols-1 gap-1.5 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
      {rows.map(({ p, n }) => (
        <li key={p.id}>
          <button className="flex w-full items-center gap-2.5 rounded-2xl px-2 py-1.5 text-left hover:bg-white/[0.05]" onClick={() => openPlayer(p.id)}>
            <PlayerAvatar player={p} size="sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{p.name}</span>
              <span className="block truncate text-[11px] text-muted">
                {p.team} · {p.position || '—'} · {n} prop{n === 1 ? '' : 's'}
                {p.status !== 'Active' && <span className={p.status === 'Out' ? 'text-neg' : 'text-warn'}> · {p.injury?.label ?? p.status}</span>}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
