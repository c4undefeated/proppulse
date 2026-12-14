import { useEffect, useState } from 'react';
import { Download, Share, SquarePlus, X } from 'lucide-react';
import { isIos, isStandalone } from '../lib/pwa';

/** Chrome / Edge / Samsung Internet install event (not in the DOM typings yet). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const NEVER_KEY = 'pp:install-prompt:never';
const LATER_KEY = 'pp:install-prompt:later';
const SHOW_AFTER_MS = 2500;

const store = {
  get: (s: Storage, k: string) => {
    try {
      return s.getItem(k);
    } catch {
      return null;
    }
  },
  set: (s: Storage, k: string, v: string) => {
    try {
      s.setItem(k, v);
    } catch {
      /* private mode: dismissal lasts for this page only */
    }
  },
};

/** Only Safari can add to the iPhone Home Screen with a working standalone app (not Chrome/Firefox for iOS, nor in-app browsers). */
const iosSafari = () => isIos() && /safari/i.test(navigator.userAgent) && !/crios|fxios|edgios|opios|fban|fbav|instagram|line\//i.test(navigator.userAgent);

/**
 * "Install PropPulse" card, shown only in the browser (never inside the installed app):
 * Android/Chrome get a one-tap Install button via beforeinstallprompt; iPhone Safari gets the
 * Share → Add to Home Screen guide. "Not now" hides it for the session, "Don't show again" for good.
 */
export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [mode, setMode] = useState<'android' | 'ios' | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (isStandalone() || store.get(localStorage, NEVER_KEY) || store.get(sessionStorage, LATER_KEY)) return;
    let timer = 0;
    const show = (m: 'android' | 'ios') => {
      setMode(m);
      timer = window.setTimeout(() => setOpen(true), SHOW_AFTER_MS);
    };
    const onPrompt = (e: Event) => {
      e.preventDefault(); // keep Chrome's mini-infobar away; our card triggers the real prompt
      setDeferred(e as BeforeInstallPromptEvent);
      show('android');
    };
    const onInstalled = () => {
      setOpen(false);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    if (iosSafari()) show('ios');
    // Switched into the installed app (e.g. Chrome's "Open in app"): hide.
    const mq = window.matchMedia?.('(display-mode: standalone)');
    const onMode = () => mq?.matches && setOpen(false);
    mq?.addEventListener?.('change', onMode);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
      mq?.removeEventListener?.('change', onMode);
    };
  }, []);

  if (!open || !mode || isStandalone()) return null;

  const later = () => {
    store.set(sessionStorage, LATER_KEY, '1');
    setOpen(false);
  };
  const never = () => {
    store.set(localStorage, NEVER_KEY, '1');
    setOpen(false);
  };
  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
    setDeferred(null);
    if (outcome === 'accepted') setOpen(false);
    else later();
  };

  return (
    <div className="fixed inset-x-0 bottom-[calc(max(env(safe-area-inset-bottom),12px)+84px)] z-[44] flex justify-center px-3 lg:bottom-6 lg:justify-end lg:px-6">
      <section
        role="dialog"
        aria-label="Install PropPulse"
        className="bento animate-sheet-in w-full max-w-sm border-accent/20 bg-elevated/95 !p-4 shadow-pop"
      >
        <button type="button" onClick={later} aria-label="Not now" className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-white/[0.06] hover:text-text">
          <X size={16} />
        </button>
        <div className="flex items-center gap-3 pr-8">
          <img src="./icons/apple-touch-icon.png" alt="" width={52} height={52} className="h-[52px] w-[52px] shrink-0 rounded-[24%] shadow-volt ring-1 ring-white/10" />
          <div className="min-w-0">
            <p className="font-display text-[15px] font-semibold tracking-tight text-text">Get the PropPulse app</p>
            <p className="text-xs leading-relaxed text-muted">Full-screen, one tap from your Home Screen, and it refreshes itself every time you open it.</p>
          </div>
        </div>

        {mode === 'android' ? (
          <div className="mt-4 flex items-center gap-2">
            <button type="button" className="pill pill-volt flex-1 justify-center" onClick={install} disabled={!deferred}>
              <Download size={15} />
              Install App
            </button>
            <button type="button" className="pill pill-idle" onClick={never}>
              Don't show again
            </button>
          </div>
        ) : (
          <>
            <ol className="mt-4 grid grid-cols-2 gap-2 text-xs">
              <li className="bento-inset flex items-center gap-2.5 p-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-teal/15 text-teal">
                  <Share size={16} />
                </span>
                <span>
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">Step 1</span>
                  Tap <b className="font-semibold text-text">Share</b>
                </span>
              </li>
              <li className="bento-inset flex items-center gap-2.5 p-2.5">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-accent/15 text-accent">
                  <SquarePlus size={16} />
                </span>
                <span>
                  <span className="block text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">Step 2</span>
                  <b className="font-semibold text-text">Add to Home Screen</b>
                </span>
              </li>
            </ol>
            <div className="mt-3 flex items-center justify-between gap-2">
              <p className="text-[11px] text-slate-500">Share is in Safari's toolbar (or under ••• ).</p>
              <button type="button" className="pill pill-idle shrink-0 !py-1.5 text-xs" onClick={never}>
                Don't show again
              </button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
