import { Link2, Plus } from 'lucide-react';
import { MARKETS } from '../../data/constants';
import type { Dataset, Player } from '../../data/types';
import { bestPrice, correlationStats, fmtNum, fmtOdds, fmtPct, type DataIndex } from '../../lib/analytics';
import { legId, useSlip } from '../../context/SlipContext';
import { Bento } from '../ui/Bento';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { useNav } from '../../context/NavContext';

export function CorrelatedStacks({ player, dataset, index }: { player: Player; dataset: Dataset; index: DataIndex }) {
  const { add } = useSlip();
  const { openPlayer } = useNav();
  const pairs = dataset.correlations
    .filter((c) => c.legs.some((l) => l.playerId === player.id))
    .map((c) => correlationStats(index, c))
    .filter((s) => s.paired >= 5) // below 5 decided shared games the co-hit rate is noise
    .filter((s) => s.pair.legs.every((l) => (index.props.get(`${l.playerId}:${l.market}`)?.books.length ?? 0) > 0))
    .sort((a, b) => b.coHitRate - a.coHitRate)
    .slice(0, 3);

  if (!pairs.length) return null;

  return (
    <Bento title="Correlated stacks" subtitle="How often both legs hit in the same game, at current lines (needs 5+ shared games)" icon={<Link2 size={15} />} info="coHit">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {pairs.map((s) => {
          const legs = s.pair.legs.map((l) => {
            const p = index.players.get(l.playerId)!;
            const prop = index.props.get(`${l.playerId}:${l.market}`)!;
            const best = bestPrice(prop, l.side);
            return { leg: l, player: p, prop, best };
          });
          const independent = s.rateA * s.rateB;
          return (
            <article key={s.pair.id} className="bento-inset flex flex-col gap-3 p-4 transition-transform duration-300 hover:scale-[1.01]">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-display text-sm font-semibold text-text">{s.pair.label}</p>
                  <p className="mt-0.5 text-xs text-muted">{s.pair.note}</p>
                </div>
                <span className="shrink-0 rounded-full border border-teal/30 bg-teal/10 px-2.5 py-1 text-center leading-none">
                  <span className="block font-display text-lg font-bold text-teal num">{fmtPct(s.coHitRate)}</span>
                  <span className="text-[9px] font-semibold uppercase tracking-wider text-teal/70">co-hit</span>
                </span>
              </div>

              <div className="space-y-2">
                {legs.map(({ leg, player: p, prop, best }) => (
                  <button
                    key={`${leg.playerId}-${leg.market}`}
                    onClick={() => openPlayer(p.id, leg.market, leg.side)}
                    className="flex w-full items-center gap-2.5 rounded-full bg-white/[0.04] py-1 pl-1 pr-3 text-left transition hover:bg-white/[0.08]"
                  >
                    <PlayerAvatar player={p} size="xs" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      <span className="font-semibold">{p.lastName}</span>{' '}
                      <span className="text-muted">
                        {leg.side === 'over' ? 'O' : 'U'} {fmtNum(prop.line)} {MARKETS[leg.market].short}
                      </span>
                    </span>
                    <span className="text-xs font-semibold text-accent num">{fmtOdds(best.odds)}</span>
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between gap-2 text-xs text-muted">
                <span className="num">
                  {s.coHits}/{s.paired} games{s.shared > s.paired ? ` (+${s.shared - s.paired} push)` : ''} · {(s.lift || 1).toFixed(2)}× lift · {fmtPct(independent)} if independent
                </span>
              </div>
              <button
                className="pill pill-volt w-full"
                onClick={() =>
                  add(
                    legs.map(({ leg, player: p, best }) => ({
                      id: legId(p.id, leg.market, leg.side),
                      playerId: p.id,
                      market: leg.market,
                      side: leg.side,
                      line: best.line,
                      odds: best.odds,
                      book: best.book,
                    })),
                    'Stack added to slip',
                  )
                }
              >
                <Plus size={15} strokeWidth={2.6} /> Stack to Slip
              </button>
            </article>
          );
        })}
      </div>
    </Bento>
  );
}
