import { Search, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LEAGUES } from '../../data/constants';
import type { Player, Sport } from '../../data/types';
import { cn } from '../../lib/cn';
import { PillGroup } from '../ui/Pill';
import { PlayerAvatar } from '../ui/PlayerAvatar';

interface PlayerPickerProps {
  players: Player[];
  selectedId: string;
  onSelect: (id: string) => void;
}

export function PlayerPicker({ players, selectedId, onSelect }: PlayerPickerProps) {
  const selected = players.find((p) => p.id === selectedId);
  const [sport, setSport] = useState<Sport>(selected?.sport ?? 'NFL');
  const [query, setQuery] = useState('');
  const leaguesRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  // Follow the selected player across leagues (e.g. after a global-search jump).
  useEffect(() => {
    if (selected) setSport(selected.sport);
  }, [selected?.sport]); // eslint-disable-line react-hooks/exhaustive-deps
  // Keep the active league pill visible in the scrollable row (mobile).
  useEffect(() => {
    const row = leaguesRef.current?.querySelector<HTMLElement>('[role="group"]');
    const on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (row && on) row.scrollTo({ left: on.offsetLeft - row.clientWidth / 2 + on.clientWidth / 2, behavior: 'smooth' });
  }, [sport]);
  useEffect(() => {
    const row = chipsRef.current;
    const on = row?.querySelector<HTMLElement>('[data-active="true"]');
    if (row && on) row.scrollTo({ left: on.offsetLeft - row.clientWidth / 2 + on.clientWidth / 2, behavior: 'smooth' });
  }, [selectedId, sport]);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return players.filter((p) =>
      q ? `${p.name} ${p.team} ${p.teamName} ${p.position}`.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q.normalize('NFD').replace(/[̀-ͯ]/g, '')) : p.sport === sport,
    );
  }, [players, sport, query]);

  return (
    <div className="mb-4 flex flex-col gap-3">
      <div ref={leaguesRef} className="flex min-w-0 items-center gap-2">
        <PillGroup
          className="fade-x min-w-0 flex-1 py-0.5"
          ariaLabel="Sport"
          value={query ? ('' as Sport) : sport}
          onChange={(s) => {
            setQuery('');
            setSport(s);
          }}
          options={LEAGUES.map((l) => ({ value: l.key, label: `${l.emoji} ${l.label}` }))}
        />
        <label className="relative hidden w-48 shrink-0 items-center sm:flex">
          <Search size={15} className="pointer-events-none absolute left-3.5 text-slate-500" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search players"
            className="w-full rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-9 pr-8 text-sm text-text placeholder:text-slate-500 outline-none transition focus:border-teal/50 focus:bg-white/[0.07]"
            aria-label="Search players"
          />
          {query && (
            <button className="absolute right-2 grid h-6 w-6 place-items-center rounded-full text-slate-400 hover:bg-white/10" onClick={() => setQuery('')} aria-label="Clear search">
              <X size={13} />
            </button>
          )}
        </label>
      </div>
      <div ref={chipsRef} className="fade-x relative -mx-1 flex min-w-0 flex-1 gap-2 overflow-x-auto px-1 py-1 no-scrollbar">
        {list.length === 0 && <span className="px-3 py-2 text-sm text-slate-500">No players match “{query}”.</span>}
        {list.map((p) => {
          const active = p.id === selectedId;
          return (
            <button
              key={p.id}
              onClick={() => onSelect(p.id)}
              data-active={active}
              className={cn(
                'flex min-h-[40px] shrink-0 items-center gap-2 rounded-full border py-1 pl-1 pr-3.5 text-sm transition-colors duration-200 active:scale-[0.97]',
                active ? 'border-accent/50 bg-accent/10 text-text' : 'border-white/[0.08] bg-white/[0.04] text-slate-300 hover:bg-white/[0.08] hover:text-text',
              )}
                          >
              <PlayerAvatar player={p} size="xs" />
              <span className="font-semibold">{p.lastName}</span>
              <span className="text-xs text-slate-500">{p.team}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
