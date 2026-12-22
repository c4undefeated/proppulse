import { AlertTriangle, Users, TrendingUp } from 'lucide-react';
import { useMemo } from 'react';
import type { GameLog, Player } from '../../data/types';

function averageMinutes(rows: GameLog[]): number | null {
  const values = rows.map((row) => row.minutes).filter((n): n is number => typeof n === 'number' && n > 0);
  return values.length ? values.reduce((sum, n) => sum + n, 0) / values.length : null;
}

/**
 * Conservative role-context signal. It never labels a player a starter unless a lineup
 * source explicitly provides that fact (the current dataset does not).
 */
export function RoleShiftCard({ player, logs, roster }: { player: Player; logs: GameLog[]; roster: Player[] }) {
  const context = useMemo(() => {
    const minutesLogs = [...logs].filter((row) => typeof row.minutes === 'number' && row.minutes > 0)
      .sort((a, b) => b.date.localeCompare(a.date));
    const recent = minutesLogs.slice(0, 5);
    const baseline = minutesLogs.slice(5, 20);
    const recentAvg = averageMinutes(recent);
    const baselineAvg = averageMinutes(baseline);
    const lift = recentAvg !== null && baselineAvg !== null ? recentAvg - baselineAvg : null;
    const liftPct = lift !== null && baselineAvg ? lift / baselineAvg : null;
    const unavailable = roster.filter((teammate) =>
      teammate.id !== player.id && teammate.team === player.team && teammate.status === 'Out'
    );
    const elevated = (lift !== null && lift >= 3 && (liftPct ?? 0) >= 0.2) || unavailable.length >= 2;
    return { recentCount: recent.length, baselineCount: baseline.length, recentAvg, baselineAvg, lift, liftPct, unavailable, elevated };
  }, [logs, player.id, player.team, roster]);

  const hasMinutesSample = context.recentCount >= 3 && context.baselineCount >= 5;
  const hasAbsenceSignal = context.unavailable.length >= 2;
  if (!hasAbsenceSignal && (!hasMinutesSample || !context.elevated)) return null;

  return (
    <section className="rounded-3xl border border-warn/25 bg-warn/[0.055] p-4" aria-label="Role shift context">
      <div className="flex items-start gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-warn/10 text-warn"><AlertTriangle size={17}/></span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-bold">Role shift signal</p>
            <span className="rounded-full border border-warn/25 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-warn">Review context</span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-muted">Recent playing time or tracked teammate availability differs from the player's normal sample. L5/L10/L20 results may reflect a different role than tonight's.</p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {context.recentAvg !== null && context.baselineAvg !== null && (
              <div className="rounded-2xl border border-white/[0.06] bg-black/10 p-3">
                <p className="eyebrow flex items-center gap-1"><TrendingUp size={11}/> Minutes trend</p>
                <p className="mt-1 text-lg font-bold num">{context.recentAvg.toFixed(1)} <span className="text-xs font-medium text-muted">L5 avg</span></p>
                <p className="text-[11px] text-muted num">Prior {context.baselineCount}: {context.baselineAvg.toFixed(1)} min{context.lift !== null ? ` · +${context.lift.toFixed(1)}` : ''}</p>
              </div>
            )}
            <div className="rounded-2xl border border-white/[0.06] bg-black/10 p-3">
              <p className="eyebrow flex items-center gap-1"><Users size={11}/> Tracked teammates out</p>
              <p className="mt-1 text-lg font-bold num">{context.unavailable.length}</p>
              <p className="text-[11px] text-muted">Same-team players on the current injury feed</p>
            </div>
          </div>
          {context.unavailable.length > 0 && (
            <p className="mt-2 text-xs text-muted">Unavailable: {context.unavailable.map((p) => p.name).join(', ')}</p>
          )}
          <p className="mt-2 text-[10px] text-muted">Context signal only. This does not confirm a starting assignment or project tonight's minutes.</p>
        </div>
      </div>
    </section>
  );
}
