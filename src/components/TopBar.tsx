import { Database, Layers, Search, Wifi } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { useSearch } from '../context/SearchContext';
import { useSlip } from '../context/SlipContext';
import { cn } from '../lib/cn';
import { NAV_ITEMS } from './Navigation';
import { Kbd } from './search/CommandPalette';
import { LogoMark, Wordmark } from './ui/Logo';

export function TopBar() {
  const { from, dataset, warning } = useData();
  const { route, go } = useNav();
  const { legs } = useSlip();
  const current = NAV_ITEMS.find((n) => n.view === route.view)!;
  const updated = new Date(dataset.generatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const live = from === 'api-mysql';
  const { openSearch, shortcut } = useSearch();

  return (
    <header className="sticky top-0 z-30 -mx-4 mb-5 px-4 pt-[max(env(safe-area-inset-top),12px)] sm:-mx-6 sm:px-6">
      <div className="flex items-center justify-between gap-3 rounded-full border border-white/10 bg-[#121621]/75 py-2 pl-2 pr-2 shadow-bento backdrop-blur-xl sm:pl-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <button onClick={() => go({ view: 'lab' })} className="shrink-0 rounded-full transition-transform hover:scale-105 active:scale-95 lg:hidden" aria-label="PropPulse home">
            <LogoMark size={36} />
          </button>
          <Wordmark className="hidden pl-1 sm:inline" />
          <span className="hidden h-5 w-px bg-white/10 sm:block" />
          <h1 className="truncate font-display text-sm font-semibold text-white/90 sm:text-base">{current.label}</h1>
        </div>
        {/* Global cross-league search: click, ⌘K / Ctrl+K, "/" — or just start typing into the pill */}
        <button
          type="button"
          onClick={() => openSearch()}
          onKeyDown={(e) => {
            if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && e.key !== ' ' && e.key !== '/') {
              e.preventDefault();
              openSearch(e.key);
            }
          }}
          className="group mx-auto hidden h-11 min-w-0 max-w-xl flex-1 items-center gap-2.5 rounded-full border border-white/10 bg-[#121621]/90 pl-4 pr-1.5 text-left text-sm text-white/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_6px_20px_-10px_rgba(0,0,0,0.8)] backdrop-blur-xl transition-all duration-300 hover:border-white/20 hover:text-white/60 focus-visible:border-volt/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-volt/30 active:scale-[0.99] md:flex"
          aria-label={`Search any player across NFL, NBA, MLB, NHL, Soccer and UFC (${shortcut} or /)`}
          aria-haspopup="dialog"
        >
          <Search size={16} className="shrink-0 text-white/50 transition-colors group-hover:text-volt" />
          <span className="min-w-0 flex-1 truncate">Search any player across NFL, NBA, MLB, NHL, Soccer, UFC...</span>
          <span className="flex shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2 py-1">
            <Kbd className="border-none bg-transparent">{shortcut}</Kbd>
            <span className="text-[10px] text-white/25">/</span>
            <Kbd className="border-none bg-transparent">/</Kbd>
          </span>
        </button>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => openSearch()} className="icon-btn md:hidden" aria-label="Search players" aria-haspopup="dialog">
            <Search size={17} />
          </button>
          <span
            className={cn('hidden items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium xl:inline-flex', live ? 'border-volt/40 bg-volt/10 text-volt' : 'border-cyan/30 bg-cyan/10 text-cyan')}
            title={warning ? `API unavailable, using bundled demo data: ${warning}` : `Data updated ${updated}`}
          >
            {live ? <Wifi size={13} /> : <Database size={13} />}
            {live ? 'Live · MySQL' : from === 'api-mock' ? 'API · Demo data' : 'Demo data'}
            <span className="text-white/40">· {updated}</span>
          </span>
          <button
            onClick={() => go({ view: 'slip' })}
            className={cn('pill', legs.length ? 'pill-violet' : 'pill-idle')}
            aria-label={`Open slip (${legs.length} legs)`}
          >
            <Layers size={15} />
            <span className="num">{legs.length}</span>
            <span className="hidden sm:inline">{legs.length === 1 ? 'leg' : 'legs'}</span>
          </button>
        </div>
      </div>
    </header>
  );
}
