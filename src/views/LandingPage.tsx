import { Activity, ArrowRight, BarChart3, CalendarDays, Check, Gauge, Layers, LogIn, Radio, Scale, Sparkles, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { LEAGUES } from '../data/constants';
import { signInUrl, signOut, statusLabel } from '../lib/auth';
import { cn } from '../lib/cn';
import { LogoMark, Wordmark } from '../components/ui/Logo';

const PRICE = '$19.99';

const AUTH_NOTICE: Record<string, string> = {
  denied: 'Sign-in was cancelled on Whop. Nothing was changed.',
  expired: 'That sign-in link expired. Please sign in again.',
  error: "Whop didn't complete the sign-in. Please try again in a moment.",
  unavailable: 'Sign in with Whop is not switched on yet. Please check back shortly.',
};

/** Whop sends buyers to /#/dashboard after checkout: sign them in once, automatically. */
const AUTO_SIGN_IN_KEY = 'pp:auto-sign-in';

function Feature({ icon, title, children, className }: { icon: ReactNode; title: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('bento flex flex-col gap-3', className)}>
      <span className="grid h-10 w-10 place-items-center rounded-2xl bg-accent/[0.12] text-accent">{icon}</span>
      <h3 className="font-display text-base font-semibold tracking-tight">{title}</h3>
      <p className="text-sm leading-relaxed text-muted">{children}</p>
    </div>
  );
}

