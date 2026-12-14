import { useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useData } from '../context/DataContext';

const THRESHOLD = 72; // px of (damped) pull that triggers a refresh
const MAX = 110;

/** Ignore drags that start in dialogs, sheets, form controls or an inner scroller that isn't at its top. */
const blocked = (target: EventTarget | null): boolean => {
  let el = target instanceof Element ? target : null;
  if (el?.closest('[role="dialog"], [data-no-ptr], input, textarea, select')) return true;
  while (el && el !== document.body) {
    if (el.scrollTop > 0) return true;
    el = el.parentElement;
  }
  return false;
};

/**
 * Native-style pull-to-refresh for touch screens: drag down while the page is at the very top and the
 * data reloads in the background (DataContext.refresh), without blanking the screen. Browser
 * pull-to-refresh / rubber-banding is switched off in CSS (overscroll-behavior), so this is the only one.
 */
export function PullToRefresh() {
  const { refresh } = useData();
  const [pull, setPull] = useState(0);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (!window.matchMedia?.('(pointer: coarse)').matches) return;
    let startX = 0;
    let startY: number | null = null;
    let active = false;
    let dist = 0;
    let armed = false;

    const reset = () => {
      startY = null;
      active = false;
      dist = 0;
      armed = false;
    };
    const onStart = (e: TouchEvent) => {
      if (busyRef.current || e.touches.length !== 1 || window.scrollY > 0 || blocked(e.target)) return reset();
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };
    const onMove = (e: TouchEvent) => {
      if (startY === null) return;
      const dy = e.touches[0].clientY - startY;
      const dx = e.touches[0].clientX - startX;
      if (!active) {
        if (dy > 10 && dy > Math.abs(dx) * 1.5 && window.scrollY <= 0) active = true;
        else if (dy < -4 || Math.abs(dx) > 12) startY = null; // a scroll or a horizontal swipe
        return;
      }
      dist = Math.min(MAX, Math.max(0, dy * 0.5));
      if (dist >= THRESHOLD && !armed) {
        armed = true;
        navigator.vibrate?.(8);
      } else if (dist < THRESHOLD) armed = false;
      setPull(dist);
    };
    const onEnd = () => {
      if (active && dist >= THRESHOLD) {
        busyRef.current = true;
        setBusy(true);
        setPull(THRESHOLD * 0.75);
        const started = Date.now();
        void refresh().finally(() => {
          // Keep the spinner up long enough to read as feedback, even on a fast network.
          window.setTimeout(() => {
            busyRef.current = false;
            setBusy(false);
            setPull(0);
          }, Math.max(0, 450 - (Date.now() - started)));
        });
      } else if (active) setPull(0);
      reset();
    };

    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
    };
  }, [refresh]);

  if (pull === 0 && !busy) return null;
  const progress = Math.min(1, pull / THRESHOLD);
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-[max(env(safe-area-inset-top),8px)] z-[45] flex justify-center"
      style={{ transform: `translateY(${pull - 28}px)`, transition: busy || pull === 0 ? 'transform 220ms cubic-bezier(0.22,1,0.36,1)' : undefined }}
    >
      <span
        className={`grid h-10 w-10 place-items-center rounded-full border bg-elevated/95 shadow-pop backdrop-blur-xl ${progress >= 1 || busy ? 'border-accent/50 text-accent' : 'border-white/10 text-muted'}`}
        style={{ opacity: Math.max(progress, busy ? 1 : 0) }}
      >
        <RefreshCw size={17} className={busy ? 'animate-spin' : ''} style={busy ? undefined : { transform: `rotate(${progress * 270}deg)` }} />
      </span>
    </div>
  );
}
