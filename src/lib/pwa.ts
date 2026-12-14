/** PWA helpers: standalone detection and the service-worker update handshake. */

/** True when running from the Home Screen (iOS `navigator.standalone`, or display-mode standalone elsewhere). */
export const isStandalone = (): boolean =>
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)').matches ||
    window.matchMedia?.('(display-mode: fullscreen)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true);

/** iPhone / iPad Safari (iPadOS reports itself as a Mac with touch). */
export const isIos = (): boolean =>
  /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

// ------------------------------------------------------------------ service-worker updates

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const updateReady = (): boolean => waiting !== null;

export const onUpdateReady = (l: () => void): (() => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** Activate the waiting worker; the page reloads once it takes control (see registerServiceWorker). */
export const applyUpdate = (): void => {
  if (waiting) waiting.postMessage({ type: 'SKIP_WAITING' });
  else window.location.reload();
};

const track = (sw: ServiceWorker | null) => {
  if (!sw) return;
  const ready = () => {
    // Only an *update* needs the toast: with no controller this is the first install.
    if (sw.state === 'installed' && navigator.serviceWorker.controller) {
      waiting = sw;
      emit();
    }
  };
  ready();
  sw.addEventListener('statechange', ready);
};

/**
 * Register sw.js, surface waiting updates, re-check for a new deploy whenever the app comes back to
 * the foreground (and every 30 min while open), and reload once the new worker takes control.
 */
export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // First install claims the page too: no reload needed then.
    if (!hadController || reloading) return;
    reloading = true;
    window.location.reload();
  });

  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        track(reg.waiting);
        reg.addEventListener('updatefound', () => track(reg.installing));
        let last = Date.now();
        const check = () => {
          if (Date.now() - last < 60_000) return;
          last = Date.now();
          reg.update().catch(() => undefined);
        };
        document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && check());
        window.addEventListener('pageshow', check);
        window.setInterval(check, 30 * 60_000);
      })
      .catch(() => {
        /* non-fatal: the app works without it */
      });
  });
}
