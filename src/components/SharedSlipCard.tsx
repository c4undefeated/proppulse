import { LEAGUE_META, MARKETS } from '../data/constants';
import type { BookKey, Sport, StatKey } from '../data/types';
import { fmtNum, fmtOdds } from '../lib/analytics';
import { sideLetter } from '../lib/format';

export type SharedSlipLeg = {
  playerName: string;
  sport: Sport;
  team: string;
  opponent: string;
  market: StatKey;
  side: 'over' | 'under';
  line: number;
  odds: number | null;
  book: BookKey | null;
  result?: string;
  value?: number | null;
};
export type SharedSlip = {
  type: 'proppulse-slip';
  version: 1;
  kind: 'single' | 'parlay';
  name?: string;
  status: string;
  legs: SharedSlipLeg[];
};

const statusTone: Record<string, string> = {
  won: 'border-pos/25 bg-pos/[0.09] text-pos',
  lost: 'border-neg/25 bg-neg/[0.09] text-neg',
  pending: 'border-teal/25 bg-teal/[0.09] text-teal',
  open: 'border-teal/25 bg-teal/[0.09] text-teal',
  saved: 'border-white/10 bg-white/[0.05] text-slate-300',
  push: 'border-white/10 bg-white/[0.05] text-slate-400',
  void: 'border-white/10 bg-white/[0.05] text-slate-500',
};

export function parseSharedSlip(body: string): SharedSlip | null {
  if (!body.startsWith('{"type":"proppulse-slip"')) return null;
  try {
    const value = JSON.parse(body) as SharedSlip;
    if (value.type !== 'proppulse-slip' || value.version !== 1 || !Array.isArray(value.legs) || value.legs.length < 1 || value.legs.length > 12) return null;
    return value;
  } catch { return null; }
}

export function SharedSlipCard({ slip }: { slip: SharedSlip }) {
  const label = slip.status.charAt(0).toUpperCase() + slip.status.slice(1);
  return (
    <article className="mt-2 max-w-xl overflow-hidden rounded-[20px] border border-white/[0.08] bg-[#101923] shadow-lg" data-shared-slip={slip.kind}>
      <header className="flex items-start gap-2 border-b border-white/[0.07] p-3.5">
        <div className="min-w-0 flex-1">
          <p className="eyebrow mb-1">{slip.kind === 'parlay' ? 'Shared parlay' : 'Shared pick'}</p>
          <h4 className="truncate font-display text-base font-bold tracking-tight">{slip.name || slip.legs[0].playerName}</h4>
          <p className="mt-0.5 text-[11px] text-muted">{slip.legs.length} leg{slip.legs.length === 1 ? '' : 's'} · PropPulse My Picks</p>
        </div>
        <span className={`shrink-0 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide ${statusTone[slip.status] ?? statusTone.saved}`}>{label}</span>
      </header>
      <div className="space-y-2 p-2.5">
        {slip.legs.map((leg, index) => {
          const market = MARKETS[leg.market];
          const result = leg.result ? leg.result.charAt(0).toUpperCase() + leg.result.slice(1) : null;
          return (
            <div key={`${leg.playerName}-${leg.market}-${index}`} className="rounded-[16px] bg-white/[0.035] p-3">
              <div className="flex items-center gap-2.5">
                <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/[0.08] font-display text-xs font-bold text-accent">{leg.playerName.split(' ').map(w => w[0]).slice(0,2).join('')}</div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold leading-tight">{leg.playerName}</p>
                  <p className="truncate text-xs text-muted">
                    <span className={`font-semibold ${leg.side === 'over' ? 'text-accent' : 'text-teal'}`}>{sideLetter(leg.side)} {fmtNum(leg.line)}</span>{' '}
                    {market?.short ?? leg.market}
                    {leg.odds !== null && <span className="num"> · {fmtOdds(leg.odds)}</span>}
                  </p>
                </div>
                {result && <span className={`shrink-0 text-xs font-bold ${leg.result === 'won' ? 'text-pos' : leg.result === 'lost' ? 'text-neg' : 'text-muted'}`}>{result}</span>}
              </div>
              <p className="mt-1.5 truncate text-[11px] text-slate-500">{LEAGUE_META[leg.sport]?.emoji ?? ''} {leg.team} vs {leg.opponent}</p>
            </div>
          );
        })}
      </div>
      <footer className="border-t border-white/[0.07] px-3.5 py-2 text-[10px] text-muted">Shared privately inside the PropPulse subscriber community</footer>
    </article>
  );
}
