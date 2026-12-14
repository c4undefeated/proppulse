import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { StatKey } from '../data/types';

export type View = 'lab' | 'leaders' | 'ev' | 'slip';
const VIEWS: View[] = ['lab', 'leaders', 'ev', 'slip'];

export interface Route {
  view: View;
  playerId?: string;
  market?: StatKey;
}

// Hash routing (#/lab?player=chase&market=rec_yds) works on any static host without rewrites.
const parse = (hash: string): Route => {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const view = (VIEWS.includes(path as View) ? path : 'lab') as View;
  const q = new URLSearchParams(query);
  return { view, playerId: q.get('player') ?? undefined, market: (q.get('market') as StatKey) ?? undefined };
};

const serialize = (r: Route): string => {
  const q = new URLSearchParams();
  if (r.playerId) q.set('player', r.playerId);
  if (r.market) q.set('market', r.market);
  const qs = q.toString();
  return `#/${r.view}${qs ? `?${qs}` : ''}`;
};

interface NavState {
  route: Route;
  go: (r: Partial<Route> & { view: View }) => void;
  openPlayer: (playerId: string, market?: StatKey) => void;
}

const NavCtx = createContext<NavState | null>(null);

export function NavProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));

  useEffect(() => {
    const onHash = () => setRoute(parse(window.location.hash));
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  const go = useCallback((r: Partial<Route> & { view: View }) => {
    setRoute((prev) => {
      const next: Route =
        r.view === 'lab'
          ? { view: 'lab', playerId: r.playerId ?? prev.playerId, market: r.market ?? (r.playerId ? undefined : prev.market) }
          : { view: r.view, playerId: prev.playerId, market: prev.market };
      const hash = serialize(next.view === 'lab' ? next : { view: next.view });
      if (window.location.hash !== hash) window.history.pushState(null, '', hash);
      return next;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openPlayer = useCallback((playerId: string, market?: StatKey) => go({ view: 'lab', playerId, market }), [go]);

  return <NavCtx.Provider value={{ route, go, openPlayer }}>{children}</NavCtx.Provider>;
}

export const useNav = (): NavState => {
  const v = useContext(NavCtx);
  if (!v) throw new Error('useNav must be used inside <NavProvider>');
  return v;
};
