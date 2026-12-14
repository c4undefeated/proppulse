import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

interface SearchState {
  open: boolean;
  /** Text to seed the palette input with when it opens (e.g. the key typed into the header pill). */
  seed: string;
  openSearch: (seed?: string) => void;
  closeSearch: () => void;
  /** "⌘K" on Apple platforms, "Ctrl K" elsewhere. */
  shortcut: string;
}

const SearchCtx = createContext<SearchState | null>(null);

const isTypingTarget = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
};

export function SearchProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [seed, setSeed] = useState('');

  const openSearch = useCallback((s = '') => {
    setSeed(s);
    setOpen(true);
  }, []);
  const closeSearch = useCallback(() => setOpen(false), []);

  // Global shortcuts: ⌘K / Ctrl+K toggles, "/" opens when the user isn't typing somewhere else.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSeed('');
        setOpen((o) => !o);
        return;
      }
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey && !isTypingTarget(e.target)) {
        e.preventDefault();
        setSeed('');
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const shortcut = useMemo(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform ?? '';
    return /mac|iphone|ipad|ipod/i.test(platform) ? '⌘K' : 'Ctrl K';
  }, []);

  return <SearchCtx.Provider value={{ open, seed, openSearch, closeSearch, shortcut }}>{children}</SearchCtx.Provider>;
}

export const useSearch = (): SearchState => {
  const v = useContext(SearchCtx);
  if (!v) throw new Error('useSearch must be used inside <SearchProvider>');
  return v;
};
