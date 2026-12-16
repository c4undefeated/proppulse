import { ChevronLeft, Layers, LogOut, Search, ShieldCheck, UserRound } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { useAuth } from '../context/AuthContext';
import { useNav } from '../context/NavContext';
import { useSearch } from '../context/SearchContext';
import { useSlip } from '../context/SlipContext';
import { signOut } from '../lib/auth';
import { cn } from '../lib/cn';
import { DataStatusChip } from './DataStatus';
import { NAV_ITEMS } from './Navigation';
import { AccountModal } from './AccountModal';
import { Kbd } from './search/CommandPalette';
import { LogoMark, Wordmark } from './ui/Logo';

export function TopBar() {
  const { route, go, origin, backToOrigin } = useNav();
  const { legs } = useSlip();
  const current = NAV_ITEMS.find((n) => n.view === route.view) ?? NAV_ITEMS[0];
  const { openSearch, shortcut } = useSearch();
  const { me } = useAuth();
  const [account, setAccount] = useState(false);

  return (
    <header className="sticky top-0 z-30 -mx-4 mb-4 px-4 pt-[max(env(safe-area-inset-top),12px)] sm:-mx-6 sm:px-6">
      <div className="flex items-center justify-between gap-2 rounded-full border border-white/[0.08] bg-surface/80 py-1.5 pl-1.5 pr-1.5 shadow-bento backdrop-blur-xl sm:gap-3 sm:pl-3">
        <div className="flex min-w-0 items-center gap-2.5">
          {route.view === 'lab' && origin ? (
            // In the Lab, the logo becomes Back: to the Board (or wherever it was opened from) with its filters.
            <button
              onClick={backToOrigin}
              className="icon-btn h-9 w-9 shrink-0 lg:hidden"
              aria-label={`Back to ${NAV_ITEMS.find((n) => n.view === origin.view)?.label ?? 'previous page'}`}
              data-topbar-back
            >
              <ChevronLeft size={19} />
            </button>
          ) : (
            <button onClick={() => go({ view: 'home' })} className="shrink-0 rounded-full transition-transform hover:scale-105 active:scale-95 lg:hidden" aria-label="PropPulse dashboard">
              <LogoMark size={36} />
            </button>
          )}
          <Wordmark className="hidden pl-1 xl:inline" />
          <span className="hidden h-5 w-px bg-white/10 xl:block" />
          <h1 className="truncate font-display text-[15px] font-semibold text-text max-[419px]:sr-only sm:text-base">{current.label}</h1>
        </div>

        {/* Global search: click, ⌘K / Ctrl+K, "/" — or just start typing into the pill */}
        <button
          type="button"
          onClick={() => openSearch()}
          onKeyDown={(e) => {
            if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ' && e.key !== '/') {
              e.preventDefault();
              openSearch(e.key);
            }
          }}
          className="group mx-auto hidden h-10 min-w-0 max-w-lg flex-1 items-center gap-2.5 rounded-full border border-white/[0.08] bg-white/[0.03] pl-4 pr-1.5 text-left text-sm text-slate-500 transition-colors duration-200 hover:border-white/20 hover:text-slate-400 focus-visible:border-teal/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal/30 md:flex"
          aria-label={`Search players, teams, leagues and markets (${shortcut} or /)`}
          aria-haspopup="dialog"
        >
          <Search size={16} className="shrink-0 text-slate-400 transition-colors group-hover:text-accent" />
          <span className="min-w-0 flex-1 truncate">Search players, teams, leagues, markets…</span>
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2 py-1">
            <Kbd className="border-none bg-transparent">{shortcut}</Kbd>
          </span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          <button type="button" onClick={() => openSearch()} className="icon-btn h-9 w-9 md:hidden" aria-label="Search" aria-haspopup="dialog">
            <Search size={17} />
          </button>
          <DataStatusChip />
          <button
            onClick={() => go({ view: 'slip' })}
            className={cn('pill h-9 min-h-0 px-3', legs.length ? 'pill-violet' : 'pill-idle')}
            aria-label={`Open slip (${legs.length} ${legs.length === 1 ? 'leg' : 'legs'})`}
          >
            <Layers size={15} />
            <span className="num">{legs.length}</span>
            <span className="hidden sm:inline">{legs.length === 1 ? 'leg' : 'legs'}</span>
          </button>
          {me?.authenticated && (
            <button
              type="button"
              onClick={() => setAccount(true)}
              className={cn('icon-btn h-9 w-9', me.isAdmin && 'border-accent/40 bg-accent/[0.12] text-accent')}
              aria-label={me.isAdmin ? 'Account (Owner / Admin)' : 'Account and subscription'}
              aria-haspopup="dialog"
              title={me.isAdmin ? 'Owner / Admin' : 'Account'}
            >
              {me.isAdmin ? <ShieldCheck size={17} /> : <UserRound size={17} />}
            </button>
          )}
          {me?.authenticated && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Sign out of PropPulse?')) void signOut();
              }}
              className="icon-btn h-9 w-9"
              aria-label="Sign out"
              title="Sign out"
              data-signout
            >
              <LogOut size={16} />
            </button>
          )}
        </div>
      </div>
      {account && createPortal(<AccountModal onClose={() => setAccount(false)} />, document.body)}
    </header>
  );
}
