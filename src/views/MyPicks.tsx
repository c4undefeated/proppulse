import { BookmarkCheck, Download, FlaskConical, Layers3, Lock, MoreHorizontal, NotebookPen, RefreshCw, Trash2, Upload } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { BOOKS, LEAGUE_META, MARKETS } from '../data/constants';
import type { PickRecord, Sport, StatKey } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { usePicks } from '../context/PicksContext';
import { americanToDecimal, bestPriceOrNull, fmtNum, fmtOdds, fmtPct } from '../lib/analytics';
import { cn } from '../lib/cn';
import { sideLetter } from '../lib/format';
import { Bento } from '../components/ui/Bento';
import { EmptyState } from '../components/ui/EmptyState';
import { LiveLegStatus } from '../components/LiveLegStatus';
import { InjuryWarning } from '../components/InjuryTag';
import { PillGroup } from '../components/ui/Pill';
import { ParlayCard, withDuplicateCheck } from '../components/parlays/ParlayCard';
import { useParlays } from '../context/ParlaysContext';
import type { NewParlayLeg, Parlay } from '../data/types';

type Tab = 'open' | 'settled' | 'all';

const STATUS_LABEL: Record<PickRecord['status'], string> = { saved: 'Saved', pending: 'Pending', won: 'Won', lost: 'Lost', push: 'Push', void: 'Void' };
const STATUS_STYLE: Record<PickRecord['status'], string> = {
  saved: 'text-slate-300',
  pending: 'text-teal',
  won: 'text-pos',
  lost: 'text-neg',
  push: 'text-slate-400',
  void: 'text-slate-500',
};

/** Profit in units for a settled pick (stake defaults to 1u). Null when the price is unknown. */
const profit = (p: PickRecord): number | null => {
  const stake = p.stake ?? 1;
  if (p.status === 'lost') return -stake;
  if (p.status === 'push' || p.status === 'void') return 0;
  if (p.status === 'won') return p.odds === null ? null : stake * (americanToDecimal(p.odds) - 1);
  return null;
};

interface Record_ {
  won: number;
  lost: number;
  push: number;
  units: number;
  risked: number;
}

const tally = (list: PickRecord[]): Record_ => {
  const r: Record_ = { won: 0, lost: 0, push: 0, units: 0, risked: 0 };
  list.forEach((p) => {
    if (p.status === 'won') r.won++;
    if (p.status === 'lost') r.lost++;
    if (p.status === 'push') r.push++;
    const pr = profit(p);
    if (pr !== null && (p.status === 'won' || p.status === 'lost')) {
      r.units += pr;
      r.risked += p.stake ?? 1;
    }
  });
  return r;
};

const winRate = (r: Record_) => (r.won + r.lost ? r.won / (r.won + r.lost) : null);

