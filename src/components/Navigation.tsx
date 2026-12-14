import { FlaskConical, Layers, Radar, Trophy, type LucideIcon } from 'lucide-react';
import { useNav, type View } from '../context/NavContext';
import { useSlip } from '../context/SlipContext';
import { cn } from '../lib/cn';
import { LogoMark } from './ui/Logo';

export const NAV_ITEMS: { view: View; label: string; short: string; icon: LucideIcon }[] = [
  { view: 'lab', label: 'Player Lab', short: 'Lab', icon: FlaskConical },
  { view: 'leaders', label: 'Prop Leaders & Edge Feed', short: 'Leaders', icon: Trophy },
  { view: 'ev', label: '+EV & Line Movement', short: '+EV', icon: Radar },
  { view: 'slip', label: 'Parlay & Correlation Slip', short: 'Slip', icon: Layers },
];

/** Floating translucent pill rail (desktop, lg+). */
export function NavRail() {
  const { route, go } = useNav();
  const { legs } = useSlip();
  return (
    <nav
      aria-label="Primary"
      className="fixed left-4 top-1/2 z-40 hidden -translate-y-1/2 flex-col items-center gap-2 rounded-full border border-white/10 bg-[#121621]/80 p-2 shadow-bento backdrop-blur-xl lg:flex"
    >
      <button onClick={() => go({ view: 'lab' })} className="mb-2 rounded-full transition-transform duration-300 hover:scale-105 active:scale-95" aria-label="PropPulse home">
        <LogoMark size={44} />
      </button>
      {NAV_ITEMS.map(({ view, label, icon: Icon }) => {
        const active = route.view === view;
        return (
          <button
            key={view}
            onClick={() => go({ view })}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'group relative grid h-12 w-12 place-items-center rounded-full transition-all duration-300 active:scale-90',
              active ? 'bg-volt text-obsidian shadow-volt' : 'text-white/60 hover:scale-105 hover:bg-white/10 hover:text-white',
            )}
            style={{ transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }}
          >
            <Icon size={20} strokeWidth={2.2} />
            {view === 'slip' && legs.length > 0 && (
              <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-violet px-1 text-[10px] font-bold text-white shadow-violet">
                {legs.length}
              </span>
            )}
            <span className="pointer-events-none absolute left-full ml-3 whitespace-nowrap rounded-full border border-white/10 bg-[#121621]/95 px-3 py-1.5 text-xs font-medium text-white opacity-0 shadow-bento backdrop-blur-xl transition-all duration-200 group-hover:translate-x-1 group-hover:opacity-100">
              {label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

/** Floating translucent pill dock (mobile / tablet). */
export function NavDock() {
  const { route, go } = useNav();
  const { legs } = useSlip();
  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-40 flex justify-center px-3 pb-[max(env(safe-area-inset-bottom),12px)] lg:hidden"
    >
      <div className="flex w-full max-w-md items-center justify-between gap-1 rounded-full border border-white/10 bg-[#121621]/85 p-1.5 shadow-bento backdrop-blur-xl">
        {NAV_ITEMS.map(({ view, short, icon: Icon }) => {
          const active = route.view === view;
          return (
            <button
              key={view}
              onClick={() => go({ view })}
              aria-current={active ? 'page' : undefined}
              aria-label={short}
              className={cn(
                'relative flex flex-1 items-center justify-center gap-1.5 rounded-full py-2.5 text-xs font-semibold transition-all duration-300 active:scale-90',
                active ? 'bg-volt text-obsidian shadow-volt' : 'text-white/60 hover:text-white',
              )}
              style={{ transitionTimingFunction: 'cubic-bezier(0.34,1.56,0.64,1)' }}
            >
              <Icon size={18} strokeWidth={2.2} />
              <span className={cn(active ? 'inline' : 'hidden min-[400px]:inline')}>{short}</span>
              {view === 'slip' && legs.length > 0 && (
                <span className="absolute right-2 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-violet px-1 text-[9px] font-bold text-white">
                  {legs.length}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
