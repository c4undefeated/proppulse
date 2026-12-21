import { BookmarkCheck, CalendarDays, FlaskConical, LayoutDashboard, Layers, Rows3, MoreHorizontal, Radar, Search, Users, X, MessageCircle, Settings as SettingsIcon, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNav, type View } from '../context/NavContext';
import { usePicks } from '../context/PicksContext';
import { useSearch } from '../context/SearchContext';
import { useSlip } from '../context/SlipContext';
import { cn } from '../lib/cn';
import { LogoMark } from './ui/Logo';

export interface NavItem {
  view: View;
  label: string;
  short: string;
  icon: LucideIcon;
  blurb: string;
}

export const NAV_ITEMS: NavItem[] = [
  { view: 'home', label: 'Dashboard', short: 'Home', icon: LayoutDashboard, blurb: 'Market overview, featured edges and movement' },
  { view: 'board', label: 'Prop Board', short: 'Board', icon: Rows3, blurb: 'Browse and filter every prop' },
  { view: 'lab', label: 'Player Lab', short: 'Lab', icon: FlaskConical, blurb: 'Deep research on one player' },
  { view: 'edge', label: 'Edge Scanner', short: 'Edge', icon: Radar, blurb: '+EV prices vs. sharp fair odds, line moves' },
  { view: 'slip', label: 'Slip Builder', short: 'Slip', icon: Layers, blurb: 'Parlay math with correlation' },
  { view: 'games', label: 'Games', short: 'Games', icon: CalendarDays, blurb: 'Schedule, scores, moneylines, spreads and totals' },
  { view: 'players', label: 'Players & Teams', short: 'Players', icon: Users, blurb: 'Browse by league and team' },
  { view: 'picks', label: 'My Picks', short: 'Picks', icon: BookmarkCheck, blurb: 'Saved picks and your record' },
  { view: 'community', label: 'Community', short: 'Chat', icon: MessageCircle, blurb: 'Talk with PropPulse subscribers' },
  { view: 'settings', label: 'Profile & Settings', short: 'Settings', icon: SettingsIcon, blurb: 'Your profile and app preferences' },
];

const DOCK: View[] = ['home', 'board', 'lab', 'edge', 'slip'];

function CountBadge({ n, className }: { n: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn('absolute grid h-4 min-w-4 place-items-center rounded-full bg-accent px-1 text-[9px] font-bold text-ink num', className)} aria-hidden>
      {n}
    </span>
  );
}

