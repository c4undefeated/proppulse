import { Database, Layers, Wifi } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { useSlip } from '../context/SlipContext';
import { cn } from '../lib/cn';
import { NAV_ITEMS } from './Navigation';
import { LogoMark, Wordmark } from './ui/Logo';

export function TopBar() {
  const { from, dataset, warning } = useData();
  const { route, go } = useNav();
  const { legs } = useSlip();
  const current = NAV_ITEMS.find((n) => n.view === route.view)!;
  const updated = new Date(dataset.generatedAt).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const live = from === 'api-mysql';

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
        <div className="flex shrink-0 items-center gap-2">
          <span
            className={cn('hidden items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium md:inline-flex', live ? 'border-volt/40 bg-volt/10 text-volt' : 'border-cyan/30 bg-cyan/10 text-cyan')}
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
