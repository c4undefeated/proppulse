import { Search, Users, X } from 'lucide-react';
import { useMemo } from 'react';
import { LEAGUES, LEAGUE_META, MARKETS } from '../data/constants';
import type { Player, Sport } from '../data/types';
import { useData } from '../context/DataContext';
import { useNav } from '../context/NavContext';
import { propRow, type PropRow, edgeOf } from '../lib/analytics';
import { cn } from '../lib/cn';
import { gameTime, matchupLabel } from '../lib/format';
import { fold } from '../lib/search';
import { Bento } from '../components/ui/Bento';
import { EdgeRing } from '../components/ui/EdgeRing';
import { EmptyState } from '../components/ui/EmptyState';
import { DemoTag } from '../components/ui/Freshness';
import { PillGroup } from '../components/ui/Pill';
import { PlayerAvatar } from '../components/ui/PlayerAvatar';
import { SideTag } from '../components/props/PropBits';

interface TeamGroup {
  key: string; // "NFL:CIN"
  sport: Sport;
  team: string;
  teamName: string;
  color: string;
  players: { player: Player; top: PropRow | null; count: number }[];
}

const STATUS_DOT: Record<Player['status'], string> = { Active: 'bg-pos', Questionable: 'bg-warn', Doubtful: 'bg-orange-400', Out: 'bg-neg' };

