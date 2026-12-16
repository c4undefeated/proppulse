import { Check, Plus, Search, X } from 'lucide-react';
import { useId, useMemo, useRef, useState } from 'react';
import { BOOKS, MARKETS } from '../../data/constants';
import type { NewParlayLeg, Player, Side, StatKey } from '../../data/types';
import { useData } from '../../context/DataContext';
import { useParlays } from '../../context/ParlaysContext';
import { usePicks } from '../../context/PicksContext';
import { useSlip } from '../../context/SlipContext';
import { bestPriceOrNull, fmtNum, fmtOdds } from '../../lib/analytics';
import { cn } from '../../lib/cn';
import { sideLetter } from '../../lib/format';
import { toNewLeg } from '../../lib/parlays';
import { searchPlayers } from '../../lib/search';
import { PlayerAvatar } from '../ui/PlayerAvatar';

/** One complete prop to add: never a player alone. */
interface Choice {
  key: string;
  market: StatKey;
  side: Side;
  line: number;
  odds: number | null;
  book: NewParlayLeg['book'];
  custom: boolean;
  eventId?: string;
  startsAt?: string;
  /** Where it came from, shown on the option. */
  from: string;
}

const choiceKey = (c: Pick<Choice, 'market' | 'side' | 'line'>) => `${c.market}:${c.side}:${c.line}`;

/**
 * Add a leg: search a player (the ones you already track first), then pick one prop: a line you
 * track in the slip or My Picks, a sportsbook line, or your own line. Add stays disabled until a
 * prop is chosen, so a player can never become a leg without a market, side and line.
 */