function Breakdown({ title, rows }: { title: string; rows: { label: string; r: Record_ }[] }) {
  return (
    <div className="bento-inset p-4">
      <p className="eyebrow mb-2">{title}</p>
      {rows.length ? (
        <table className="selectable w-full text-sm">
          <thead>
            <tr className="text-left text-[11px] text-muted">
              <th scope="col" className="pb-1 font-medium">&nbsp;</th>
              <th scope="col" className="pb-1 text-right font-medium">W-L-P</th>
              <th scope="col" className="pb-1 text-right font-medium">Win %</th>
              <th scope="col" className="pb-1 text-right font-medium">Units</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ label, r }) => {
              const wr = winRate(r);
              return (
                <tr key={label} className="border-t border-white/[0.05]">
                  <td className="py-1.5 pr-2">{label}</td>
                  <td className="py-1.5 text-right num">
                    {r.won}-{r.lost}-{r.push}
                  </td>
                  <td className="py-1.5 text-right num">{wr === null ? '—' : fmtPct(wr)}</td>
                  <td className={cn('py-1.5 text-right font-semibold num', r.units > 0 ? 'text-pos' : r.units < 0 ? 'text-neg' : 'text-muted')}>
                    {r.units > 0 ? '+' : ''}
                    {r.units.toFixed(2)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p className="text-sm text-muted">Settle a pick to see this breakdown.</p>
      )}
    </div>
  );
}

function PickRow({ p, select }: { p: PickRecord; select?: { checked: boolean; onToggle: () => void } }) {
  const { update, remove } = usePicks();
  const { index } = useData();
  const { openPlayer } = useNav();
  const [open, setOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(!!p.note);
  const prop = index.props.get(`${p.playerId}:${p.market}`);
  const now = bestPriceOrNull(prop, p.side);
  const known = index.players.has(p.playerId);
  const pr = profit(p);
  const mk = MARKETS[p.market as StatKey];
  const isOpen = p.status === 'saved' || p.status === 'pending';
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

  return (
    <li className={cn('bento-inset p-3.5', select?.checked && 'ring-1 ring-accent/70')} data-pick={p.playerName}>
      <div className="flex items-start gap-2">
        {select && (
          <input
            type="checkbox"
            className="mt-1 h-5 w-5 shrink-0 accent-[#A3F76B]"
            checked={select.checked}
            onChange={select.onToggle}
            aria-label={`Include ${p.playerName} in the parlay`}
          />
        )}
        <div className="min-w-0 flex-1">
          <button
            className={cn('block max-w-full text-left text-sm font-semibold leading-snug', known && 'hover:underline hover:decoration-white/30 hover:underline-offset-4')}
            onClick={() => known && openPlayer(p.playerId, p.market, p.side)}
            disabled={!known}
          >
            {p.playerName}
          </button>
          <p className="truncate text-xs text-muted">
            <span className={p.side === 'over' ? 'font-semibold text-accent' : 'font-semibold text-teal'}>
              {sideLetter(p.side)} {fmtNum(p.line)}
            </span>{' '}
            {mk?.short ?? p.market} · {LEAGUE_META[p.sport]?.emoji} {p.team} vs {p.opponent}
            {p.demo && <span className="text-warn"> · demo</span>}
          </p>
        </div>
        {!isOpen && (
          <span className={cn('shrink-0 pt-0.5 text-sm font-bold num', pr === null ? STATUS_STYLE[p.status] : pr > 0 ? 'text-pos' : pr < 0 ? 'text-neg' : 'text-muted')}>
            {pr === null ? STATUS_LABEL[p.status] : `${pr > 0 ? '+' : ''}${pr.toFixed(2)}u`}
          </span>
        )}
        <button className={cn('icon-btn h-8 w-8 shrink-0', open && 'text-accent')} onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Edit pick ${p.playerName}`}>
          <MoreHorizontal size={15} />
        </button>
      </div>

      {isOpen && <InjuryWarning player={index.players.get(p.playerId)} className="mt-2" />}
      <LiveLegStatus leg={p} startsAt={p.gameAt} settled={isOpen ? undefined : p.status} className="mt-3" />
      {p.autoSettled && !isOpen && <p className="mt-1 text-[11px] text-muted">Settled from the final box score</p>}

      {open && (
        <div className="mt-3 border-t border-white/[0.06] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor={`st-${p.id}`}>
              Status
            </label>
            <select
              id={`st-${p.id}`}
              className={cn('field w-auto py-1.5 pl-3 text-xs font-semibold', STATUS_STYLE[p.status])}
              value={p.status}
              onChange={(e) => update(p.id, { status: e.target.value as PickRecord['status'], autoSettled: false })}
            >
              {(Object.keys(STATUS_LABEL) as PickRecord['status'][]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABEL[s]}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1 rounded-full border border-white/[0.08] bg-white/[0.04] py-1 pl-3 pr-2 text-xs">
              <span className="text-muted">Units</span>
              <input
                type="number"
                min={0}
                step={0.5}
                inputMode="decimal"
                placeholder="1"
                value={p.stake ?? ''}
                onChange={(e) => update(p.id, { stake: e.target.value === '' ? null : Math.max(0, Number(e.target.value)) })}
                className="no-spin w-10 bg-transparent text-right font-semibold text-text outline-none num"
                aria-label={`Units staked on ${p.playerName}`}
              />
            </label>
            <button className={cn('icon-btn h-8 w-8', noteOpen && 'text-accent')} onClick={() => setNoteOpen((o) => !o)} aria-expanded={noteOpen} aria-label={`Notes for ${p.playerName}`}>
              <NotebookPen size={13} />
            </button>
            <button
              className="icon-btn h-8 w-8 hover:text-neg"
              onClick={() => {
                if (window.confirm(`Delete this pick (${p.playerName} ${sideLetter(p.side)} ${fmtNum(p.line)})?`)) remove(p.id);
              }}
              aria-label={`Delete pick ${p.playerName}`}
            >
              <Trash2 size={13} />
            </button>
          </div>
          <p className="mt-2 flex flex-wrap gap-x-2 gap-y-1 text-[11px] text-muted num">
            <span>{mk?.label ?? p.market}</span>
            {p.odds !== null && p.book && (
              <span>
                {fmtOdds(p.odds)} {BOOKS[p.book]?.abbr}
              </span>
            )}
            <span>Saved {day(p.createdAt)}</span>
            {isOpen && now && (now.line !== p.line || (p.odds !== null && now.odds !== p.odds)) && (
              <span className="text-slate-400">
                Now: {sideLetter(p.side)} {fmtNum(now.line)} {fmtOdds(now.odds)} ({BOOKS[now.book].abbr})
              </span>
            )}
            {p.demo && (
              <span className="inline-flex items-center gap-0.5 text-warn" title="Saved from simulated demo data">
                <FlaskConical size={10} /> demo price
              </span>
            )}
          </p>
        </div>
      )}
      {noteOpen && (
        <textarea
          className="mt-3 w-full resize-y rounded-2xl border border-white/[0.08] bg-white/[0.03] p-3 text-sm text-text outline-none placeholder:text-slate-500 focus:border-teal/50"
          rows={2}
          maxLength={1000}
          placeholder="Why you like it, injury news to watch, the number you'd bet to…"
          value={p.note}
          onChange={(e) => update(p.id, { note: e.target.value })}
          aria-label={`Note for ${p.playerName}`}
        />
      )}
    </li>
  );
}

function SinglesView() {
  const { picks, importPicks, storageOk, remove } = usePicks();
  const { go, setParams } = useNav();
  const { create: createParlay, busy } = useParlays();
  const [combining, setCombining] = useState(false);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [parlayName, setParlayName] = useState('');
  const [moved, setMoved] = useState<string | null>(null);
  const [combineError, setCombineError] = useState<string | null>(null);

  // Picks that were really one parlay: move them into a named parlay, results kept.
  const combine = async () => {
    const list = picks.filter((p) => chosen.has(p.id));
    const name = parlayName.trim();
    if (list.length < 2 || !name) {
      setCombineError(!name ? 'Give the parlay a name.' : 'Tick at least two picks.');
      return;
    }
    const noGame = list.find((p) => !p.eventId && !p.gameAt);
    if (noGame) {
      setCombineError(`${noGame.playerName}'s pick has no game on file, so it can't go into a parlay.`);
      return;
    }
    const legs: NewParlayLeg[] = list.map((p) => ({
      playerId: p.playerId,
      playerName: p.playerName,
      sport: p.sport,
      team: p.team,
      opponent: p.opponent,
      market: p.market,
      side: p.side,
      line: p.line,
      odds: p.odds,
      book: p.book,
      // Saved without a sportsbook price: your own Player Lab line.
      custom: p.odds === null && p.book === null,
      eventId: p.eventId ?? null,
      startsAt: p.gameAt,
      demo: p.demo,
      result: p.status === 'saved' || p.status === 'pending' ? undefined : p.status,
    }));
    const r = await withDuplicateCheck((allow) => createParlay(name, legs, allow));
    if (!r.ok) {
      if (r.error) setCombineError(r.error);
      return;
    }
    list.forEach((p) => remove(p.id));
    setMoved(`Moved ${list.length} picks into "${name}". They now count as one parlay.`);
    setParams({ tab: 'parlays' });
    setCombining(false);
    setChosen(new Set());
    setParlayName('');
    setCombineError(null);
  };
  const [tab, setTab] = useState<Tab>('open');
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const open = picks.filter((p) => p.status === 'saved' || p.status === 'pending');
  const settled = picks.filter((p) => !(p.status === 'saved' || p.status === 'pending'));
  const shown = tab === 'open' ? open : tab === 'settled' ? settled : picks;
  const all = useMemo(() => tally(settled), [settled]);
  const wr = winRate(all);
  const roi = all.risked ? all.units / all.risked : null;

  const byLeague = useMemo(() => {
    const m = new Map<Sport, PickRecord[]>();
    settled.forEach((p) => m.set(p.sport, [...(m.get(p.sport) ?? []), p]));
    return [...m.entries()].map(([s, list]) => ({ label: `${LEAGUE_META[s]?.emoji ?? ''} ${s}`, r: tally(list) })).filter((x) => x.r.won + x.r.lost + x.r.push > 0);
  }, [settled]);
  const byMarket = useMemo(() => {
    const m = new Map<string, PickRecord[]>();
    settled.forEach((p) => m.set(p.market, [...(m.get(p.market) ?? []), p]));
    return [...m.entries()]
      .map(([k, list]) => ({ label: `${MARKETS[k as StatKey]?.sport ?? ''} ${MARKETS[k as StatKey]?.short ?? k}`, r: tally(list) }))
      .filter((x) => x.r.won + x.r.lost + x.r.push > 0)
      .sort((a, b) => b.r.won + b.r.lost - (a.r.won + a.r.lost));
  }, [settled]);

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(picks, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `proppulse-picks-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importJson = async (file: File) => {
    try {
      const list = JSON.parse(await file.text()) as unknown;
      if (!Array.isArray(list)) throw new Error('not a list');
      const n = importPicks(list as PickRecord[]);
      setMsg(n ? `Imported ${n} pick${n === 1 ? '' : 's'}.` : 'No valid picks found in that file.');
    } catch {
      setMsg("That file isn't a PropPulse picks export.");
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <p className="order-3 flex items-start gap-2 px-1 text-xs text-muted">
        <Lock size={13} className="mt-0.5 shrink-0 text-teal" aria-hidden />
        <span>
          Picks are saved only on this device (no account, nothing sent to our server). Export a backup before clearing browser data.
          {!storageOk && <span className="text-warn"> Browser storage is unavailable, so picks will be lost when you close this tab.</span>}
        </span>
      </p>

      <section aria-label="Your record" className="order-2 grid grid-cols-2 gap-3 lg:order-none lg:grid-cols-4">
        <div className="bento !p-4">
          <p className="eyebrow">Record</p>
          <p className="font-display text-xl font-bold num">
            {all.won}-{all.lost}-{all.push}
          </p>
          <p className="text-[11px] text-muted">Won · lost · push</p>
        </div>
        <div className="bento !p-4">
          <p className="eyebrow">Hit rate</p>
          <p className="font-display text-xl font-bold num">{wr === null ? '—' : fmtPct(wr, 1)}</p>
          <p className="text-[11px] text-muted">Pushes excluded</p>
        </div>
        <div className="bento !p-4">
          <p className="eyebrow">Units</p>
          <p className={cn('font-display text-xl font-bold num', all.units > 0 ? 'text-pos' : all.units < 0 ? 'text-neg' : 'text-text')}>
            {all.units > 0 ? '+' : ''}
            {all.units.toFixed(2)}u
          </p>
          <p className="text-[11px] text-muted">{roi === null ? 'No settled stakes' : `ROI ${roi >= 0 ? '+' : ''}${fmtPct(roi, 1)} · 1u if blank`}</p>
        </div>
        <div className="bento !p-4">
          <p className="eyebrow">Open</p>
          <p className="font-display text-xl font-bold num">{open.length}</p>
          <p className="text-[11px] text-muted">Saved + pending</p>
        </div>
      </section>

      <div className="order-1 grid grid-cols-1 gap-5 lg:order-none xl:grid-cols-12">
        <Bento
          className="xl:col-span-8"
          title="Picks"
          icon={<BookmarkCheck size={15} />}
          subtitle="Each meter fills with the stat during the game: green when it hits, red when it misses. Tap ⋯ to edit."
          action={
            <div className="flex flex-wrap justify-end gap-1.5">
              <button
                className={cn('pill pill-sm', combining ? 'pill-volt' : 'pill-idle')}
                onClick={() => {
                  setCombining((c) => !c);
                  setChosen(new Set());
                  setCombineError(null);
                  setMoved(null);
                  setTab('all');
                }}
                disabled={picks.length < 2}
                data-combine
              >
                <Layers3 size={12} /> {combining ? 'Cancel' : 'Combine into parlay'}
              </button>
              <button className="pill pill-sm pill-idle" onClick={exportJson} disabled={!picks.length}>
                <Download size={12} /> Export
              </button>
              <button className="pill pill-sm pill-idle" onClick={() => fileRef.current?.click()}>
                <Upload size={12} /> Import
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void importJson(f);
                  e.target.value = '';
                }}
              />
            </div>
          }
        >
          {msg && (
            <p className="mb-3 rounded-2xl bg-white/[0.04] px-3 py-2 text-xs text-slate-300" role="status">
              {msg}
            </p>
          )}
          {moved && (
            <p className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-pos/10 px-3 py-2 text-xs text-pos" role="status">
              {moved}
              <button className="font-semibold underline underline-offset-2" onClick={() => setParams({ tab: 'parlays' })}>
                See it in Parlays →
              </button>
            </p>
          )}
          {combining && (
            <form
              className="mb-4 space-y-2 rounded-[22px] border border-accent/25 bg-accent/[0.05] p-3"
              onSubmit={(e) => {
                e.preventDefault();
                void combine();
              }}
              data-combine-form
            >
              <p className="text-xs text-slate-300">
                Tick the picks that were one parlay. They move out of your single picks into a named parlay, keep their results, and count once in your parlay record.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="field min-w-0 flex-1 basis-40"
                  placeholder="Parlay name, e.g. Spurs night"
                  maxLength={40}
                  value={parlayName}
                  onChange={(e) => setParlayName(e.target.value)}
                  aria-label="Parlay name"
                />
                <button className="pill pill-volt shrink-0" type="submit" disabled={busy || chosen.size < 2}>
                  Move {chosen.size} pick{chosen.size === 1 ? '' : 's'}
                </button>
              </div>
              {combineError && (
                <p className="text-xs text-warn" role="alert">
                  {combineError}
                </p>
              )}
            </form>
          )}
          <PillGroup
            ariaLabel="Show"
            size="sm"
            className="mb-4"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'open' as const, label: `Open · ${open.length}` },
              { value: 'settled' as const, label: `Settled · ${settled.length}` },
              { value: 'all' as const, label: `All · ${picks.length}` },
            ]}
          />
          {shown.length ? (
            <ul className="space-y-2.5">
              {shown.map((p) => (
                <PickRow
                  key={p.id}
                  p={p}
                  select={
                    combining
                      ? {
                          checked: chosen.has(p.id),
                          onToggle: () =>
                            setChosen((c) => {
                              const n = new Set(c);
                              if (n.has(p.id)) n.delete(p.id);
                              else n.add(p.id);
                              return n;
                            }),
                        }
                      : undefined
                  }
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              icon={<BookmarkCheck size={22} />}
              title={picks.length ? 'Nothing here' : 'No picks yet'}
              action={
                !picks.length && (
                  <button className="pill pill-volt" onClick={() => go({ view: 'board' })}>
                    Browse the Prop Board
                  </button>
                )
              }
            >
              {picks.length ? 'Switch tabs to see your other picks.' : 'Tap the bookmark on any prop to save it here, or use "Track" in the Slip Builder to log every leg as pending.'}
            </EmptyState>
          )}
        </Bento>

        <div className="space-y-5 xl:col-span-4">
          <Breakdown title="By league" rows={byLeague} />
          <Breakdown title="By market" rows={byMarket} />
        </div>
      </div>
    </div>
  );
}

type ParlayFilter = 'all' | 'open' | 'pending' | 'won' | 'lost' | 'voided';
const FILTERS: { value: ParlayFilter; label: string; test: (p: Parlay) => boolean }[] = [
  { value: 'all', label: 'All', test: () => true },
  { value: 'open', label: 'Open', test: (p) => p.status === 'open' },
  { value: 'pending', label: 'Pending', test: (p) => p.status === 'pending' },
  { value: 'won', label: 'Won', test: (p) => p.status === 'won' },
  { value: 'lost', label: 'Lost', test: (p) => p.status === 'lost' },
  { value: 'voided', label: 'Voided', test: (p) => p.status === 'void' || p.status === 'push' },
];

function StatTile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="bento !p-4">
      <p className="eyebrow">{label}</p>
      <p className={cn('font-display text-xl font-bold num', tone)}>{value}</p>
      <p className="text-[11px] text-muted">{sub}</p>
    </div>
  );
}

