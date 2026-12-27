import { Database } from 'lucide-react';
import { useEffect, useState } from 'react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { DataProvider, useData } from './context/DataContext';
import { LiveProvider } from './context/LiveContext';
import { NavProvider, useNav } from './context/NavContext';
import { PicksProvider } from './context/PicksContext';
import { ParlaysProvider } from './context/ParlaysContext';
import { SearchProvider } from './context/SearchContext';
import { SlipProvider } from './context/SlipContext';
import { CommandPalette } from './components/search/CommandPalette';
import { DataBanner } from './components/DataStatus';
import { InstallPrompt } from './components/InstallPrompt';
import { NavDock, NavRail } from './components/Navigation';
import { PullToRefresh } from './components/PullToRefresh';
import { Toast } from './components/Toast';
import { TopBar } from './components/TopBar';
import { EmptyState } from './components/ui/EmptyState';
import { Dashboard } from './views/Dashboard';
import { PropBoard } from './views/PropBoard';
import { PlayerLab } from './views/PlayerLab';
import { EdgeScanner } from './views/EdgeScanner';
import { SlipBuilder } from './views/SlipBuilder';
import { PlayersTeams } from './views/PlayersTeams';
import { MyPicks } from './views/MyPicks';
import { Games } from './views/Games';
import { Community } from './views/Community';
import { Settings } from './views/Settings';
import { AdminPortal } from './views/AdminPortal';
import { AdminMarketing } from './views/AdminMarketing';
import { LandingPage } from './views/LandingPage';
import { AppSignIn } from './views/AppSignIn';
import { isStandalone } from './lib/pwa';
import { LogoMark } from './components/ui/Logo';

/** Views that need prop data show an honest empty state when the live database has none yet. */
function NoLiveData() {
  const { reload } = useData();
  return (
    <div className="bento">
      <EmptyState
        icon={<Database size={22} />}
        title="No live props yet"
        action={
          <button className="pill pill-idle" onClick={reload}>
            Check again
          </button>
        }
      >
        PropPulse is connected to the live database, but no players or sportsbook prices have been synced yet. Once the sync job writes data, props appear here. Demo data is
        deliberately not shown in live mode.
      </EmptyState>
    </div>
  );
}

/** Keyed per screen so every tab switch / player open plays a short native-style entrance. */
function CurrentView() {
  const { route } = useNav();
  return (
    <div key={route.view} className="animate-view-in">
      <ViewFor />
    </div>
  );
}

function ViewFor() {
  const { route } = useNav();
  const { empty } = useData();
  if (route.view === 'picks') return <MyPicks />;
  if (route.view === 'games') return <Games />;
  if (route.view === 'community') return <Community />;
  if (route.view === 'settings') return <Settings />;
  if (empty) return <NoLiveData />;
  switch (route.view) {
    case 'board':
      return <PropBoard />;
    case 'lab':
      return <PlayerLab />;
    case 'edge':
      return <EdgeScanner />;
    case 'slip':
      return <SlipBuilder />;
    case 'players':
      return <PlayersTeams />;
    default:
      return <Dashboard />;
  }
}

function Shell() {
  return (
    <div className="relative min-h-screen overflow-x-clip">
      {/* ambient canvas: two very soft washes, kept behind the data */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-48 top-[-12%] h-[520px] w-[520px] rounded-full bg-teal/[0.05] blur-[130px]" />
        <div className="absolute -right-48 bottom-[-12%] h-[480px] w-[480px] rounded-full bg-accent/[0.04] blur-[130px]" />
      </div>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-ink">
        Skip to content
      </a>
      <NavRail />
      <PullToRefresh />
      <main id="main" className="mx-auto max-w-[1440px] px-3 pb-[calc(env(safe-area-inset-bottom)+8rem)] sm:px-6 lg:pb-12 lg:pl-28">
        <TopBar />
        <DataBanner />
        <CurrentView />
        <footer className="mt-10 space-y-1 text-center text-[11px] leading-relaxed text-slate-500">
          <p>PropPulse is a research tool. Edge Scores, EV and model probabilities are estimates from historical data — they don't guarantee outcomes.</p>
          <p>21+ · Gambling problem? Call 1-800-GAMBLER · Bet responsibly</p>
        </footer>
      </main>
      <NavDock />
      <InstallPrompt />
      <Toast />
      <CommandPalette />
    </div>
  );
}

/** The signed-in app: only mounted for an active membership or the owner, so no data request is made before. */
function MemberApp() {
  return (
    <DataProvider>
      <NavProvider>
        <SlipProvider>
          <PicksProvider>
            <LiveProvider>
              <ParlaysProvider>
                <SearchProvider>
                  <Shell />
                </SearchProvider>
              </ParlaysProvider>
            </LiveProvider>
          </PicksProvider>
        </SlipProvider>
      </NavProvider>
    </DataProvider>
  );
}

/** /admin (clean path) or #/admin: the owner portal. */
const isAdminPlace = () => window.location.pathname.replace(/\/+$/, '').endsWith('/admin') || /^#\/?admin(?:[/?]|$)/.test(window.location.hash);
const isMarketingPlace = () => window.location.pathname.replace(/\/+$/, '').endsWith('/marketing') || /^#\/?marketing(?:[/?]|$)/.test(window.location.hash);

function usePlace() {
  const [place, setPlace] = useState(() => isMarketingPlace() ? 'marketing' : isAdminPlace() ? 'admin' : 'app');
  useEffect(() => {
    const on = () => setPlace(isMarketingPlace() ? 'marketing' : isAdminPlace() ? 'admin' : 'app');
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return place;
}

/** Home Screen / installed app (minimal-ui too: the manifest allows it as a fallback). */
const installedApp = () => new URLSearchParams(window.location.search).get('pwa') === '1' || isStandalone() || !!window.matchMedia?.('(display-mode: minimal-ui)').matches;

function Splash() {
  return (
    <div className="grid min-h-screen place-items-center" aria-busy="true" aria-label="Loading PropPulse">
      <LogoMark size={56} animated />
    </div>
  );
}

function Gate() {
  const place = usePlace();
  const { me } = useAuth();
  if (place === 'admin') return <AdminPortal />;
  if (place === 'marketing') return <AdminMarketing />;
  if (me === null) return <Splash />;
  // The installed app shows sign-in only; the browser shows the full landing page.
  if (!me.active) return installedApp() ? <AppSignIn /> : <LandingPage />;
  // Signed in with access: "/" and "#/" open the dashboard.
  if (/^#?\/?$/.test(window.location.hash)) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#/dashboard`);
  return <MemberApp />;
}

export default function App() {
  return (
    <AuthProvider>
      <Gate />
    </AuthProvider>
  );
}