export function PlayersTeams() {
  const { dataset, index, demo } = useData();
  const { route, setParams, openPlayer, go } = useNav();
  const sport = (route.params.sport as Sport | undefined) ?? 'ALL';
  const team = route.params.team ?? '';
  const q = route.params.q ?? '';

  const set = (patch: Record<string, string | undefined>) => {
    const next = { ...route.params };
    Object.entries(patch).forEach(([k, v]) => (v ? (next[k] = v) : delete next[k]));
    setParams(next);
  };

  const groups = useMemo(() => {
    const rowsByPlayer = new Map<string, PropRow[]>();
    dataset.props.forEach((p) => {
      const r = propRow(index, p);
      if (!r) return;
      const arr = rowsByPlayer.get(p.playerId) ?? [];
      arr.push(r);
      rowsByPlayer.set(p.playerId, arr);
    });
    const needle = fold(q);
    const map = new Map<string, TeamGroup>();
    dataset.players.forEach((p) => {
      if (sport !== 'ALL' && p.sport !== sport) return;
      // UFC fighters each form their own "team" entry.
      const key = p.sport === 'UFC' ? `UFC:${p.id}` : `${p.sport}:${p.team}`;
      if (team && key !== team) return;
      if (needle && !fold(`${p.name} ${p.team} ${p.teamName} ${p.position}`).includes(needle)) return;
      const g = map.get(key) ?? {
        key,
        sport: p.sport,
        team: p.sport === 'UFC' ? p.lastName : p.team,
        teamName: p.sport === 'UFC' ? `${p.name} · ${p.position}` : p.teamName,
        color: p.teamColor,
        players: [],
      };
      const rows = (rowsByPlayer.get(p.id) ?? []).sort((a, b) => edgeOf(b) - edgeOf(a));
      g.players.push({ player: p, top: rows[0] ?? null, count: rows.length });
      map.set(key, g);
    });
    return [...map.values()].sort((a, b) => LEAGUES.findIndex((l) => l.key === a.sport) - LEAGUES.findIndex((l) => l.key === b.sport) || a.teamName.localeCompare(b.teamName));
  }, [dataset.players, dataset.props, index, sport, team, q]);

  const teamOptions = useMemo(() => {
    const m = new Map<string, string>();
    dataset.players.forEach((p) => {
      if (sport !== 'ALL' && p.sport !== sport) return;
      const key = p.sport === 'UFC' ? `UFC:${p.id}` : `${p.sport}:${p.team}`;
      if (!m.has(key)) m.set(key, p.sport === 'UFC' ? `${p.name} (UFC)` : `${p.teamName} (${p.sport})`);
    });
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [dataset.players, sport]);

  const playerCount = groups.reduce((n, g) => n + g.players.length, 0);

  return (
    <div className="space-y-4">
      <Bento
        title="Players & Teams"
        subtitle={`${playerCount} tracked player${playerCount === 1 ? '' : 's'} in ${groups.length} ${groups.length === 1 ? 'team' : 'teams'}${demo ? ' · demo roster' : ''}`}
        icon={<Users size={15} />}
        badge={<DemoTag className="ml-1" />}
        bodyClassName="space-y-3"
      >
        <PillGroup
          ariaLabel="League"
          className="fade-x py-0.5"
          value={sport}
          onChange={(s) => set({ sport: s === 'ALL' ? undefined : s, team: undefined })}
          options={[{ value: 'ALL' as const, label: 'All leagues' }, ...LEAGUES.map((l) => ({ value: l.key, label: `${l.emoji} ${l.label}` }))]}
        />
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <label className="relative flex min-w-0 flex-1 items-center">
            <Search size={15} className="pointer-events-none absolute left-3.5 text-slate-500" />
            <input value={q} onChange={(e) => set({ q: e.target.value || undefined })} placeholder="Find a player, team or position" className="field pl-9 pr-9" aria-label="Find a player, team or position" />
            {q && (
              <button className="absolute right-2 grid h-7 w-7 place-items-center rounded-full text-slate-400 hover:bg-white/10" onClick={() => set({ q: undefined })} aria-label="Clear">
                <X size={13} />
              </button>
            )}
          </label>
          <select className="field sm:w-72" value={team} onChange={(e) => set({ team: e.target.value || undefined })} aria-label="Team">
            <option value="">All teams</option>
            {teamOptions.map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </Bento>

      {groups.length === 0 ? (
        <div className="bento">
          <EmptyState title="Nobody matches" action={<button className="pill pill-idle" onClick={() => setParams({})}>Clear filters</button>}>
            Try another name, or clear the league and team filters.
          </EmptyState>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {groups.map((g) => {
            const lead = g.players[0].player;
            return (
              <section key={g.key} className="bento !p-4 sm:!p-5" aria-labelledby={`team-${g.key}`}>
                <header className="mb-3 flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="h-9 w-1.5 shrink-0 rounded-full" style={{ background: g.color }} aria-hidden />
                    <div className="min-w-0">
                      <p className="eyebrow">
                        {LEAGUE_META[g.sport].emoji} {g.sport}
                      </p>
                      <h2 id={`team-${g.key}`} className="truncate font-display text-base font-semibold">
                        {g.teamName}
                      </h2>
                      <p className="truncate text-xs text-muted">
                        Next: {matchupLabel(lead)} · {gameTime(lead)}
                      </p>
                    </div>
                  </div>
                  {g.sport !== 'UFC' && (
                    <button className="pill pill-sm pill-idle shrink-0" onClick={() => go({ view: 'board', params: { sport: g.sport, team: g.key } })}>
                      Team props
                    </button>
                  )}
                </header>
                <ul className="space-y-1.5">
                  {g.players.map(({ player, top, count }) => (
                    <li key={player.id}>
                      <button
                        onClick={() => openPlayer(player.id, top?.prop.market)}
                        className="flex w-full items-center gap-3 rounded-3xl border border-white/[0.05] bg-white/[0.02] p-2.5 text-left transition-colors hover:border-white/15 hover:bg-white/[0.05]"
                      >
                        <PlayerAvatar player={player} size="sm" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5 truncate text-sm font-semibold">
                            {player.name}
                            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', STATUS_DOT[player.status])} title={`${player.status}${demo ? ' (simulated)' : ''}`} />
                          </span>
                          <span className="block truncate text-xs text-muted">
                            {player.position}
                            {player.jersey > 0 ? ` · #${player.jersey}` : ''} · {count} prop{count === 1 ? '' : 's'}
                            {player.status !== 'Active' ? ` · ${player.status}` : ''}
                          </span>
                        </span>
                        {top ? (
                          <span className="flex shrink-0 items-center gap-2">
                            <span className="hidden text-right text-xs sm:block">
                              <SideTag side={top.side} line={top.prop.line} className="text-xs" />
                              <span className="mt-0.5 block text-[11px] text-muted">{MARKETS[top.prop.market].short}</span>
                            </span>
                            <EdgeRing score={top.edge?.score ?? null} size="sm" showLabel={false} />
                          </span>
                        ) : (
                          <span className="shrink-0 text-xs text-slate-500">No props</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
