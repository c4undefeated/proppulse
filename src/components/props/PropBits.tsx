import type { MouseEvent } from 'react';
import { ArrowDownRight, ArrowUpRight, Bookmark, BookmarkCheck, Check, Minus, Plus } from 'lucide-react';
import { BOOKS, MARKETS } from '../../data/constants';
import type { BookKey, Player, PropLine, Side, StatKey } from '../../data/types';
import { useData } from '../../context/DataContext';
import { usePicks } from '../../context/PicksContext';
import { legId, useSlip } from '../../context/SlipContext';
import { fmtNum, fmtOdds, type HitSummary } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { gameStarted } from '../../lib/quality';
import { sideLetter, signed } from '../../lib/format';
import { BookDot } from '../ui/BookBadge';

export function SideTag({ side, line, className }: { side: Side; line: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-sm font-bold num', side === 'over' ? 'bg-accent/[0.14] text-accent' : 'bg-teal/[0.14] text-teal', className)}>
      {sideLetter(side)} {fmtNum(line)}
    </span>
  );
}

/** L5 / L10 / L20 hit-rate chip. Shows "—" for an empty sample instead of 0%. */
export function HitChip({ label, s, className }: { label: string; s: HitSummary; className?: string }) {
  const empty = s.total === 0;
  return (
    <span
      className={cn(
        'inline-flex min-w-[52px] flex-col items-center rounded-2xl px-2 py-1 leading-tight',
        empty ? 'bg-white/[0.04] text-slate-500' : s.rate >= 0.7 ? 'bg-accent/[0.12] text-accent' : s.rate >= 0.5 ? 'bg-white/[0.05] text-text' : 'bg-neg/[0.12] text-neg',
        className,
      )}
      title={empty ? (s.pushes ? `${label}: ${s.pushes} push` : `${label}: no games`) : `${label}: ${s.hits} of ${s.total}${s.pushes ? `, ${s.pushes} push` : ''}`}
    >
      <span className="text-[9px] font-semibold uppercase tracking-wider opacity-70">{label}</span>
      <span className="text-sm font-bold num">{empty ? '—' : `${Math.round(s.rate * 100)}%`}</span>
    </span>
  );
}

export function PriceTag({ book, odds, className }: { book: BookKey; odds: number; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-white/[0.06] py-0.5 pl-0.5 pr-2.5 text-xs font-semibold num', className)} title={`${BOOKS[book].name} ${fmtOdds(odds)}`}>
      <BookDot book={book} className="h-5 min-w-5 text-[8px]" />
      {fmtOdds(odds)}
    </span>
  );
}

export function MoveTag({ prop, className }: { prop: PropLine; className?: string }) {
  const move = prop.line - prop.openLine;
  if (!prop.movement.length) return <span className={cn('text-[11px] text-slate-500', className)}>No history</span>;
  const Icon = move > 0 ? ArrowUpRight : move < 0 ? ArrowDownRight : Minus;
  return (
    <span
      className={cn('inline-flex items-center gap-0.5 whitespace-nowrap text-[11px] font-semibold num', move === 0 ? 'text-slate-500' : move > 0 ? 'text-teal' : 'text-neg', className)}
      title={`Opened ${fmtNum(prop.openLine)} · now ${fmtNum(prop.line)}`}
    >
      <Icon size={12} aria-hidden />
      {move === 0 ? 'Flat' : signed(move)}
    </span>
  );
}

/** Add / in-slip toggle for a prop at a given price. */
export function SlipButton({
  player,
  market,
  side,
  line,
  odds,
  book,
  size = 'icon',
  className,
}: {
  player: Player;
  market: StatKey;
  side: Side;
  line: number;
  odds: number;
  book: BookKey;
  size?: 'icon' | 'pill';
  className?: string;
}) {
  const { legs, add, remove } = useSlip();
  const id = legId(player.id, market, side);
  const inSlip = legs.some((l) => l.id === id && l.book === book);
  const label = `${player.lastName} ${sideLetter(side)} ${fmtNum(line)} ${MARKETS[market].short}`;
  const onClick = (e: MouseEvent) => {
    e.stopPropagation();
    if (inSlip) remove(id);
    else add({ id, playerId: player.id, market, side, line, odds, book }, `${label} added to slip`);
  };
  if (size === 'pill') {
    return (
      <button className={cn('pill pill-sm', inSlip ? 'pill-violet' : 'pill-idle', className)} onClick={onClick} aria-pressed={inSlip}>
        {inSlip ? <Check size={12} /> : <Plus size={12} />} {inSlip ? 'In slip' : 'Slip'}
      </button>
    );
  }
  return (
    <button
      className={cn('icon-btn shrink-0', inSlip && 'border-accent/50 bg-accent/15 text-accent', className)}
      onClick={onClick}
      aria-pressed={inSlip}
      aria-label={inSlip ? `Remove ${label} from slip` : `Add ${label} to slip`}
      title={inSlip ? 'In slip — tap to remove' : 'Add to slip'}
    >
      {inSlip ? <Check size={15} /> : <Plus size={15} />}
    </button>
  );
}

/** Bookmark a prop into My Picks (device-only). */
export function SaveButton({
  player,
  market,
  side,
  line,
  odds,
  book,
  className,
}: {
  player: Player;
  market: StatKey;
  side: Side;
  line: number;
  odds: number | null;
  book: BookKey | null;
  className?: string;
}) {
  const { findOpen, save, remove } = usePicks();
  const { demo } = useData();
  const existing = findOpen(player.id, market, side);
  const label = `${player.lastName} ${sideLetter(side)} ${fmtNum(line)} ${MARKETS[market].short}`;
  return (
    <button
      className={cn('icon-btn shrink-0', existing && 'border-teal/50 bg-teal/15 text-teal', className)}
      aria-pressed={!!existing}
      aria-label={existing ? `Remove ${label} from My Picks` : `Save ${label} to My Picks`}
      title={existing ? 'Saved to My Picks — tap to remove' : 'Save to My Picks'}
      onClick={(e) => {
        e.stopPropagation();
        if (existing) {
          if (existing.status === 'saved') remove(existing.id);
          return;
        }
        const startsAt = player.nextGame.startsAt || null;
        if (!demo && gameStarted(startsAt) && !window.confirm(`${player.name}'s game has started, so lines are closed.\n\nLog this as a historical pick? It is saved but never counted in your record.`)) {
          return;
        }
        save({
          playerId: player.id,
          playerName: player.name,
          sport: player.sport,
          team: player.team,
          opponent: player.nextGame.opponent,
          market,
          side,
          line,
          odds,
          book,
          gameAt: player.nextGame.startsAt || null,
          eventId: player.nextGame.eventId ?? null,
          demo,
        });
      }}
    >
      {existing ? <BookmarkCheck size={15} /> : <Bookmark size={15} />}
    </button>
  );
}
