import { LEAGUE_META, MARKETS, TEAM_COUNT, ordinal } from '../../data/constants';
import { useNav } from '../../context/NavContext';
import { fmtNum, fmtPct, type PropRow } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { gameTime, oppShort, sideWord } from '../../lib/format';
import { rankText } from '../lab/MatchupMatrix';
import { EdgeRing } from '../ui/EdgeRing';
import { FreshBadge } from '../ui/Freshness';
import { PropWarnings } from '../ui/PropWarnings';
import { MiniBars } from '../ui/MiniBars';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { MoveTag, PriceTag, SaveButton, SlipButton } from './PropBits';

/** Featured-edge card: everything needed to judge a prop at a glance. */
export function PropCard({ r, rank }: { r: PropRow; rank?: number }) {
  const { openPlayer } = useNav();
  const league = LEAGUE_META[r.player.sport];
  const mk = MARKETS[r.prop.market];
  const open = () => openPlayer(r.player.id, r.prop.market, r.side);
  return (
    <article className="bento group flex flex-col gap-3.5 !p-4 transition-colors duration-200 hover:border-white/15 sm:!p-5">
      <div className="flex items-start justify-between gap-3">
        <button className="flex min-w-0 items-center gap-3 text-left" onClick={open} aria-label={`Research ${r.player.name} ${mk.label}`}>
          <PlayerAvatar player={r.player} size="md" />
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
              {rank !== undefined && <span className="text-accent">#{rank}</span>}
              <span>
                {league.emoji} {r.player.sport}
              </span>
              <span className="text-slate-600">·</span>
              <span className="truncate">{r.player.position}</span>
            </span>
            <span className="block truncate font-display text-[17px] font-semibold leading-tight text-text group-hover:underline group-hover:decoration-white/30 group-hover:underline-offset-4">
              {r.player.name}
            </span>
            <span className="block truncate text-xs text-muted">
              {r.player.team} {oppShort(r.player)} · {gameTime(r.player)}
            </span>
          </span>
        </button>
        <EdgeRing score={r.edge?.score ?? null} size="sm" showLabel={false} />
      </div>

      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="font-display text-2xl font-bold leading-none num">
            <span className={r.side === 'over' ? 'text-accent' : 'text-teal'}>{sideWord(r.side)}</span> {fmtNum(r.prop.line)}
          </p>
          <p className="mt-1 truncate text-sm text-muted">{mk.label}</p>
        </div>
        {r.recent.length > 0 && <MiniBars values={r.recent} line={r.prop.line} side={r.side} height={38} />}
      </div>

      <dl className="grid grid-cols-3 gap-1.5 text-center">
        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
          <dt className="text-[10px] text-muted">L10 hit</dt>
          <dd className={cn('text-sm font-bold num', r.l10.total === 0 ? 'text-slate-500' : r.l10.rate >= 0.6 ? 'text-accent' : r.l10.rate < 0.45 ? 'text-neg' : 'text-text')}>
            {r.l10.total ? `${r.l10.hits}/${r.l10.total}` : '—'}
          </dd>
        </div>
        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
          <dt className="text-[10px] text-muted">L20 hit</dt>
          <dd className="text-sm font-bold num">{r.l20.total ? fmtPct(r.l20.rate) : '—'}</dd>
        </div>
        <div className="rounded-2xl bg-white/[0.04] px-1 py-1.5">
          <dt className="text-[10px] text-muted">Matchup</dt>
          <dd className="text-sm font-bold num">
            {r.rank ? <span className={rankText(r.rank, TEAM_COUNT[r.player.sport])}>{ordinal(r.rank)}</span> : <span className="text-slate-500">—</span>}
          </dd>
        </div>
      </dl>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <PriceTag book={r.best.book} odds={r.best.odds} />
          <MoveTag prop={r.prop} />
          <FreshBadge at={r.prop.updatedAt} compact />
          <PropWarnings prop={r.prop} />
        </div>
        <div className="flex items-center gap-1.5">
          <SaveButton player={r.player} market={r.prop.market} side={r.side} line={r.best.line} odds={r.best.odds} book={r.best.book} />
          <SlipButton player={r.player} market={r.prop.market} side={r.side} line={r.best.line} odds={r.best.odds} book={r.best.book} />
        </div>
      </div>
    </article>
  );
}
