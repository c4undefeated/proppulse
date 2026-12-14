import { Info } from 'lucide-react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GLOSSARY, type GlossaryTerm } from '../../lib/glossary';
import { cn } from '../../lib/cn';

interface InfoTipProps {
  term?: GlossaryTerm;
  title?: string;
  children?: ReactNode;
  className?: string;
  /** Accessible name for the trigger. */
  label?: string;
}

/**
 * Small ⓘ button that explains a metric. Opens on hover / focus (desktop) and tap (touch).
 * Rendered in a portal with viewport clamping so it never overflows on phones.
 */
export function InfoTip({ term, title, children, className, label }: InfoTipProps) {
  const entry = term ? GLOSSARY[term] : null;
  const heading = title ?? entry?.title ?? '';
  const body = children ?? entry?.body;
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pinned = useRef(false);
  const id = useId();

  const place = useCallback(() => {
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const w = Math.min(288, window.innerWidth - 24);
    const left = Math.min(Math.max(12, r.left + r.width / 2 - w / 2), window.innerWidth - w - 12);
    const above = r.bottom + 180 > window.innerHeight && r.top > 200;
    setPos({ top: above ? r.top - 8 : r.bottom + 8, left, above });
  }, []);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent && e.key !== 'Escape') return;
      if (e.type === 'pointerdown' && btn.current?.contains(e.target as Node)) return;
      pinned.current = false;
      setOpen(false);
    };
    window.addEventListener('keydown', close);
    window.addEventListener('pointerdown', close);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('keydown', close);
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, place]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label ?? `What is ${heading}?`}
        aria-describedby={open ? id : undefined}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          pinned.current = !open;
          setOpen(!open);
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => !pinned.current && setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => !pinned.current && setOpen(false)}
        className={cn(
          'inline-grid h-5 w-5 shrink-0 place-items-center rounded-full text-slate-500 transition-colors hover:text-text focus-visible:text-text',
          // larger invisible hit area for touch
          'relative before:absolute before:-inset-2.5 before:content-[""]',
          className,
        )}
      >
        <Info size={13} strokeWidth={2.2} />
      </button>
      {open &&
        pos &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className="fixed z-[70] w-[min(288px,calc(100vw-24px))] animate-fade-in rounded-2xl border border-white/10 bg-elevated/95 p-3.5 text-left shadow-pop backdrop-blur-xl"
            style={{ top: pos.top, left: pos.left, transform: pos.above ? 'translateY(-100%)' : undefined }}
          >
            {heading && <p className="font-display text-[13px] font-semibold text-text">{heading}</p>}
            <div className="mt-1 text-xs leading-relaxed text-slate-300">{body}</div>
          </div>,
          document.body,
        )}
    </>
  );
}
