import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { StatKey } from '../data/types';

export type View = 'home' | 'board' | 'lab' | 'edge' | 'slip' | 'games' | 'players' | 'picks';
const VIEWS: View[] = ['home', 'board', 'lab', 'edge', 'slip', 'games', 'players', 'picks'];
/** Routes from earlier versions keep working. */
const ALIASES: Record<string, View> = { leaders: 'board', ev: 'edge', dashboard: 'home' };

export interface Route {
  view: View;
  /** Player Lab selection (kept in memory when visiting other views). */
  playerId?: string;
  market?: StatKey;
  /** View-specific filters from the hash query, e.g. #/board?sport=NFL&market=rec_yds. */
  params: Record<string, string>;
}

// Hash routing (#/lab?player=chase&market=rec_yds) works on any static host without rewrites.
const parse = (hash: string): Route => {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const view: View = VIEWS.includes(path as View) ? (path as View) : (ALIASES[path] ?? 'home');
  const q = new URLSearchParams(query);
  const params: Record<string, string> = {};
  q.forEach((v, k) => {
    if (k !== 'player' && k !== 'market') params[k] = v;
  });
  if (view !== 'lab' && q.get('market')) params.market = q.get('market')!;
  return {
    view,
    playerId: view === 'lab' ? (q.get('player') ?? undefined) : undefined,
    market: view === 'lab' ? ((q.get('market') as StatKey) ?? undefined) : undefined,
    params,
  };
};

const serialize = (r: Route): string => {
  const q = new URLSearchParams();
  if (r.view === 'lab') {
    if (r.playerId) q.set('player', r.playerId);
    if (r.market) q.set('market', r.market);
  }
  Object.entries(r.params).forEach(([k, v]) => v && q.set(k, v));
  const qs = q.toString();
  // The signed-in home screen lives at #/dashboard (Whop's post-checkout redirect target).
  return `#/${r.view === 'home' ? 'dashboard' : r.view}${qs ? `?${qs}` : ''}`;
};

interface GoArgs {
  view: View;
  playerId?: string;
  market?: StatKey;
  params?: Record<string, string>;
}

interface NavState {
  route: Route;
  go: (r: GoArgs) => void;
  openPlayer: (playerId: string, market?: StatKey) => void;
  /** Replace the current view's filters in the URL without adding history entries. */
  setParams: (params: Record<string, string>) => void;
}

const NavCtx = createContext<NavState | null>(null);

/** Same screen (e.g. another player in the Lab): glide up. New screen: start at the top, like a native push. */
const scrollTop = (sameView: boolean) => {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: sameView && !reduce ? 'smooth' : 'auto' });
};

/** Last scroll position per URL hash, so Back / the edge-swipe gesture returns to where you were. */
const positions = new Map<string, number>();

export function NavProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  const routeRef = useRef(route);
  routeRef.current = route;
  const restoreTo = useRef<number | null>(null);
  /** Back fires both popstate and hashchange: handle each URL once. */
  const handled = useRef(window.location.hash);

  useEffect(() => {
    if ('scrollRestoration' in window.history) window.history.scrollRestoration = 'manual';
    let frame = 0;
    const onScroll = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        positions.set(window.location.hash, window.scrollY);
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.cancelAnimationFrame(frame);
    };
  }, []);

  // Back / forward: put the page back where it was once the restored screen has rendered.
  useLayoutEffect(() => {
    const y = restoreTo.current;
    if (y === null) return;
    restoreTo.current = null;
    window.scrollTo({ top: y, behavior: 'auto' });
    // Charts and lists can settle a frame later; retry once if the page was still too short.
    if (Math.abs(window.scrollY - y) > 2) window.requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
  }, [route]);

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash === handled.current) return;
      handled.current = window.location.hash;
      // Read the target position now: shrinking content would otherwise clamp and overwrite it.
      restoreTo.current = positions.get(window.location.hash) ?? 0;
      setRoute((prev) => {
        const next = parse(window.location.hash);
        // Remember the Lab selection while browsing other views.
        return next.view === 'lab' ? next : { ...next, playerId: prev.playerId, market: prev.market };
      });
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, []);

  const go = useCallback((r: GoArgs) => {
    const sameView = routeRef.current.view === r.view;
    positions.set(window.location.hash, window.scrollY);
    setRoute((prev) => {
      const next: Route =
        r.view === 'lab'
          ? { view: 'lab', playerId: r.playerId ?? prev.playerId, market: r.market ?? (r.playerId ? undefined : prev.market), params: {} }
          : { view: r.view, playerId: prev.playerId, market: prev.market, params: r.params ?? {} };
      const hash = serialize(next);
      if (window.location.hash !== hash) window.history.pushState(null, '', hash);
      handled.current = hash;
      return next;
    });
    scrollTop(sameView);
  }, []);

  const setParams = useCallback((params: Record<string, string>) => {
    setRoute((prev) => {
      const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== '' && v !== undefined));
      const next = { ...prev, params: clean };
      const hash = serialize(next);
      if (window.location.hash !== hash) window.history.replaceState(null, '', hash);
      handled.current = hash;
      return next;
    });
  }, []);

  const openPlayer = useCallback((playerId: string, market?: StatKey) => go({ view: 'lab', playerId, market }), [go]);

  return <NavCtx.Provider value={{ route, go, openPlayer, setParams }}>{children}</NavCtx.Provider>;
}

export const useNav = (): NavState => {
  const v = useContext(NavCtx);
  if (!v) throw new Error('useNav must be used inside <NavProvider>');
  return v;
};
