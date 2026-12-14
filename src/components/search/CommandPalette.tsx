import { ArrowDown, ArrowUp, BarChart3, CornerDownLeft, History, Search, Shield, Sparkles, Trophy, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { LEAGUES, LEAGUE_META, MARKETS } from '../../data/constants';
import type { Player, Sport, StatKey } from '../../data/types';
import { useData } from '../../context/DataContext';
import { useNav } from '../../context/NavContext';
import { useSearch } from '../../context/SearchContext';
import { fmtNum, fmtOdds, propRow, type PropRow } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { searchLeagues, searchMarkets, searchPlayers, searchTeams, type TeamHit } from '../../lib/search';
import { BookDot } from '../ui/BookBadge';
import { EdgeRing } from '../ui/EdgeRing';
import { PlayerAvatar } from '../ui/PlayerAvatar';

type LeagueFilter = 'ALL' | Sport;

const RECENT_KEY = 'proppulse.recent-search.v1';
const MAX_RECENT = 4;

const loadRecent = (): string[] => {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string').slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
};

const nextOpponent = (p: Player): string => {
  const g = p.nextGame;
  const date = new Date(g.startsAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'America/New_York' });
  if (p.sport === 'UFC') return `vs ${g.opponentName ?? g.opponent} · ${g.event ?? date}`;
  return `${g.home ? 'vs' : '@'} ${g.opponent} · ${g.event ?? date}`;
};

/** Compact league pill with a colour dot. */
export function LeaguePill({ sport, className }: { sport: Sport; className?: string }) {
  const l = LEAGUE_META[sport];
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-px text-[10px] font-bold tracking-wide text-slate-300', className)}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: l.color }} aria-hidden />
      {l.label}
    </span>
  );
}

type Item =
  | { kind: 'player'; id: string; player: Player }
  | { kind: 'team'; id: string; team: TeamHit }
  | { kind: 'league'; id: string; sport: Sport; count: number }
  | { kind: 'market'; id: string; market: StatKey; count: number };

function ItemBody({ item, row, current }: { item: Item; row: PropRow | null; current: boolean }) {
  if (item.kind === 'player') {
    const p = item.player;
    const mk = MARKETS[p.markets[0]];
    return (
      <>
        <PlayerAvatar player={p} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-display text-[15px] font-semibold text-text">{p.name}</span>
            <LeaguePill sport={p.sport} />
            {current && <span className="hidden shrink-0 text-[10px] font-semibold uppercase tracking-wider text-slate-500 sm:inline">Viewing</span>}
          </div>
          <div className="mt-0.5 truncate text-xs text-muted">
            <span className="text-slate-300">
              {p.team} · {p.position}
            </span>{' '}
            · {nextOpponent(p)}
          </div>
        </div>
        {row && (
          <div className="flex shrink-0 items-center gap-2">
            <div className="text-right leading-tight">
              <div className="whitespace-nowrap text-[13px] font-semibold text-text num">
                <span className={row.side === 'over' ? 'text-accent' : 'text-teal'}>{row.side === 'over' ? 'O' : 'U'}</span> {fmtNum(row.prop.line)} <span className="text-muted">{mk.short}</span>
              </div>
              <div className="mt-0.5 hidden items-center justify-end gap-1 text-[11px] text-muted num sm:flex">
                <BookDot book={row.best.book} />
                {fmtOdds(row.best.odds)} · L10 {row.l10.hits}/{row.l10.total}
              </div>
            </div>
            <EdgeRing score={row.edge.score} size="sm" showLabel={false} />
          </div>
        )}
      </>
    );
  }
  const icon =
    item.kind === 'team' ? (
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full font-display text-[11px] font-bold text-text" style={{ background: item.team.color }}>
        {item.team.code}
      </span>
    ) : item.kind === 'league' ? (
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-lg">{LEAGUE_META[item.sport].emoji}</span>
    ) : (
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.06] text-accent">
        <BarChart3 size={16} />
      </span>
    );
  const title = item.kind === 'team' ? item.team.name : item.kind === 'league' ? `${LEAGUE_META[item.sport].label} · ${LEAGUE_META[item.sport].full}` : MARKETS[item.market].label;
  const sub =
    item.kind === 'team'
      ? `${item.team.sport} team · ${item.team.players} tracked player${item.team.players === 1 ? '' : 's'}`
      : item.kind === 'league'
        ? `${item.count} props · open the Prop Board`
        : `${MARKETS[item.market].sport} market · ${item.count} props`;
  return (
    <>
      {icon}
      <div className="min-w-0 flex-1">
        <div className="truncate font-display text-[15px] font-semibold text-text">{title}</div>
        <div className="truncate text-xs text-muted">{sub}</div>
      </div>
      <span className="shrink-0 text-[11px] text-slate-500">{item.kind === 'team' ? 'Roster' : 'Prop Board'}</span>
    </>
  );
}