export function LegPicker({ onAdd, onDone }: { onAdd: (leg: NewParlayLeg) => Promise<boolean>; onDone: () => void }) {
  const { dataset, index, demo } = useData();
  const { legs: slipLegs } = useSlip();
  const { picks } = usePicks();
  const { parlays, busy } = useParlays();
  const uid = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [listOpen, setListOpen] = useState(true);
  const [active, setActive] = useState(0);
  const [player, setPlayer] = useState<Player | null>(null);
  const [choice, setChoice] = useState<Choice | 'own' | null>(null);
  const [own, setOwn] = useState<{ market: StatKey | ''; side: Side; line: string }>({ market: '', side: 'over', line: '' });
  const [problem, setProblem] = useState<string | null>(null);

  // Players you already track: slip legs, open picks, legs of unsettled parlays.
  const tracked = useMemo(() => {
    const ids = new Map<string, string>();
    slipLegs.forEach((l) => ids.set(l.playerId, 'In your slip'));
    picks.forEach((p) => (p.status === 'saved' || p.status === 'pending') && !ids.has(p.playerId) && ids.set(p.playerId, 'In My Picks'));
    parlays.forEach((p) => p.status !== 'won' && p.status !== 'lost' && p.legs.forEach((l) => !ids.has(l.playerId) && ids.set(l.playerId, `In ${p.name}`)));
    return ids;
  }, [slipLegs, picks, parlays]);

  const options = useMemo(() => {
    const q = query.trim();
    if (!q) {
      return [...tracked.keys()].flatMap((id) => {
        const p = index.players.get(id);
        return p ? [p] : [];
      });
    }
    return searchPlayers(dataset.players, q, 'ALL', 40)
      .sort((a, b) => Number(tracked.has(b.player.id)) - Number(tracked.has(a.player.id)) || b.score - a.score)
      .slice(0, 8)
      .map((h) => h.player);
  }, [query, tracked, index, dataset.players]);

  const choose = (p: Player) => {
    setPlayer(p);
    setChoice(null);
    setOwn({ market: p.markets[0] ?? '', side: 'over', line: '' });
    setListOpen(false);
    setProblem(null);
  };

  // The props on offer for the chosen player.
  const { trackedChoices, bookChoices } = useMemo(() => {
    if (!player) return { trackedChoices: [] as Choice[], bookChoices: [] as { market: StatKey; over: Choice | null; under: Choice | null }[] };
    const t = new Map<string, Choice>();
    slipLegs
      .filter((l) => l.playerId === player.id)
      .forEach((l) => {
        const c: Choice = { key: '', market: l.market, side: l.side, line: l.line, odds: l.odds, book: l.book, custom: !!l.custom, eventId: l.eventId, startsAt: l.startsAt, from: 'In your slip' };
        t.set(choiceKey(c), { ...c, key: `t:${choiceKey(c)}` });
      });
    picks
      .filter((p) => p.playerId === player.id && (p.status === 'saved' || p.status === 'pending'))
      .forEach((p) => {
        const c: Choice = { key: '', market: p.market, side: p.side, line: p.line, odds: p.odds, book: p.book, custom: false, eventId: p.eventId ?? undefined, startsAt: p.gameAt ?? undefined, from: 'Tracked in My Picks' };
        if (!t.has(choiceKey(c))) t.set(choiceKey(c), { ...c, key: `t:${choiceKey(c)}` });
      });
    const books = player.markets.flatMap((m) => {
      const prop = index.props.get(`${player.id}:${m}`);
      const side = (s: Side): Choice | null => {
        const best = bestPriceOrNull(prop, s);
        return best ? { key: `b:${m}:${s}`, market: m, side: s, line: best.line, odds: best.odds, book: best.book, custom: false, eventId: prop?.eventId, from: BOOKS[best.book].name } : null;
      };
      const over = side('over');
      const under = side('under');
      return over || under ? [{ market: m, over, under }] : [];
    });
    return { trackedChoices: [...t.values()], bookChoices: books };
  }, [player, slipLegs, picks, index]);

  const ownLine = Number(own.line);
  const ownValid = own.market !== '' && own.line.trim() !== '' && Number.isFinite(ownLine) && ownLine >= 0 && ownLine < 100000;
  const ownChoice: Choice | null = ownValid ? { key: 'own', market: own.market as StatKey, side: own.side, line: Math.round(ownLine * 10) / 10, odds: null, book: null, custom: true, from: 'Your line' } : null;
  const picked = choice === 'own' ? ownChoice : choice;

  const add = async () => {
    if (!player || !picked) return;
    const leg = toNewLeg(player, { ...picked }, demo);
    if (!leg) {
      setProblem(`${player.name} has no upcoming game in the current data, so this leg can't be attached to one.`);
      return;
    }
    setProblem(null);
    if (await onAdd(leg)) {
      setPlayer(null);
      setChoice(null);
      setQuery('');
      setListOpen(true);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    }
  };

  const listId = `${uid}-players`;
  return (
    <div className="mt-3 space-y-3 rounded-[22px] border border-accent/20 bg-accent/[0.04] p-3" data-leg-picker>
      {!player ? (
        <div className="relative">
          <label className="flex items-center gap-2 rounded-full border border-white/[0.1] bg-black/20 px-3.5 py-2 focus-within:border-teal/50">
            <Search size={14} className="shrink-0 text-muted" aria-hidden />
            <input
              ref={inputRef}
              autoFocus
              role="combobox"
              aria-expanded={listOpen && options.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={listOpen && options[active] ? `${uid}-opt-${active}` : undefined}
              aria-label="Search players"
              placeholder={tracked.size ? 'Search players (tracked first)' : 'Search players'}
              className="w-full min-w-0 bg-transparent text-sm text-text outline-none placeholder:text-slate-500"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
                setListOpen(true);
              }}
              onFocus={() => setListOpen(true)}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, options.length - 1));
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === 'Enter' && options[active]) {
                  e.preventDefault();
                  choose(options[active]);
                } else if (e.key === 'Escape') setListOpen(false);
              }}
            />
            <button type="button" className="shrink-0 text-muted hover:text-text" onClick={onDone} aria-label="Close add leg">
              <X size={15} />
            </button>
          </label>
          {listOpen && (
            <ul id={listId} role="listbox" aria-label="Players" className="mt-2 max-h-72 space-y-1 overflow-y-auto overscroll-contain">
              {!query.trim() && options.length > 0 && <li className="eyebrow px-2 pb-0.5" role="presentation">Tracked players</li>}
              {options.map((p, i) => (
                <li
                  key={p.id}
                  id={`${uid}-opt-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => choose(p)}
                  onMouseEnter={() => setActive(i)}
                  className={cn('flex cursor-pointer items-center gap-2.5 rounded-2xl px-2 py-1.5', i === active ? 'bg-white/[0.07]' : 'hover:bg-white/[0.04]')}
                >
                  <PlayerAvatar player={p} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-semibold">{p.name}</span>
                    <span className="block truncate text-[11px] text-muted">
                      {p.sport} · {p.team} {p.nextGame.opponent ? `${p.nextGame.home ? 'vs' : '@'} ${p.nextGame.opponent}` : ''}
                    </span>
                  </span>
                  {tracked.has(p.id) && <span className="shrink-0 rounded-full bg-teal/10 px-2 py-0.5 text-[10px] font-semibold text-teal">{tracked.get(p.id)}</span>}
                </li>
              ))}
              {!options.length && (
                <li className="px-2 py-3 text-center text-xs text-muted" role="presentation">
                  {query.trim() ? 'No player matches that search.' : 'Type a player name to search every league.'}
                </li>
              )}
            </ul>
          )}
        </div>
      ) : (
        <>
          <div className="flex items-center gap-2.5">
            <PlayerAvatar player={player} size="sm" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{player.name}</p>
              <p className="truncate text-[11px] text-muted">
                {player.team} {player.nextGame.opponent ? `${player.nextGame.home ? 'vs' : '@'} ${player.nextGame.opponent}` : ''} {player.nextGame.label ? `· ${player.nextGame.label}` : ''}
              </p>
            </div>
            <button type="button" className="pill pill-sm pill-idle shrink-0" onClick={() => { setPlayer(null); setListOpen(true); }}>
              Change
            </button>
          </div>

          <div role="radiogroup" aria-label={`Prop for ${player.name}`} className="space-y-3">
            {trackedChoices.length > 0 && (
              <div>
                <p className="eyebrow mb-1.5">Your tracked props</p>
                <div className="flex flex-wrap gap-1.5">
                  {trackedChoices.map((c) => (
                    <PropOption key={c.key} c={c} selected={choice !== 'own' && choice?.key === c.key} onSelect={() => setChoice(c)} showFrom />
                  ))}
                </div>
              </div>
            )}
            {bookChoices.length > 0 && (
              <div>
                <p className="eyebrow mb-1.5">Sportsbook lines (best price)</p>
                <ul className="space-y-1.5">
                  {bookChoices.map(({ market, over, under }) => (
                    <li key={market} className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-xs text-slate-300">{MARKETS[market].label}</span>
                      {[over, under].map((c, i) =>
                        c ? <PropOption key={c.key} c={c} selected={choice !== 'own' && choice?.key === c.key} onSelect={() => setChoice(c)} /> : <span key={i} className="w-[92px] shrink-0" />,
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <p className="eyebrow mb-1.5">Your own line</p>
              <div className={cn('flex flex-wrap items-center gap-1.5 rounded-2xl p-1', choice === 'own' && 'ring-1 ring-accent/60')}>
                <select
                  className="field w-auto max-w-[44%] py-1.5 pl-3 text-xs"
                  value={own.market}
                  aria-label="Market"
                  onChange={(e) => {
                    setOwn((o) => ({ ...o, market: e.target.value as StatKey }));
                    setChoice('own');
                  }}
                >
                  {player.markets.map((m) => (
                    <option key={m} value={m}>
                      {MARKETS[m].label}
                    </option>
                  ))}
                </select>
                <div className="flex rounded-full bg-white/[0.05] p-0.5" role="group" aria-label="Direction">
                  {(['over', 'under'] as Side[]).map((s) => (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={own.side === s}
                      className={cn('rounded-full px-2.5 py-1 text-xs font-semibold', own.side === s ? (s === 'over' ? 'bg-accent text-ink' : 'bg-teal text-ink') : 'text-muted')}
                      onClick={() => {
                        setOwn((o) => ({ ...o, side: s }));
                        setChoice('own');
                      }}
                    >
                      {s === 'over' ? '≥' : '<'}
                    </button>
                  ))}
                </div>
                <input
                  className="field w-20 py-1.5 text-center text-xs num"
                  inputMode="decimal"
                  placeholder="Line"
                  aria-label="Line"
                  value={own.line}
                  onChange={(e) => {
                    setOwn((o) => ({ ...o, line: e.target.value.replace(/[^0-9.]/g, '') }));
                    setChoice('own');
                  }}
                />
              </div>
            </div>
          </div>

          {problem && <p className="text-xs text-warn">{problem}</p>}
          <div className="flex items-center gap-2">
            <button type="button" className="pill pill-volt flex-1" disabled={!picked || busy} onClick={() => void add()} data-add-leg>
              <Plus size={14} />
              {picked ? `Add ${player.lastName} ${picked.custom ? (picked.side === 'over' ? '≥' : '<') : sideLetter(picked.side)} ${fmtNum(picked.line)} ${MARKETS[picked.market].short}` : 'Pick a prop to add'}
            </button>
            <button type="button" className="pill pill-idle" onClick={onDone}>
              Done
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function PropOption({ c, selected, onSelect, showFrom }: { c: Choice; selected: boolean; onSelect: () => void; showFrom?: boolean }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={cn(
        'inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-full border px-2.5 py-1 text-xs num transition',
        showFrom ? '' : 'w-[92px] justify-center',
        selected ? 'border-accent bg-accent/15 text-text' : 'border-white/[0.08] bg-white/[0.04] text-slate-300 hover:border-white/20',
      )}
      title={c.from}
    >
      {selected && <Check size={11} className="text-accent" />}
      <span className={cn('font-bold', c.side === 'over' ? 'text-accent' : 'text-teal')}>
        {c.custom ? (c.side === 'over' ? '≥' : '<') : sideLetter(c.side)} {fmtNum(c.line)}
      </span>
      {showFrom && <span className="text-slate-400">{MARKETS[c.market].short}</span>}
      {c.odds !== null && <span className="text-muted">{fmtOdds(c.odds)}</span>}
      {showFrom && <span className="text-[10px] text-slate-500">· {c.from}</span>}
    </button>
  );
}
