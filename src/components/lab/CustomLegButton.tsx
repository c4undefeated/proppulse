import { Check, Plus } from 'lucide-react';
import { MARKETS } from '../../data/constants';
import type { GameLog, Player, PropLine, Side, StatKey } from '../../data/types';
import { legId, useSlip } from '../../context/SlipContext';
import { fmtNum, summarize } from '../../lib/analytics';

interface Props {
  player: Player;
  market: StatKey;
  threshold: number;
  side: Side;
  prop: PropLine | undefined;
  logs: GameLog[];
}

/**
 * Adds the Lab's research threshold (e.g. "≥ 5 Pts") to the slip as a custom leg, so its hit chance
 * counts in a parlay even when no sportsbook posts that line. The slip estimates it from the last 20
 * games; the user can type their book's odds there to price it.
 */
export function CustomLegButton({ player, market, threshold, side, prop, logs }: Props) {
  const { legs, add, remove } = useSlip();
  const def = MARKETS[market];
  const sign = side === 'over' ? '≥' : '<';
  const id = legId(player.id, market, side);
  const inSlip = legs.find((l) => l.playerId === player.id && l.market === market);
  const same = inSlip?.custom && inSlip.side === side && inSlip.line === threshold;
  // At the posted line the real prices (below) are the better leg.
  if (prop && threshold === prop.line && !same) {
    return <p className="text-xs text-muted">This is the sportsbook line: add it with a price from the odds below.</p>;
  }
  // Same sample and formula the slip uses for a custom leg without odds.
  const l20 = summarize(logs.slice(0, 20), market, threshold, side, true);
  const est = l20.total ? (l20.hits + 1) / (l20.total + 2) : null;
  const label = `${sign} ${fmtNum(threshold)} ${def.short}`;

  return (
    <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
      {same ? (
        <button type="button" className="pill pill-violet" onClick={() => remove(inSlip.id)} title="Remove from slip">
          <Check size={15} /> {label} in slip
        </button>
      ) : (
        <button
          type="button"
          className="pill pill-volt"
          onClick={() =>
            add(
              { id, playerId: player.id, market, side, line: threshold, odds: null, book: null, custom: true },
              inSlip ? `Replaced ${player.lastName} ${def.short} leg with ${label}` : `${player.lastName} ${label} added`,
            )
          }
        >
          <Plus size={15} /> Add {label} to slip
        </button>
      )}
      <p className="min-w-0 text-xs leading-relaxed text-muted num sm:flex-1">
        Your line — no sportsbook price.
        {est !== null ? ` The slip counts it at about ${Math.round(est * 100)}% (L20 ${l20.hits}/${l20.total}).` : ' No games recorded yet, so it can’t be estimated.'}
        {inSlip && !same ? ' Replaces the leg already in your slip for this stat.' : ''}
      </p>
    </div>
  );
}