interface ResultSection {
  title: string;
  icon: 'recent' | 'top' | 'team' | 'league' | 'market' | null;
  items: Item[];
}

export function CommandPalette() {
  const { open, seed, closeSearch, shortcut } = useSearch();
  const { dataset, index } = useData();
  const { openPlayer, route, go } = useNav();
  const [query, setQuery] = useState('');
  const [league, setLeague] = useState<LeagueFilter>('ALL');
  const [active, setActive] = useState(0);
  const [recent, setRecent] = useState<string[]>(loadRecent);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const restoreFocus = useRef<HTMLElement | null>(null);
  const uid = useId();
  const optionId = (i: number) => `${uid}-opt-${i}`;

  // Primary prop (each player's first market) with its best side, price and Edge Score.
  const primary = useMemo(() => {
    const m = new Map<string, PropRow | null>();
    dataset.players.forEach((p) => {
      const prop = index.props.get(`${p.id}:${p.markets[0]}`);
      m.set(p.id, prop ? propRow(index, prop) : null);
    });
    return m;
  }, [dataset.players, index]);

  // Reset on open; remember what had focus so we can hand it back on close.
  useEffect(() => {
    if (!open) return;
    restoreFocus.current = document.activeElement as HTMLElement | null;
    setQuery(seed);
    setActive(0);
    setRecent(loadRecent());
    const t = window.setTimeout(() => inputRef.current?.focus(), 0);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.clearTimeout(t);
      document.body.style.overflow = prevOverflow;
      restoreFocus.current?.focus?.();
    };
  }, [open, seed]);

  const q = query.trim();

  const matches = useMemo(() => (q ? searchPlayers(dataset.players, q, 'ALL', 200) : []), [dataset.players, q]);

  const counts = useMemo(() => {
    const c: Record<LeagueFilter, number> = { ALL: 0, NFL: 0, NBA: 0, MLB: 0, NHL: 0, EPL: 0, UFC: 0 };
    const pool = q ? matches.map((m) => m.player) : dataset.players;
    pool.forEach((p) => {
      c.ALL += 1;
      c[p.sport] += 1;
    });
    return c;
  }, [q, matches, dataset.players]);

  const propCount = useMemo(() => {
    const byMarket = new Map<StatKey, number>();
    const bySport = new Map<Sport, number>();
    dataset.props.forEach((p) => {
      byMarket.set(p.market, (byMarket.get(p.market) ?? 0) + 1);
      const sp = index.players.get(p.playerId)?.sport;
      if (sp) bySport.set(sp, (bySport.get(sp) ?? 0) + 1);
    });
    return { byMarket, bySport };
  }, [dataset.props, index]);

  const sections: ResultSection[] = useMemo(() => {
    const inLeague = (sp: Sport) => league === 'ALL' || sp === league;
    const asPlayers = (ps: Player[]): Item[] => ps.map((p) => ({ kind: 'player', id: `p:${p.id}`, player: p }));
    if (q) {
      const players = matches.map((m) => m.player).filter((p) => inLeague(p.sport));
      const teams = searchTeams(dataset.players, q).filter((t) => inLeague(t.sport));
      const leagues = searchLeagues(q).filter((l) => inLeague(l.sport) && propCount.bySport.has(l.sport));
      const markets = searchMarkets(q, new Set(propCount.byMarket.keys())).filter((m) => inLeague(MARKETS[m.key].sport));
      const out: ResultSection[] = [];
      if (players.length) out.push({ title: `${players.length} ${players.length === 1 ? 'player' : 'players'}`, icon: null, items: asPlayers(players) });
      if (teams.length) out.push({ title: 'Teams', icon: 'team', items: teams.map((t) => ({ kind: 'team', id: `t:${t.key}`, team: t })) });
      if (leagues.length) out.push({ title: 'Leagues', icon: 'league', items: leagues.map((l) => ({ kind: 'league', id: `l:${l.sport}`, sport: l.sport, count: propCount.bySport.get(l.sport) ?? 0 })) });
      if (markets.length) out.push({ title: 'Markets', icon: 'market', items: markets.map((m) => ({ kind: 'market', id: `m:${m.key}`, market: m.key, count: propCount.byMarket.get(m.key) ?? 0 })) });
      return out;
    }
    const recents = recent.map((id) => index.players.get(id)).filter((p): p is Player => !!p && inLeague(p.sport));
    const seen = new Set(recents.map((p) => p.id));
    const top = dataset.players
      .filter((p) => inLeague(p.sport) && !seen.has(p.id))
      .sort((a, b) => (primary.get(b.id)?.edge.score ?? 0) - (primary.get(a.id)?.edge.score ?? 0));
    const out: ResultSection[] = [];
    if (recents.length) out.push({ title: 'Recent', icon: 'recent', items: asPlayers(recents) });
    out.push({ title: league === 'ALL' ? 'Top edges across every league' : `Top ${LEAGUE_META[league].label} edges`, icon: 'top', items: asPlayers(top) });
    return out;
  }, [q, matches, league, recent, index, dataset.players, primary, propCount]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  // Keep the active row valid and visible.
  useEffect(() => setActive(0), [q, league]);
  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  if (!open) return null;

  const remember = (id: string) => {
    const next = [id, ...recent.filter((x) => x !== id)].slice(0, MAX_RECENT);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* private mode: recents are a nicety */
    }
  };

  const select = (item: Item | undefined) => {
    if (!item) return;
    restoreFocus.current = null; // the view re-renders; don't yank focus back to the old element
    closeSearch();
    switch (item.kind) {
      case 'player':
        remember(item.player.id);
        openPlayer(item.player.id);
        break;
      case 'team':
        go({ view: 'players', params: { sport: item.team.sport, team: item.team.key } });
        break;
      case 'league':
        go({ view: 'board', params: { sport: item.sport } });
        break;
      case 'market':
        go({ view: 'board', params: { sport: MARKETS[item.market].sport, market: item.market } });
        break;
    }
  };

  const leagueOrder: LeagueFilter[] = ['ALL', ...LEAGUES.map((l) => l.key)];

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (flat.length) setActive((a) => (a + 1) % flat.length);
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (flat.length) setActive((a) => (a - 1 + flat.length) % flat.length);
        break;
      case 'Home':
        if (e.target === inputRef.current && query) break; // let the caret move inside the text
        e.preventDefault();
        setActive(0);
        break;
      case 'End':
        if (e.target === inputRef.current && query) break;
        e.preventDefault();
        setActive(Math.max(0, flat.length - 1));
        break;
      case 'PageDown':
        e.preventDefault();
        setActive((a) => Math.min(flat.length - 1, a + 5));
        break;
      case 'PageUp':
        e.preventDefault();
        setActive((a) => Math.max(0, a - 5));
        break;
      case 'Enter':
        if (e.target instanceof HTMLButtonElement) break; // a focused pill/button handles its own Enter
        e.preventDefault();
        select(flat[active]);
        break;
      case 'Escape':
        e.preventDefault();
        if (query) setQuery('');
        else closeSearch();
        break;
      case 'ArrowLeft':
      case 'ArrowRight': {
        // Alt+←/→ cycles the league filter without leaving the keyboard.
        if (!e.altKey) break;
        e.preventDefault();
        const i = leagueOrder.indexOf(league);
        const d = e.key === 'ArrowRight' ? 1 : -1;
        setLeague(leagueOrder[(i + d + leagueOrder.length) % leagueOrder.length]);
        break;
      }
      case 'Tab': {
        // Trap focus inside the dialog.
        const nodes = dialogRef.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])');
        if (!nodes?.length) break;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
        break;
      }
    }
  };

  let rowIndex = -1;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[max(env(safe-area-inset-top),12px)] sm:px-6 sm:pt-[12vh]" onKeyDown={onKeyDown}>
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-ink/70 backdrop-blur-md" onClick={closeSearch} />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search players, teams, leagues and markets"
        className="relative flex max-h-[min(78vh,680px)] w-full max-w-2xl animate-palette-in flex-col overflow-hidden rounded-[28px] border border-white/10 bg-elevated/95 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8),0_0_0_1px_rgba(255,255,255,0.03)] backdrop-blur-2xl"
      >
        <div aria-hidden className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />

        {/* Query */}
        <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4 sm:px-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-accent/15 text-accent">
            <Search size={18} />
          </span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Player, team, league or market…"
            className="min-w-0 flex-1 bg-transparent font-display text-lg font-medium text-text placeholder:text-slate-500 outline-none sm:text-xl"
            role="combobox"
            aria-expanded="true"
            aria-controls={`${uid}-list`}
            aria-activedescendant={flat.length ? optionId(active) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
          />
          {query && (
            <button onClick={() => setQuery('')} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-white/10 hover:text-text" aria-label="Clear search">
              <X size={15} />
            </button>
          )}
          <button
            onClick={closeSearch}
            className="hidden shrink-0 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-muted transition hover:bg-white/10 hover:text-text sm:block"
          >
            Esc
          </button>
          <button onClick={closeSearch} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.06] text-slate-300 sm:hidden" aria-label="Close search">
            <X size={17} />
          </button>
        </div>

        {/* League filter */}
        <div role="group" aria-label="League filter" className="fade-x flex shrink-0 gap-2 overflow-x-auto px-4 pb-3 no-scrollbar sm:px-5">
          {leagueOrder.map((k) => {
            const on = league === k;
            const meta = k === 'ALL' ? null : LEAGUE_META[k];
            const n = counts[k];
            return (
              <button
                key={k}
                onClick={() => {
                  setLeague(k);
                  inputRef.current?.focus();
                }}
                aria-pressed={on}
                disabled={k !== 'ALL' && n === 0 && !on}
                className={cn(
                  'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all duration-300 active:scale-95 disabled:opacity-30',
                  on ? 'text-ink' : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-text',
                )}
                style={
                  on
                    ? { background: meta?.color ?? '#A3F76B', borderColor: meta?.color ?? '#A3F76B' }
                    : undefined
                }
              >
                {meta ? `${meta.emoji} ${meta.label}` : 'All'}
                <span className={cn('num rounded-full px-1.5 text-[10px]', on ? 'bg-black/15' : 'bg-white/[0.07] text-muted')}>{n}</span>
              </button>
            );
          })}
        </div>

        <div className="h-px shrink-0 bg-white/[0.06]" />

        {/* Results */}
        <div ref={listRef} id={`${uid}-list`} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 sm:px-3">
          {flat.length === 0 && (
            <div className="px-4 py-12 text-center">
              <div className="font-display text-base font-semibold text-slate-200">Nothing matches “{q}”</div>
              <div className="mt-1 text-sm text-slate-500">
                {league !== 'ALL' && counts.ALL > 0 ? (
                  <button className="text-teal hover:underline" onClick={() => setLeague('ALL')}>
                    {counts.ALL} {counts.ALL === 1 ? 'match' : 'matches'} in other leagues — show all
                  </button>
                ) : (
                  'Try a last name, a team (“Bengals”, “LAD”), a league (“hockey”) or a market (“rebounds”).'
                )}
              </div>
            </div>
          )}

          {sections.map(
            (section) =>
              section.items.length > 0 && (
                <div key={section.title} role="presentation" className="mb-1">
                  <div role="presentation" className="flex items-center gap-1.5 px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    {section.icon === 'recent' && <History size={11} />}
                    {section.icon === 'top' && <Sparkles size={11} />}
                    {section.icon === 'team' && <Shield size={11} />}
                    {section.icon === 'league' && <Trophy size={11} />}
                    {section.icon === 'market' && <BarChart3 size={11} />}
                    {section.title}
                  </div>
                  {section.items.map((item) => {
                    rowIndex += 1;
                    const i = rowIndex;
                    const isActive = i === active;
                    return (
                      <div
                        key={`${section.title}:${item.id}`}
                        id={optionId(i)}
                        role="option"
                        aria-selected={isActive}
                        onMouseMove={() => !isActive && setActive(i)}
                        onClick={() => select(item)}
                        className={cn(
                          'group relative flex min-h-[56px] cursor-pointer items-center gap-3 rounded-[20px] px-2.5 py-2 transition-colors duration-150 sm:px-3',
                          isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]',
                        )}
                      >
                        {isActive && <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-full bg-accent" />}
                        <ItemBody item={item} row={item.kind === 'player' ? primary.get(item.player.id) ?? null : null} current={item.kind === 'player' && route.view === 'lab' && route.playerId === item.player.id} />
                      </div>
                    );
                  })}
                </div>
              ),
          )}
        </div>

        {/* Footer hints */}
        <div className="hidden shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-2.5 text-[11px] text-slate-500 sm:flex">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <Kbd>
                <ArrowUp size={10} />
              </Kbd>
              <Kbd>
                <ArrowDown size={10} />
              </Kbd>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <Kbd>
                <CornerDownLeft size={10} />
              </Kbd>
              open
            </span>
            <span className="flex items-center gap-1">
              <Kbd>Alt ←→</Kbd>
              league
            </span>
          </div>
          <span className="flex items-center gap-1">
            <Kbd>{shortcut}</Kbd>
            <Kbd>/</Kbd>
            anywhere
          </span>
        </div>
      </div>
    </div>
  );
}

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-white/15 bg-white/[0.06] px-1 font-sans text-[10px] font-semibold text-muted', className)}>
      {children}
    </kbd>
  );
}
