import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Side, StatKey } from '../data/types';

export type View = 'home' | 'board' | 'lab' | 'edge' | 'slip' | 'games' | 'players' | 'picks' | 'community' | 'settings';
const VIEWS: View[] = ['home', 'board', 'lab', 'edge', 'slip', 'games', 'players', 'picks', 'community', 'settings'];
/** Routes from earlier versions keep working. */
const ALIASES: Record<string, View> = { leaders: 'board', ev: 'edge', dashboard: 'home' };

export interface Route {
  view: View;
  /** Player Lab selection (kept in memory when visiting other views). */
  playerId?: string;
  market?: StatKey;
  /** Player Lab: the side the prop was opened on (from the Board, a slip leg, …). */
  side?: Side;
  /** View-specific filters from the hash query, e.g. #/board?sport=NFL&market=rec_yds. */
  params: Record<string, string>;
}

/** Where the Player Lab was opened from, for its Back button: that view with its filters. */
export interface Origin {
  view: View;
  params: Record<string, string>;
}

// Hash routing (#/lab?player=chase&market=rec_yds) works on any static host without rewrites.
const parse = (hash: string): Route => {
  const [path, query = ''] = hash.replace(/^#\/?/, '').split('?');
  const view: View = VIEWS.includes(path as View) ? (path as View) : (ALIASES[path] ?? 'home');
  const q = new URLSearchParams(query);
  const params: Record<string, string> = {};
  q.forEach((v, k) => {
    if (k !== 'player' && k !== 'market' && !(view === 'lab' && k === 'side')) params[k] = v;
  });
  const side = q.get('side');
  if (view !== 'lab' && q.get('market')) params.market = q.get('market')!;
  return {
    view,
    playerId: view === 'lab' ? (q.get('player') ?? undefined) : undefined,
    market: view === 'lab' ? ((q.get('market') as StatKey) ?? undefined) : undefined,
    side: view === 'lab' && (side === 'over' || side === 'under') ? side : undefined,
    params,
  };
};

const serialize = (r: Route): string => {
  const q = new URLSearchParams();
  if (r.view === 'lab') {
    if (r.playerId) q.set('player', r.playerId);
    if (r.market) q.set('market', r.market);
    if (r.side) q.set('side', r.side);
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
  side?: Side;
  params?: Record<string, string>;
}

interface NavState {
  route: Route;
  go: (r: GoArgs) => void;
  openPlayer: (playerId: string, market?: StatKey, side?: Side) => void;
  /** The view (and its filters) the Player Lab was opened from; null when opened directly. */
  origin: Origin | null;
  /** Back to `origin` exactly as it was left: same filters, same scroll position. */
  backToOrigin: () => void;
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

/** Kept for the session, so the Lab's Back button survives a reload or the app being reopened. */
const ORIGIN_KEY = 'pp:lab-origin';
const readOrigin = (): Origin | null => {
  try {
    const o = JSON.parse(sessionStorage.getItem(ORIGIN_KEY) ?? 'null') as Origin | null;
    return o && VIEWS.includes(o.view) && o.view !== 'lab' ? { view: o.view, params: o.params ?? {} } : null;
  } catch {
    return null;
  }
};
const writeOrigin = (o: Origin | null) => {
  try {
    if (o) sessionStorage.setItem(ORIGIN_KEY, JSON.stringify(o));
    else sessionStorage.removeItem(ORIGIN_KEY);
  } catch {
    // private mode: the button still works until a reload
  }
};

export function NavProvider({ children }: { children: ReactNode }) {
  const [route, setRoute] = useState<Route>(() => parse(window.location.hash));
  const [origin, setOriginState] = useState<Origin | null>(() => (parse(window.location.hash).view === 'lab' ? readOrigin() : null));
  const setOrigin = useCallback((o: Origin | null) => {
    setOriginState(o);
    writeOrigin(o);
  }, []);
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
      const prev = routeRef.current;
      const next = parse(window.location.hash);
      if (next.view === 'lab' && prev.view !== 'lab') setOrigin({ view: prev.view, params: prev.params });
      // Remember the Lab selection while browsing other views.
      setRoute(next.view === 'lab' ? next : { ...next, playerId: prev.playerId, market: prev.market, side: prev.side });
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener('popstate', onHash);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('popstate', onHash);
    };
  }, [setOrigin]);

  const go = useCallback(
    (r: GoArgs) => {
      const prev = routeRef.current;
      const sameView = prev.view === r.view;
      positions.set(window.location.hash, window.scrollY);
      if (r.view === 'lab' && prev.view !== 'lab') setOrigin({ view: prev.view, params: prev.params });
      const next: Route =
        r.view === 'lab'
          ? {
              view: 'lab',
              playerId: r.playerId ?? prev.playerId,
              market: r.market ?? (r.playerId ? undefined : prev.market),
              // A side only goes with the prop it was chosen for.
              side: r.side ?? (r.playerId || r.market ? undefined : prev.side),
              params: {},
            }
          : { view: r.view, playerId: prev.playerId, market: prev.market, side: prev.side, params: r.params ?? {} };
      const hash = serialize(next);
      if (window.location.hash !== hash) window.history.pushState(null, '', hash);
      handled.current = hash;
      setRoute(next);
      scrollTop(sameView);
    },
    [setOrigin],
  );

  const backToOrigin = useCallback(() => {
    const o = origin;
    if (!o) return;
    const prev = routeRef.current;
    positions.set(window.location.hash, window.scrollY);
    const next: Route = { view: o.view, playerId: prev.playerId, market: prev.market, side: prev.side, params: o.params };
    const hash = serialize(next);
    restoreTo.current = positions.get(hash) ?? 0;
    if (window.location.hash !== hash) window.history.pushState(null, '', hash);
    handled.current = hash;
    setRoute(next);
  }, [origin]);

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

  const openPlayer = useCallback((playerId: string, market?: StatKey, side?: Side) => go({ view: 'lab', playerId, market, side }), [go]);

  return <NavCtx.Provider value={{ route, go, openPlayer, origin, backToOrigin, setParams }}>{children}</NavCtx.Provider>;
}

export const useNav = (): NavState => {
  const v = useContext(NavCtx);
  if (!v) throw new Error('useNav must be used inside <NavProvider>');
  return v;
};
