import { ArrowRightLeft, Check, ChevronDown, FlaskConical, MoreHorizontal, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { BOOKS, LEAGUE_META, MARKETS } from '../../data/constants';
import type { LegResult, NewParlayLeg, Parlay, ParlayLeg } from '../../data/types';
import { useData } from '../../context/DataContext';
import { useNav } from '../../context/NavContext';
import { useParlays, type ParlayActionResult } from '../../context/ParlaysContext';
import { americanToDecimal, decimalToAmerican, fmtNum, fmtOdds } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { sideLetter } from '../../lib/format';
import { isSettled, RESULT_LABEL, STATUS_LABEL, STATUS_TONE } from '../../lib/parlays';
import { PlayerAvatar } from '../ui/PlayerAvatar';
import { LegPicker } from './LegPicker';

const RESULT_TONE: Record<LegResult, string> = {
  pending: 'text-slate-400',
  won: 'text-pos',
  lost: 'text-neg',
  push: 'text-slate-400',
  void: 'text-slate-500',
};

/** Combined American odds of the legs still in play (void / push legs drop out); null if one is unpriced. */
const combinedOdds = (legs: ParlayLeg[]): number | null => {
  const live = legs.filter((l) => l.result !== 'void' && l.result !== 'push');
  if (!live.length || live.some((l) => l.odds === null)) return null;
  return decimalToAmerican(live.reduce((acc, l) => acc * americanToDecimal(l.odds!), 1));
};

const gameLine = (g: NonNullable<ParlayLeg['game']>) => {
  const score = g.homeScore !== null && g.awayScore !== null ? `${g.homeTeam} ${g.homeScore}–${g.awayScore} ${g.awayTeam}` : `${g.homeTeam} vs ${g.awayTeam}`;
  if (g.status === 'final') return `Final · ${score}`;
  if (g.status === 'in_progress') return `Live · ${score}`;
  if (g.status === 'postponed' || g.status === 'cancelled') return `${g.status[0].toUpperCase()}${g.status.slice(1)} · ${g.homeTeam} vs ${g.awayTeam}`;
  return score;
};

/**
 * Ask before adding the same open prop to a second parlay, and before logging a leg whose game
 * has already started (the server refuses it unless it is logged as a historical pick, which is
 * kept but never counted in the record).
 */
export async function withDuplicateCheck(attempt: (allow: boolean, historical: boolean) => Promise<ParlayActionResult>): Promise<ParlayActionResult> {
  let allow = false;
  let historical = false;
  for (;;) {
    const r = await attempt(allow, historical);
    if (r.ok) return r;
    if (r.code === 'duplicate' && !allow) {
      if (!window.confirm(`${r.error}. Add it to this parlay as well?`)) return { ok: false };
      allow = true;
    } else if (r.code === 'late' && !historical) {
      if (!window.confirm(`${r.error}\n\nLog it as a historical pick? It is saved but never counted in your record.`)) return { ok: false };
      historical = true;
    } else return r;
  }
}

export function ParlayCard({ parlay, editable, defaultOpen = true }: { parlay: Parlay; editable?: boolean; defaultOpen?: boolean }) {
  const { parlays, rename, remove, addLeg, busy } = useParlays();
  const [open, setOpen] = useState(defaultOpen);
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState(parlay.name);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const settled = isSettled(parlay.status);
  const odds = combinedOdds(parlay.legs);
  const others = parlays.filter((p) => p.id !== parlay.id && !isSettled(p.status));
  const pct = parlay.legsTotal ? (parlay.legsResolved / parlay.legsTotal) * 100 : 0;

  const saveName = async () => {
    const n = name.trim();
    if (!n || n === parlay.name) {
      setEditingName(false);
      setName(parlay.name);
      return;
    }
    const r = await rename(parlay.id, n);
    if (r.ok) setEditingName(false);
    else setError(r.error ?? null);
  };

  const onAdd = async (leg: NewParlayLeg) => {
    const r = await withDuplicateCheck((allow, historical) => addLeg(parlay.id, leg, allow, historical));
    setError(r.ok ? null : (r.error ?? null));
    return r.ok;
  };

  return (
    <article className="bento-inset overflow-hidden p-0" data-parlay={parlay.name} data-status={parlay.status}>
      <header className="flex items-start gap-2 p-3.5 pb-3">
        <div className="min-w-0 flex-1">
          {editingName ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                void saveName();
              }}
            >
              <input
                autoFocus
                className="field min-w-0 flex-1 py-1.5 font-display text-base font-bold"
                value={name}
                maxLength={40}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Escape' && (setEditingName(false), setName(parlay.name))}
                aria-label="Parlay name"
              />
              <button className="icon-btn h-8 w-8 shrink-0 text-accent" type="submit" aria-label="Save name" disabled={busy}>
                <Check size={14} />
              </button>
            </form>
          ) : (
            <button className="flex max-w-full items-center gap-1.5 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
              <h3 className="truncate font-display text-base font-bold tracking-tight">{parlay.name}</h3>
              <ChevronDown size={15} className={cn('shrink-0 text-muted transition', !open && '-rotate-90')} />
            </button>
          )}
          <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted num">
            <span>
              {parlay.legsTotal} leg{parlay.legsTotal === 1 ? '' : 's'}
            </span>
            {odds !== null && <span className="font-semibold text-slate-300">{fmtOdds(odds)}</span>}
            {parlay.legsTotal > 0 && (
              <span data-progress>
                {parlay.legsResolved}/{parlay.legsTotal} resolved
              </span>
            )}
            {parlay.demo && (
              <span className="inline-flex items-center gap-0.5 text-warn" title="Has a leg priced from simulated demo data: never settled from a box score or counted in your record">
                <FlaskConical size={10} /> demo
              </span>
            )}
          </p>
        </div>
        <span className={cn('shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide', STATUS_TONE[parlay.status])} data-parlay-status>
          {STATUS_LABEL[parlay.status]}
        </span>
        {editable && !editingName && (
          <span className="flex shrink-0 gap-1">
            <button className="icon-btn h-8 w-8" onClick={() => setEditingName(true)} aria-label={`Rename ${parlay.name}`}>
              <Pencil size={13} />
            </button>
            <button
              className="icon-btn h-8 w-8 hover:text-neg"
              onClick={() => {
                if (window.confirm(`Delete "${parlay.name}" and its ${parlay.legsTotal} leg${parlay.legsTotal === 1 ? '' : 's'}?${settled ? ' It will also leave your parlay record.' : ''}`)) void remove(parlay.id);
              }}
              aria-label={`Delete ${parlay.name}`}
            >
              <Trash2 size={13} />
            </button>
          </span>
        )}
      </header>
      <div className="h-1 bg-white/[0.05]" aria-hidden>
        <div
          className={cn('h-full transition-[width] duration-500', parlay.status === 'lost' ? 'bg-neg' : parlay.status === 'won' ? 'bg-pos' : 'bg-teal')}
          style={{ width: `${settled ? 100 : pct}%` }}
        />
      </div>

      {open && (
        <div className="space-y-2 p-3">
          {parlay.legs.length ? (
            <ul className="space-y-2">
              {parlay.legs.map((l) => (
                <LegRow key={l.id} leg={l} parlay={parlay} moveTargets={others} onError={setError} editable={!!editable} />
              ))}
            </ul>
          ) : (
            <p className="rounded-2xl border border-dashed border-white/10 p-3 text-center text-xs text-muted">No legs yet. Add a player's prop to start this parlay.</p>
          )}
          {error && (
            <p className="flex items-start justify-between gap-2 rounded-2xl bg-neg/10 px-3 py-2 text-xs text-neg" role="alert">
              {error}
              <button onClick={() => setError(null)} aria-label="Dismiss">
                <X size={12} />
              </button>
            </p>
          )}
          {editable &&
            !settled &&
            (adding ? (
              <LegPicker onAdd={onAdd} onDone={() => setAdding(false)} />
            ) : (
              <button className="pill pill-sm pill-idle w-full border-dashed" onClick={() => setAdding(true)} disabled={parlay.legsTotal >= 15} data-open-picker>
                <Plus size={13} /> Add leg
              </button>
            ))}
        </div>
      )}
    </article>
  );
}

