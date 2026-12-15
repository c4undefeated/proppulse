import { BOOKS } from '../../data/constants';
import type { BookKey } from '../../data/types';
import { cn } from '../../lib/cn';

const BOOK_TINT: Record<BookKey, string> = {
  fanduel: '#1493FF',
  draftkings: '#53D337',
  betmgm: '#C5A572',
  fanatics: '#E4002B',
  caesars: '#9FB4C7',
  bet365: '#FFDF1B',
  pinnacle: '#F2F2F2',
};

export function BookDot({ book, className }: { book: BookKey; className?: string }) {
  return (
    <span
      className={cn('inline-grid h-6 min-w-6 place-items-center rounded-full px-1 text-[9px] font-bold tracking-tight text-ink', className)}
      style={{ background: BOOK_TINT[book] }}
      title={BOOKS[book].name}
    >
      {BOOKS[book].abbr}
    </span>
  );
}