export function LandingPage() {
  const { me, error } = useAuth();
  const authParam = useMemo(() => new URLSearchParams(window.location.search).get('auth'), []);
  const checkoutUrl = me?.checkoutUrl ?? null;
  const signedIn = !!me?.authenticated;
  const canSignIn = !!me?.signInAvailable;

  // Arriving from Whop's checkout (#/dashboard) without a PropPulse session: go through Sign in
  // with Whop once, which brings the buyer straight back to the dashboard.
  useEffect(() => {
    if (!me || signedIn || !canSignIn || authParam) return;
    if (!/^#\/?dashboard/.test(window.location.hash) || sessionStorage.getItem(AUTO_SIGN_IN_KEY)) return;
    sessionStorage.setItem(AUTO_SIGN_IN_KEY, '1');
    window.location.href = signInUrl();
  }, [me, signedIn, canSignIn, authParam]);

  const trialCta = (big = false) =>
    checkoutUrl ? (
      <a className={cn('pill pill-volt', big && 'h-12 px-6 text-base')} href={checkoutUrl} target="_blank" rel="noopener noreferrer">
        Start 3-day free trial <ArrowRight size={big ? 18 : 15} />
      </a>
    ) : (
      <span className={cn('pill pill-idle cursor-not-allowed opacity-60', big && 'h-12 px-6 text-base')} aria-disabled="true">
        Free trial opens soon
      </span>
    );

  const signInCta = (big = false) =>
    canSignIn ? (
      <a className={cn('pill pill-idle', big && 'h-12 px-6 text-base')} href={signInUrl()}>
        <LogIn size={big ? 18 : 15} /> Sign in with Whop
      </a>
    ) : null;

  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-48 top-[-12%] h-[560px] w-[560px] rounded-full bg-teal/[0.06] blur-[130px]" />
        <div className="absolute -right-48 top-[30%] h-[520px] w-[520px] rounded-full bg-accent/[0.05] blur-[130px]" />
      </div>

      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 pt-[max(env(safe-area-inset-top),16px)] sm:px-6">
        <a href="./" className="flex items-center gap-2.5" aria-label="PropPulse home">
          <LogoMark size={36} />
          <Wordmark className="hidden sm:inline" />
        </a>
        <nav className="flex items-center gap-2" aria-label="Account">
          {signedIn ? (
            <button className="pill pill-ghost" onClick={() => void signOut()}>
              Sign out
            </button>
          ) : (
            signInCta()
          )}
          <span className="hidden sm:inline-flex">{trialCta()}</span>
        </nav>
      </header>

      <main className="mx-auto max-w-6xl px-4 pb-[calc(env(safe-area-inset-bottom)+3rem)] sm:px-6">
        {(authParam && AUTH_NOTICE[authParam]) || error ? (
          <div role="status" className="mt-6 flex items-start gap-2 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm text-amber-100/90">
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" />
            {authParam && AUTH_NOTICE[authParam] ? AUTH_NOTICE[authParam] : "PropPulse couldn't check your sign-in right now. Please refresh in a moment."}
          </div>
        ) : null}

        {signedIn && me && !me.active && (
          <div role="status" className="bento mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="eyebrow">Signed in{me.email ? ` as ${me.email}` : ''}</p>
              <p className="mt-1 font-display text-base font-semibold">Membership: {statusLabel(me)}</p>
              <p className="mt-1 text-sm text-muted">
                {me.status === 'past_due'
                  ? 'Your last payment did not go through. Update your payment method on Whop to get back in.'
                  : 'Start the free trial (or renew) with the same Whop account and your dashboard opens right away.'}
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2">
              {me.status === 'past_due' ? (
                <a className="pill pill-volt" href={me.manageUrl} target="_blank" rel="noopener noreferrer">
                  Update payment
                </a>
              ) : (
                trialCta()
              )}
            </div>
          </div>
        )}

        {/* ------------------------------------------------------------------ hero */}
        <section className="grid items-center gap-10 py-14 sm:py-20 lg:grid-cols-[1.15fr_0.85fr]">
          <div>
            <p className="eyebrow">Sports prop analytics</p>
            <h1 className="mt-3 font-display text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Find the edge in every <span className="text-accent">player prop</span>.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-300 sm:text-lg">
              Hit rates, sharp-line value and live tracking across six leagues, in one fast dashboard. Research every line before you decide, then follow it live.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              {trialCta(true)}
              {!signedIn && signInCta(true)}
            </div>
            <p className="mt-3 text-xs text-muted">3 days free, then {PRICE}/month. Cancel anytime on Whop.</p>
          </div>

          <div className="bento">
            <p className="eyebrow">Inside the dashboard</p>
            <ul className="mt-4 space-y-3">
              {[
                ['Edge Score', '0–100 rating per prop'],
                ['Hit rate', 'Last 5 · 10 · 20 games and season'],
                ['+EV scanner', 'Prices vs. Pinnacle no-vig fair odds'],
                ['Live legs', 'Box-score meter for every pick'],
                ['Games', 'Moneylines, spreads, totals, form and H2H'],
              ].map(([k, v]) => (
                <li key={k} className="bento-inset flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <span className="text-sm font-semibold">{k}</span>
                  <span className="text-right text-xs text-muted">{v}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* ------------------------------------------------------------------ features */}
        <section aria-labelledby="features-title">
          <h2 id="features-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            Everything you need to research a prop
          </h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Feature icon={<BarChart3 size={20} />} title="Hit rates across 6 leagues" className="lg:col-span-2">
              How often each player cleared the line over their last 5, 10 and 20 games and the season, with the opponent's defensive rank alongside.
              <span className="mt-3 flex flex-wrap gap-1.5">
                {LEAGUES.map((l) => (
                  <span key={l.key} className="pill pill-sm pill-idle">
                    {l.emoji} {l.key}
                  </span>
                ))}
              </span>
            </Feature>
            <Feature icon={<Gauge size={20} />} title="0–100 Edge Scores">
              One number that blends hit rate, matchup softness and price value, so the strongest spots rise to the top of the board.
            </Feature>
            <Feature icon={<Scale size={20} />} title="Pinnacle +EV scanner">
              Every sportsbook price compared with Pinnacle's no-vig fair odds on the same line, with the expected value spelled out.
            </Feature>
            <Feature icon={<Radio size={20} />} title="Live box-score tracking">
              Add legs to your picks and watch each one fill a meter from the live box score. It turns green when it hits and red when it can't.
            </Feature>
            <Feature icon={<Layers size={20} />} title="Parlay hit chance">
              Build a slip and see the estimated chance the whole thing cashes, with same-game correlation taken into account.
            </Feature>
            <Feature icon={<CalendarDays size={20} />} title="Games, form and head-to-head" className="sm:col-span-2 lg:col-span-1">
              Schedule, scores and the best moneyline, spread and total across books, plus each team's recent form and past meetings.
            </Feature>
          </div>
        </section>

        {/* ------------------------------------------------------------------ pricing */}
        <section aria-labelledby="pricing-title" className="mt-16 grid items-center gap-8 lg:grid-cols-2">
          <div>
            <h2 id="pricing-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              One plan. Every league.
            </h2>
            <ol className="mt-6 space-y-3 text-sm text-slate-300">
              {[
                'Start the 3-day free trial on Whop.',
                'Sign in with Whop using the same account.',
                'Your dashboard opens. Manage or cancel any time in your Whop hub.',
              ].map((t, i) => (
                <li key={t} className="flex gap-3">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white/[0.06] text-xs font-semibold">{i + 1}</span>
                  {t}
                </li>
              ))}
            </ol>
          </div>
          <div className="bento relative overflow-hidden">
            <div aria-hidden className="absolute -right-16 -top-16 h-48 w-48 rounded-full bg-accent/[0.12] blur-3xl" />
            <p className="eyebrow inline-flex items-center gap-1.5">
              <Sparkles size={12} className="text-accent" /> PropPulse Pro
            </p>
            <p className="mt-3 flex items-end gap-1.5">
              <span className="font-display text-5xl font-semibold tracking-tight num">{PRICE}</span>
              <span className="pb-1.5 text-sm text-muted">/ month</span>
            </p>
            <p className="mt-1 text-sm font-semibold text-accent">3-day free trial</p>
            <ul className="mt-5 space-y-2 text-sm">
              {['NFL, NBA, MLB, NHL, EPL and UFC props', 'Edge Scores, hit rates and splits', '+EV scanner against Pinnacle', 'Live leg tracking and parlay hit chance', 'Games tab with lines, form and H2H'].map((t) => (
                <li key={t} className="flex items-center gap-2">
                  <Check size={15} className="shrink-0 text-pos" />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2">
              {trialCta(true)}
              {!signedIn && signInCta()}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">Billed by Whop. Cancel before the trial ends and you won't be charged.</p>
          </div>
        </section>

        {/* ------------------------------------------------------------------ legal */}
        <footer className="mt-16 border-t border-white/[0.06] pt-6 text-[11px] leading-relaxed text-slate-500">
          <p className="flex items-start gap-2">
            <Activity size={13} className="mt-0.5 shrink-0" />
            <span>
              PropPulse is sports analytics software. It is not a sportsbook: it does not accept, place or settle wagers, and it does not hold funds. Odds come from third-party
              sportsbooks and may change or be out of date. Edge Scores, hit rates, expected value and probabilities are estimates from historical data and do not guarantee any
              outcome. Use PropPulse only where sports betting is legal for you.
            </span>
          </p>
          <p className="mt-3">21+ · Gambling problem? Call 1-800-GAMBLER · Bet responsibly · © {new Date().getFullYear()} PropPulse</p>
        </footer>
      </main>
    </div>
  );
}
