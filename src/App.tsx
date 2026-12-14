import { DataProvider } from './context/DataContext';
import { NavProvider, useNav } from './context/NavContext';
import { SearchProvider } from './context/SearchContext';
import { SlipProvider } from './context/SlipContext';
import { CommandPalette } from './components/search/CommandPalette';
import { NavDock, NavRail } from './components/Navigation';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { PlayerLab } from './views/PlayerLab';
import { Leaders } from './views/Leaders';
import { EvScanner } from './views/EvScanner';
import { SlipBuilder } from './views/SlipBuilder';

function Shell() {
  const { route } = useNav();
  return (
    <div className="relative min-h-screen overflow-x-clip">
      {/* ambient canvas glow */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-40 top-[-10%] h-[520px] w-[520px] rounded-full bg-violet/10 blur-[120px]" />
        <div className="absolute -right-40 bottom-[-10%] h-[480px] w-[480px] rounded-full bg-cyan/[0.06] blur-[120px]" />
      </div>
      <NavRail />
      <main className="mx-auto max-w-[1440px] px-4 pb-32 sm:px-6 lg:pb-12 lg:pl-28">
        <TopBar />
        {route.view === 'lab' && <PlayerLab />}
        {route.view === 'leaders' && <Leaders />}
        {route.view === 'ev' && <EvScanner />}
        {route.view === 'slip' && <SlipBuilder />}
        <footer className="mt-10 text-center text-[11px] leading-relaxed text-white/30">
          PropPulse is a research tool. Odds and stats shown in demo mode are simulated. 21+ · Please bet responsibly · 1-800-GAMBLER
        </footer>
      </main>
      <NavDock />
      <Toast />
      <CommandPalette />
    </div>
  );
}

export default function App() {
  return (
    <DataProvider>
      <NavProvider>
        <SlipProvider>
          <SearchProvider>
            <Shell />
          </SearchProvider>
        </SlipProvider>
      </NavProvider>
    </DataProvider>
  );
}
