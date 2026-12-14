import { ArrowDown, ArrowUp, CornerDownLeft, History, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { LEAGUES, LEAGUE_META, MARKETS } from '../../data/constants';
import type { Player, Sport } from '../../data/types';
import { useData } from '../../context/DataContext';
import { useNav } from '../../context/NavContext';
import { useSearch } from '../../context/SearchContext';
import { fmtNum, fmtOdds, propRow, type PropRow } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { searchPlayers } from '../../lib/search';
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

/** Glowing league pill, colour-keyed per league. */
export function LeaguePill({ sport, className }: { sport: Sport; className?: string }) {
  const l = LEAGUE_META[sport];
  return (
    <span
      className={cn('inline-flex shrink-0 items-center rounded-full border px-2 py-px text-[10px] font-bold tracking-wide', className)}
      style={{ color: l.color, borderColor: `${l.color}66`, background: `${l.color}17`, boxShadow: `0 0 12px ${l.color}40` }}
    >
      {l.label}
    </span>
  );
}

interface ResultSection {
  title: string;
  icon: 'recent' | 'top' | null;
  items: Player[];
}

export function CommandPalette() {
  const { open, seed, closeSearch, shortcut } = useSearch();
  const { dataset, index } = useData();
  const { openPlayer, route } = useNav();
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

  const sections: ResultSection[] = useMemo(() => {
    const inLeague = (p: Player) => league === 'ALL' || p.sport === league;
    if (q) {
      const items = matches.map((m) => m.player).filter(inLeague);
      return [{ title: `${items.length} ${items.length === 1 ? 'player' : 'players'}`, icon: null, items }];
    }
    const recents = recent.map((id) => index.players.get(id)).filter((p): p is Player => !!p && inLeague(p));
    const seen = new Set(recents.map((p) => p.id));
    const top = dataset.players
      .filter((p) => inLeague(p) && !seen.has(p.id))
      .sort((a, b) => (primary.get(b.id)?.edge.score ?? 0) - (primary.get(a.id)?.edge.score ?? 0));
    const out: ResultSection[] = [];
    if (recents.length) out.push({ title: 'Recent', icon: 'recent', items: recents });
    out.push({ title: league === 'ALL' ? 'Top edges across every league' : `Top ${LEAGUE_META[league].label} edges`, icon: 'top', items: top });
    return out;
  }, [q, matches, league, recent, index, dataset.players, primary]);

  const flat = useMemo(() => sections.flatMap((s) => s.items), [sections]);

  // Keep the active row valid and visible.
  useEffect(() => setActive(0), [q, league]);
  useEffect(() => {
    document.getElementById(optionId(active))?.scrollIntoView({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  if (!open) return null;

  const select = (p: Player | undefined) => {
    if (!p) return;
    const next = [p.id, ...recent.filter((id) => id !== p.id)].slice(0, MAX_RECENT);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      /* private mode: recents are a nicety */
    }
    restoreFocus.current = null; // the Lab re-renders; don't yank focus back to the old element
    closeSearch();
    openPlayer(p.id);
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
      <div aria-hidden className="absolute inset-0 animate-fade-in bg-[#06080D]/70 backdrop-blur-md" onClick={closeSearch} />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Search players across every league"
        className="relative flex max-h-[min(78vh,680px)] w-full max-w-2xl animate-palette-in flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[#121621]/90 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.8),0_0_0_1px_rgba(255,255,255,0.03)] backdrop-blur-2xl"
      >
        <div aria-hidden className="pointer-events-none absolute inset-x-10 top-0 h-px bg-gradient-to-r from-transparent via-white/25 to-transparent" />

        {/* Query */}
        <div className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-4 sm:px-5">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-volt/15 text-volt shadow-volt">
            <Search size={18} />
          </span>
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Player, team or position…"
            className="min-w-0 flex-1 bg-transparent font-display text-lg font-medium text-white placeholder:text-white/30 outline-none sm:text-xl"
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
            <button onClick={() => setQuery('')} className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white/50 hover:bg-white/10 hover:text-white" aria-label="Clear search">
              <X size={15} />
            </button>
          )}
          <button
            onClick={closeSearch}
            className="hidden shrink-0 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-white/50 transition hover:bg-white/10 hover:text-white sm:block"
          >
            Esc
          </button>
          <button onClick={closeSearch} className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-white/[0.06] text-white/70 sm:hidden" aria-label="Close search">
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
                  on ? 'text-obsidian' : 'border-white/10 bg-white/[0.04] text-white/70 hover:bg-white/[0.08] hover:text-white',
                )}
                style={
                  on
                    ? { background: meta?.color ?? '#BBFF00', borderColor: meta?.color ?? '#BBFF00', boxShadow: `0 0 18px ${meta?.color ?? '#BBFF00'}66` }
                    : { transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }
                }
              >
                {meta ? `${meta.emoji} ${meta.label}` : 'All'}
                <span className={cn('num rounded-full px-1.5 text-[10px]', on ? 'bg-black/15' : 'bg-white/[0.07] text-white/45')}>{n}</span>
              </button>
            );
          })}
        </div>

        <div className="h-px shrink-0 bg-white/[0.06]" />

        {/* Results */}
        <div ref={listRef} id={`${uid}-list`} role="listbox" aria-label="Players" className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-2 sm:px-3">
          {flat.length === 0 && (
            <div className="px-4 py-12 text-center">
              <div className="font-display text-base font-semibold text-white/80">No players match “{q}”</div>
              <div className="mt-1 text-sm text-white/40">
                {league !== 'ALL' && counts.ALL > 0 ? (
                  <button className="text-cyan hover:underline" onClick={() => setLeague('ALL')}>
                    {counts.ALL} {counts.ALL === 1 ? 'match' : 'matches'} in other leagues — show all
                  </button>
                ) : (
                  'Try a last name, a team code like “LAD” or a position like “SP”.'
                )}
              </div>
            </div>
          )}

          {sections.map(
            (section) =>
              section.items.length > 0 && (
                <div key={section.title} role="presentation" className="mb-1">
                  <div role="presentation" className="flex items-center gap-1.5 px-3 pb-1.5 pt-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-white/35">
                    {section.icon === 'recent' && <History size={11} />}
                    {section.icon === 'top' && <Sparkles size={11} />}
                    {section.title}
                  </div>
                  {section.items.map((p) => {
                    rowIndex += 1;
                    const i = rowIndex;
                    const isActive = i === active;
                    const row = primary.get(p.id);
                    const mk = MARKETS[p.markets[0]];
                    const current = route.view === 'lab' && route.playerId === p.id;
                    return (
                      <div
                        key={`${section.title}:${p.id}`}
                        id={optionId(i)}
                        role="option"
                        aria-selected={isActive}
                        onMouseMove={() => !isActive && setActive(i)}
                        onClick={() => select(p)}
                        className={cn(
                          'group relative flex min-h-[60px] cursor-pointer items-center gap-3 rounded-[20px] px-2.5 py-2 transition-colors duration-150 sm:px-3',
                          isActive ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]',
                        )}
                      >
                        {isActive && <span aria-hidden className="absolute inset-y-3 left-0 w-1 rounded-full bg-volt shadow-volt" />}
                        <PlayerAvatar player={p} size="sm" />
                        <div className="min-w-0 flex-1">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="truncate font-display text-[15px] font-semibold text-white">{p.name}</span>
                            <LeaguePill sport={p.sport} />
                            {current && <span className="hidden shrink-0 text-[10px] font-semibold uppercase tracking-wider text-white/35 sm:inline">Viewing</span>}
                          </div>
                          <div className="mt-0.5 truncate text-xs text-white/45">
                            <span className="text-white/65">
                              {p.team} · {p.position}
                            </span>{' '}
                            · {nextOpponent(p)}
                          </div>
                        </div>
                        {row && (
                          <div className="flex shrink-0 items-center gap-2">
                            <div className="text-right leading-tight">
                              <div className="whitespace-nowrap text-[13px] font-semibold text-white num">
                                <span className={row.side === 'over' ? 'text-volt' : 'text-coral'}>{row.side === 'over' ? 'O' : 'U'}</span> {fmtNum(row.prop.line)}{' '}
                                <span className="text-white/55">{mk.short}</span>
                              </div>
                              <div className="mt-0.5 hidden items-center justify-end gap-1 text-[11px] text-white/45 num sm:flex">
                                <BookDot book={row.best.book} />
                                {fmtOdds(row.best.odds)} · L10 {row.l10.hits}/{row.l10.total}
                              </div>
                            </div>
                            <EdgeRing score={row.edge.score} size="sm" showLabel={false} className="border-transparent bg-transparent" />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ),
          )}
        </div>

        {/* Footer hints */}
        <div className="hidden shrink-0 items-center justify-between gap-3 border-t border-white/[0.06] px-5 py-2.5 text-[11px] text-white/40 sm:flex">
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
              open in Lab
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
    <kbd className={cn('inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-white/15 bg-white/[0.06] px-1 font-sans text-[10px] font-semibold text-white/60', className)}>
      {children}
    </kbd>
  );
}