/** Floating translucent pill rail (desktop, lg+). */
export function NavRail() {
  const { route, go } = useNav();
  const { legs } = useSlip();
  const { picks } = usePicks();
  const open = picks.filter((p) => p.status === 'saved' || p.status === 'pending').length;
  return (
    <nav
      aria-label="Primary"
      className="fixed left-4 top-1/2 z-40 hidden -translate-y-1/2 flex-col items-center gap-1.5 rounded-full border border-white/[0.08] bg-surface/80 p-2 shadow-pop backdrop-blur-xl lg:flex"
    >
      <button onClick={() => go({ view: 'home' })} className="mb-1.5 rounded-full transition-transform duration-200 hover:scale-105 active:scale-95" aria-label="PropPulse dashboard">
        <LogoMark size={42} />
      </button>
      {NAV_ITEMS.map(({ view, label, icon: Icon }) => {
        const active = route.view === view;
        return (
          <button
            key={view}
            onClick={() => go({ view })}
            aria-current={active ? 'page' : undefined}
            aria-label={label}
            className={cn(
              'group relative grid h-11 w-11 place-items-center rounded-full transition-[background-color,color,transform] duration-200 active:scale-95',
              active ? 'bg-accent text-ink' : 'text-slate-400 hover:bg-white/[0.08] hover:text-text',
            )}
          >
            <Icon size={19} strokeWidth={2.1} />
            {view === 'slip' && <CountBadge n={legs.length} className="-right-0.5 -top-0.5 ring-2 ring-surface" />}
            {view === 'picks' && <CountBadge n={open} className="-right-0.5 -top-0.5 ring-2 ring-surface" />}
            <span className="pointer-events-none absolute left-full ml-3 whitespace-nowrap rounded-full border border-white/10 bg-elevated/95 px-3 py-1.5 text-xs font-medium text-text opacity-0 shadow-pop backdrop-blur-xl transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Floating pill dock (phones / tablets) with a "More" sheet for the secondary views. */
export function NavDock() {
  const { route, go } = useNav();
  const { legs } = useSlip();
  const { picks } = usePicks();
  const { openSearch } = useSearch();
  const [more, setMore] = useState(false);
  const open = picks.filter((p) => p.status === 'saved' || p.status === 'pending').length;
  const inMore = !DOCK.includes(route.view);

  useEffect(() => {
    if (!more) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMore(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [more]);

  const pick = (view: View) => {
    setMore(false);
    go({ view });
  };

  return (
    <>
      {more && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="More destinations">
          <div className="absolute inset-0 animate-fade-in bg-ink/70 backdrop-blur-sm" onClick={() => setMore(false)} aria-hidden />
          <div className="absolute inset-x-3 bottom-[calc(max(env(safe-area-inset-bottom),12px)+76px)] animate-sheet-in rounded-bento border border-white/10 bg-elevated/95 p-2 shadow-pop backdrop-blur-xl">
            <div className="flex items-center justify-between px-3 pb-1 pt-2">
              <span className="eyebrow">More</span>
              <button className="icon-btn h-8 w-8" onClick={() => setMore(false)} aria-label="Close menu">
                <X size={15} />
              </button>
            </div>
            {[
              ...NAV_ITEMS.filter((n) => !DOCK.includes(n.view)),
            ].map(({ view, label, blurb, icon: Icon }) => (
              <button
                key={view}
                onClick={() => pick(view)}
                className={cn('flex w-full items-center gap-3 rounded-3xl px-3 py-3 text-left transition-colors hover:bg-white/[0.05]', route.view === view && 'bg-white/[0.06]')}
              >
                <span className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.06] text-accent">
                  <Icon size={18} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-text">{label}</span>
                  <span className="block truncate text-xs text-muted">{blurb}</span>
                </span>
                {view === 'picks' && open > 0 && <span className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent num">{open}</span>}
              </button>
            ))}
            <button
              onClick={() => {
                setMore(false);
                openSearch();
              }}
              className="flex w-full items-center gap-3 rounded-3xl px-3 py-3 text-left transition-colors hover:bg-white/[0.05]"
            >
              <span className="grid h-10 w-10 place-items-center rounded-full bg-white/[0.06] text-accent">
                <Search size={18} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-text">Search</span>
                <span className="block truncate text-xs text-muted">Players, teams, leagues and markets</span>
              </span>
            </button>
          </div>
        </div>
      )}
      <nav aria-label="Primary" className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),12px)] lg:hidden">
        <div className="flex w-full max-w-lg items-stretch justify-between gap-0.5 rounded-full border border-white/[0.08] bg-surface/90 p-1.5 shadow-pop backdrop-blur-xl">
          {NAV_ITEMS.filter((n) => DOCK.includes(n.view)).map(({ view, short, label, icon: Icon }) => {
            const active = route.view === view;
            return (
              <button
                key={view}
                onClick={() => go({ view })}
                aria-current={active ? 'page' : undefined}
                aria-label={label}
                className={cn(
                  'relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-semibold transition-[background-color,color] duration-200 active:scale-95',
                  active ? 'bg-accent text-ink' : 'text-slate-400 hover:text-text',
                )}
              >
                <Icon size={18} strokeWidth={2.1} />
                <span>{short}</span>
                {view === 'slip' && <CountBadge n={legs.length} className={cn('right-[18%] top-1', active && 'bg-ink text-accent')} />}
              </button>
            );
          })}
          <button
            onClick={() => setMore((m) => !m)}
            aria-expanded={more}
            aria-haspopup="dialog"
            aria-label="More: Players & Teams, My Picks, Search"
            className={cn(
              'relative flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] font-semibold transition-colors duration-200 active:scale-95',
              inMore ? 'bg-accent text-ink' : more ? 'bg-white/[0.08] text-text' : 'text-slate-400 hover:text-text',
            )}
          >
            {(() => {
              const Cur = inMore ? NAV_ITEMS.find((n) => n.view === route.view)?.icon ?? MoreHorizontal : MoreHorizontal;
              return <Cur size={18} strokeWidth={2.1} />;
            })()}
            <span>{inMore ? NAV_ITEMS.find((n) => n.view === route.view)?.short : 'More'}</span>
            {!inMore && <CountBadge n={open} className="right-[18%] top-1" />}
          </button>
        </div>
      </nav>
    </>
  );
}