function LegRow({ leg, parlay, moveTargets, onError, editable }: { leg: ParlayLeg; parlay: Parlay; moveTargets: Parlay[]; onError: (e: string | null) => void; editable: boolean }) {
  const { index } = useData();
  const { openPlayer } = useNav();
  const { removeLeg, moveLeg, setLegResult, busy } = useParlays();
  const [menu, setMenu] = useState(false);
  const player = index.players.get(leg.playerId);
  const mk = MARKETS[leg.market];
  const settled = isSettled(parlay.status);
  const sideText = leg.custom ? (leg.side === 'over' ? '≥' : '<') : sideLetter(leg.side);
  const initials = leg.playerName
    .split(' ')
    .map((w) => w[0])
    .slice(0, 2)
    .join('');
  const done = leg.result !== 'pending';
  const pct = leg.result === 'won' || leg.result === 'lost' ? 100 : leg.value === null ? 0 : Math.min(100, (leg.value / Math.max(leg.line, 0.5)) * 100);
  const act = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    onError(r.ok ? null : (r.error ?? null));
    if (r.ok) setMenu(false);
  };

  return (
    <li className="rounded-[20px] bg-white/[0.03] p-2.5" data-leg={leg.playerName} data-result={leg.result}>
      <div className="flex items-center gap-2.5">
        <button className="shrink-0" onClick={() => player && openPlayer(player.id, leg.market, leg.side)} disabled={!player} aria-label={player ? `Open ${leg.playerName} in Player Lab` : undefined}>
          {player ? (
            <PlayerAvatar player={player} size="sm" />
          ) : (
            <span className="grid h-9 w-9 place-items-center rounded-full bg-white/[0.08] font-display text-xs font-bold" aria-hidden>
              {initials}
            </span>
          )}
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold leading-tight">{leg.playerName}</p>
          <p className="truncate text-xs text-muted">
            <span className={cn('font-semibold', leg.side === 'over' ? 'text-accent' : 'text-teal')}>
              {sideText} {fmtNum(leg.line)}
            </span>{' '}
            {mk?.short ?? leg.market}
            {leg.odds !== null && <span className="num"> · {fmtOdds(leg.odds)}{leg.book ? ` ${BOOKS[leg.book]?.abbr ?? ''}` : ''}</span>}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className={cn('text-xs font-bold', RESULT_TONE[leg.result])} data-leg-result>
            {done || leg.value === null ? RESULT_LABEL[leg.result] : 'Live'}
          </p>
          {leg.value !== null && (
            <p className="text-[11px] text-muted num">
              {fmtNum(leg.value)} / {fmtNum(leg.line)}
            </p>
          )}
        </div>
        <button className={cn('icon-btn h-8 w-8 shrink-0', menu && 'text-accent')} onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label={`Edit leg ${leg.playerName}`}>
          <MoreHorizontal size={14} />
        </button>
      </div>
      {(leg.value !== null || done) && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]" aria-hidden>
          <div
            className={cn('h-full rounded-full', leg.result === 'won' ? 'bg-pos' : leg.result === 'lost' ? 'bg-neg' : done ? 'bg-slate-500' : 'bg-teal')}
            style={{ width: `${done && leg.result !== 'won' && leg.result !== 'lost' ? 100 : pct}%` }}
          />
        </div>
      )}
      <p className="mt-1.5 truncate text-[11px] text-slate-500">
        {leg.game ? gameLine(leg.game) : `${LEAGUE_META[leg.sport]?.emoji ?? ''} ${leg.team}${leg.opponent ? ` vs ${leg.opponent}` : ''}${leg.startsAt ? ` · ${new Date(leg.startsAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}`}
        {leg.resultSource === 'manual' && ' · set by you'}
        {leg.resultSource === 'auto' && (leg.settleBasis === 'game_log' ? ' · from the game log' : ' · from the box score')}
        {leg.result === 'pending' && leg.settleNote === 'awaiting_box_score' && ' · awaiting the final box score'}
        {leg.late && ' · logged after the start (not in your record)'}
      </p>

      {menu && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] pt-2">
          <label className="sr-only" htmlFor={`res-${leg.id}`}>
            Result
          </label>
          <select
            id={`res-${leg.id}`}
            className={cn('field w-auto py-1.5 pl-3 text-xs font-semibold', RESULT_TONE[leg.result])}
            value={leg.result}
            disabled={busy}
            onChange={(e) => void act(setLegResult(leg.id, e.target.value as LegResult))}
            title="Set the result by hand (kept even when the box score disagrees). Pending hands it back to the box score."
          >
            {(Object.keys(RESULT_LABEL) as LegResult[]).map((r) => (
              <option key={r} value={r}>
                {r === 'pending' ? 'Pending (auto)' : RESULT_LABEL[r]}
              </option>
            ))}
          </select>
          {editable && !settled && moveTargets.length > 0 && (
            <label className="inline-flex items-center gap-1 rounded-full bg-white/[0.05] py-0.5 pl-2.5 text-xs">
              <ArrowRightLeft size={12} className="text-muted" aria-hidden />
              <select
                className="cursor-pointer bg-transparent py-1 pr-2 text-xs text-text outline-none"
                value=""
                disabled={busy}
                onChange={(e) => e.target.value && void act(moveLeg(leg.id, Number(e.target.value)))}
                aria-label={`Move ${leg.playerName} to another parlay`}
              >
                <option value="">Move to…</option>
                {moveTargets.map((p) => (
                  <option key={p.id} value={p.id} className="bg-surface">
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {editable && !settled && (
            <button className="pill pill-sm pill-idle hover:text-neg" disabled={busy} onClick={() => void act(removeLeg(leg.id))}>
              <Trash2 size={12} /> Remove
            </button>
          )}
          {leg.demo && <span className="text-[11px] text-warn">Demo price: never settled automatically</span>}
        </div>
      )}
    </li>
  );
}