/** My Picks → Parlays: the parlay record (each parlay counts once) and the parent parlay cards. */
function ParlaysView() {
  const { parlays, stats, loading, error, reload } = useParlays();
  const { go, route, setParams } = useNav();
  const filter = (FILTERS.find((f) => f.value === route.params.filter)?.value ?? 'all') as ParlayFilter;
  const shown = parlays.filter(FILTERS.find((f) => f.value === filter)!.test);
  const s = stats;
  const unsettled = s ? s.open + s.pending : 0;

  return (
    <div className="flex flex-col gap-5">
      <section aria-label="Parlay record" className="grid grid-cols-2 gap-3 lg:grid-cols-5" data-parlay-stats>
        <StatTile label="Parlays" value={s ? String(s.total) : '—'} sub={s ? `${unsettled} open or pending` : 'Created'} />
        <StatTile label="Record" value={s ? `${s.won}-${s.lost}` : '—'} sub={s && s.push + s.void ? `Won · lost · ${s.push + s.void} void/push` : 'Parlays won · lost'} />
        <StatTile
          label="Parlay win rate"
          value={s?.winRate == null ? '—' : fmtPct(s.winRate, 1)}
          sub="Whole parlays, voids excluded"
          tone={s?.winRate == null ? undefined : 'text-accent'}
        />
        <StatTile label="Pending" value={s ? String(unsettled) : '—'} sub={s ? `${s.open} open · ${s.pending} in play` : 'Awaiting results'} />
        <div className="bento col-span-2 !p-4 lg:col-span-1" data-leg-hit-rate>
          <p className="eyebrow">Leg hit rate</p>
          <p className="font-display text-xl font-bold text-teal num">{s?.legs.hitRate == null ? '—' : fmtPct(s.legs.hitRate, 1)}</p>
          <p className="text-[11px] text-muted num">
            {s ? `${s.legs.won} of ${s.legs.won + s.legs.lost} single legs hit` : 'Individual legs'} · not your parlay record
          </p>
        </div>
      </section>
      <p className="-mt-2 flex items-start gap-2 px-1 text-xs text-muted">
        <Layers3 size={13} className="mt-0.5 shrink-0 text-teal" aria-hidden />
        <span>
          Each parlay counts once in your record: three winning legs make one parlay win. A void or pushed leg drops out; a parlay of only voids is never a win. Saved to your
          account.{s && s.demoExcluded > 0 && <span className="text-warn"> {s.demoExcluded} demo parlay{s.demoExcluded === 1 ? ' is' : 's are'} left out of these numbers.</span>}
        </span>
      </p>

      <Bento
        title="Parlays"
        icon={<Layers3 size={15} />}
        subtitle="Open: no game started · Pending: in play · each card shows its legs and results"
        action={
          <button className="pill pill-sm pill-idle" onClick={() => go({ view: 'slip' })}>
            Build in Slip
          </button>
        }
      >
        <PillGroup
          ariaLabel="Show parlays"
          size="sm"
          className="mb-4"
          value={filter}
          onChange={(v) => setParams({ ...route.params, filter: v === 'all' ? '' : v })}
          options={FILTERS.map((f) => ({ value: f.value, label: `${f.label} · ${parlays.filter(f.test).length}` }))}
        />
        {loading ? (
          <div className="space-y-2" aria-busy>
            <div className="skeleton h-28 rounded-[22px]" />
            <div className="skeleton h-28 rounded-[22px]" />
          </div>
        ) : error ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/[0.04] p-3 text-sm text-muted">
            {error}
            <button className="pill pill-sm pill-idle" onClick={() => void reload()}>
              <RefreshCw size={12} /> Try again
            </button>
          </div>
        ) : shown.length ? (
          <div className="space-y-3">
            {shown.map((p) => (
              <ParlayCard key={p.id} parlay={p} defaultOpen={shown.length <= 6} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<Layers3 size={22} />}
            title={parlays.length ? 'Nothing here' : 'No parlays yet'}
            action={
              !parlays.length && (
                <button className="pill pill-volt" onClick={() => go({ view: 'slip' })}>
                  Create one in the Slip
                </button>
              )
            }
          >
            {parlays.length ? 'No parlay matches this filter.' : 'Name a parlay in the Slip, add your players\' props, and its result shows up here as one record.'}
          </EmptyState>
        )}
      </Bento>
    </div>
  );
}

export function MyPicks() {
  const { route, setParams } = useNav();
  const { picks } = usePicks();
  const { parlays, loading } = useParlays();
  // Someone with single picks and no parlays yet lands on their picks, as before.
  const fallback = !loading && !parlays.length && picks.length ? 'singles' : 'parlays';
  const tab = route.params.tab === 'singles' || route.params.tab === 'parlays' ? route.params.tab : fallback;
  return (
    <div className="flex flex-col gap-5">
      <PillGroup
        ariaLabel="Show"
        value={tab}
        onChange={(v) => setParams({ tab: v })}
        options={[
          { value: 'parlays' as const, label: `Parlays · ${parlays.length}` },
          { value: 'singles' as const, label: `Single picks · ${picks.length}` },
        ]}
      />
      {tab === 'parlays' ? <ParlaysView /> : <SinglesView />}
    </div>
  );
}
