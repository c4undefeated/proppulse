import { Activity, ArrowRight, BarChart3, CalendarDays, Check, Gauge, Layers, LineChart, ListChecks, LogIn, Radio, Scale, Search, Sparkles, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EdgeParts, EvCompare, FormSample, HitTiles, LiveMeterSample, ParlaySample, SamplePropPreview, SampleTag } from '../components/landing/SampleVisuals';
import { LogoMark, Wordmark } from '../components/ui/Logo';
import { MiniBars } from '../components/ui/MiniBars';
import { useAuth } from '../context/AuthContext';
import { LEAGUES } from '../data/constants';
import type { Sport } from '../data/types';
import { MembershipRecovery } from '../components/account/MembershipRecovery';
import { membershipAction, signInUrl, signOut } from '../lib/auth';
import { cn } from '../lib/cn';
import { API_BASE } from '../lib/dataSource';
import { loadSample, type Sample } from '../lib/landingSample';

const PRICE = '$19.99';
const WHOP_HUB = 'https://whop.com/hub/';

export const AUTH_NOTICE: Record<string, string> = {
  denied: 'Sign-in was cancelled on Whop. Nothing was changed.',
  expired: 'That sign-in link expired. Please sign in again.',
  error: "Whop didn't complete the sign-in. Please try again in a moment.",
  unavailable: 'Sign in with Whop is not switched on yet. Please check back shortly.',
};

/** Whop sends buyers to /#/dashboard after checkout: sign them in once, automatically. */
const AUTO_SIGN_IN_KEY = 'pp:auto-sign-in';

interface CoverageLeague {
  sport: Sport;
  props: number;
  sharpProps: number;
  books: number;
  games: number;
}
interface Coverage {
  ok: boolean;
  source: 'mysql' | 'mock';
  latestAt: string | null;
  leagues: CoverageLeague[];
}

/** Real counts from the server's PropLine data. Shown only when they come from the live database. */
function useCoverage(): Coverage | null {
  const [cov, setCov] = useState<Coverage | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`${API_BASE}/coverage.php`, { signal: ctl.signal, credentials: 'same-origin' })
      .then((r) => (r.ok ? (r.json() as Promise<Coverage>) : null))
      .then((c) => {
        if (c?.ok && c.source === 'mysql' && Array.isArray(c.leagues) && c.leagues.some((l) => l.props > 0 || l.games > 0)) setCov(c);
      })
      .catch(() => undefined);
    return () => ctl.abort();
  }, []);
  return cov;
}

/** undefined while loading, null if the demo dataset gave no usable sample. */
function useSample(): Sample | null | undefined {
  const [s, setS] = useState<Sample | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    loadSample()
      .then((x) => alive && setS(x))
      .catch(() => alive && setS(null));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}

const ago = (iso: string | null) => {
  if (!iso) return null;
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  if (!Number.isFinite(m) || m < 0) return null;
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

function leagueStatus(l: CoverageLeague): { text: string; on: boolean } {
  if (l.props > 0) return { text: `${l.props.toLocaleString()} props${l.games > 0 ? ` · ${l.games} games` : ''}`, on: true };
  if (l.games > 0) return { text: `${l.games} ${l.sport === 'UFC' ? 'fights' : 'games'} · lines only`, on: true };
  return { text: 'No upcoming lines', on: false };
}

function CoverageStrip({ cov }: { cov: Coverage }) {
  const sharp = cov.leagues.reduce((a, l) => a + l.sharpProps, 0);
  const updated = ago(cov.latestAt);
  return (
    <section aria-labelledby="coverage-title" className="bento p-4 sm:p-5" data-coverage>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="coverage-title" className="eyebrow inline-flex items-center gap-1.5">
          <span className="h-1.5 w-1.5 rounded-full bg-pos" aria-hidden /> On the board now
        </h2>
        <p className="text-[11px] text-muted">
          Live counts from our odds feed{updated ? ` · updated ${updated}` : ''}
          {sharp > 0 ? ` · Pinnacle prices on ${sharp.toLocaleString()} props` : ''}
        </p>
      </div>
      <ul className="mt-3 grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-6">
        {LEAGUES.map((lg) => {
          const l = cov.leagues.find((x) => x.sport === lg.key);
          if (!l) return null;
          const st = leagueStatus(l);
          return (
            <li key={lg.key} className={cn('bento-inset px-3 py-2', !st.on && 'opacity-60')}>
              <p className="text-xs font-semibold">
                {lg.emoji} {lg.key}
              </p>
              <p className="mt-0.5 truncate text-[11px] text-muted num">{st.text}</p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Feature({ icon, title, children, visual, className }: { icon: ReactNode; title: string; children: ReactNode; visual?: ReactNode; className?: string }) {
  return (
    <div className={cn('bento flex flex-col gap-3 p-4 sm:p-5', className)}>
      <div className="flex items-center gap-3">
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent/[0.12] text-accent">{icon}</span>
        <h3 className="font-display text-base font-semibold tracking-tight">{title}</h3>
      </div>
      <p className="text-sm leading-relaxed text-muted">{children}</p>
      {visual ? <div className="mt-auto rounded-2xl border border-white/[0.05] bg-black/20 p-3">{visual}</div> : null}
    </div>
  );
}

export function LandingPage() {
  const { me, error } = useAuth();
  const authParam = useMemo(() => new URLSearchParams(window.location.search).get('auth'), []);
  const checkoutUrl = me?.checkoutUrl ?? null;
  const signedIn = !!me?.authenticated;
  const canSignIn = !!me?.signInAvailable;
  const sample = useSample();
  const coverage = useCoverage();

  // Arriving from Whop's checkout (#/dashboard) without a PropPulse session: go through Sign in
  // with Whop once, which brings the buyer straight back to the dashboard.
  useEffect(() => {
    if (!me || signedIn || !canSignIn || authParam) return;
    if (!/^#\/?dashboard/.test(window.location.hash) || sessionStorage.getItem(AUTO_SIGN_IN_KEY)) return;
    sessionStorage.setItem(AUTO_SIGN_IN_KEY, '1');
    window.location.href = signInUrl();
  }, [me, signedIn, canSignIn, authParam]);

  // Compact sticky trial button on phones: only once the hero buttons have scrolled away, and
  // hidden again over the pricing section (which has its own).
  const heroCtaRef = useRef<HTMLDivElement>(null);
  const pricingRef = useRef<HTMLElement>(null);
  const [heroVisible, setHeroVisible] = useState(true);
  const [pricingVisible, setPricingVisible] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === heroCtaRef.current) setHeroVisible(e.isIntersecting);
        if (e.target === pricingRef.current) setPricingVisible(e.isIntersecting);
      }
    });
    if (heroCtaRef.current) io.observe(heroCtaRef.current);
    if (pricingRef.current) io.observe(pricingRef.current);
    return () => io.disconnect();
  }, []);
  const showSticky = !!checkoutUrl && (!(signedIn && me && !me.active) || membershipAction(me).primary === 'checkout') && !heroVisible && !pricingVisible && !(signedIn && me?.status === 'past_due');

  // A signed-in member without access sees checkout only once Whop has confirmed there is no
  // membership (MembershipRecovery offers Refresh membership first): never straight to checkout.
  const checkoutAllowed = !(signedIn && me && !me.active) || membershipAction(me).showCheckout;
  const trialCta = (big = false) =>
    !checkoutAllowed ? null : checkoutUrl ? (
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
        <LogIn size={big ? 18 : 15} />
        <span>
          Sign in<span className={cn(!big && 'hidden min-[420px]:inline')}> with Whop</span>
        </span>
      </a>
    ) : null;

  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-48 top-[-12%] h-[560px] w-[560px] rounded-full bg-teal/[0.06] blur-[130px]" />
        <div className="absolute -right-48 top-[30%] h-[520px] w-[520px] rounded-full bg-accent/[0.05] blur-[130px]" />
      </div>

      <header className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 pt-[max(env(safe-area-inset-top),16px)] sm:px-6">
        <a href="./" className="flex min-w-0 items-center gap-2" aria-label="PropPulse home">
          <LogoMark size={32} />
          <Wordmark />
        </a>
        <nav className="flex shrink-0 items-center gap-2" aria-label="Account">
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

      <main className="mx-auto max-w-6xl px-4 pb-[calc(env(safe-area-inset-bottom)+5rem)] sm:px-6 sm:pb-[calc(env(safe-area-inset-bottom)+3rem)]">
        {(authParam && AUTH_NOTICE[authParam]) || error ? (
          <div role="status" className="mt-6 flex items-start gap-2 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm text-amber-100/90">
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" />
            {authParam && AUTH_NOTICE[authParam] ? AUTH_NOTICE[authParam] : "PropPulse couldn't check your sign-in right now. Please refresh in a moment."}
          </div>
        ) : null}

        {signedIn && me && !me.active && (
          <div role="status" className="bento mt-6">
            <MembershipRecovery me={me} layout="inline" checkoutLabel="Start free trial or renew" />
          </div>
        )}

        {/* ------------------------------------------------------------------ hero */}
        <section className="grid items-center gap-8 pb-10 pt-12 sm:gap-12 sm:py-16 lg:grid-cols-[1.08fr_0.92fr]">
          <div>
            <p className="eyebrow inline-flex items-center gap-2"><span className="h-1.5 w-1.5 rounded-full bg-pos shadow-[0_0_10px_rgba(74,222,128,0.7)]" aria-hidden /> Sports prop research, backed by live odds</p>
            <h1 className="mt-4 max-w-[13ch] font-display text-[2.55rem] font-semibold leading-[1.02] tracking-[-0.045em] sm:text-6xl lg:text-[4.15rem]">
              Find the edge in every <span className="text-accent">player prop</span>.
            </h1>
            <p className="mt-4 max-w-xl text-[15px] leading-relaxed text-slate-300 sm:mt-5 sm:text-lg">
              Compare recent performance, matchup context and sportsbook prices against Pinnacle’s no-vig line. Research each prop, build your slip and track it live.
            </p>
            <div ref={heroCtaRef} className="mt-7 flex flex-wrap items-center gap-3 sm:mt-8">
              {trialCta(true)}
              {!signedIn && signInCta(true)}
            </div>
            <p className="mt-3 text-xs leading-relaxed text-muted">3 days free, then {PRICE}/month. Secure checkout and billing through Whop · cancel anytime.</p>
            <ul className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-slate-300" aria-label="PropPulse highlights">
              <li className="inline-flex items-center gap-2"><Check size={14} className="text-pos" /> 6 leagues</li>
              <li className="inline-flex items-center gap-2"><Check size={14} className="text-pos" /> Odds and edge research</li>
              <li className="inline-flex items-center gap-2"><Check size={14} className="text-pos" /> Live pick tracking</li>
            </ul>
          </div>

          {sample === undefined ? (
            <div className="bento h-[330px] animate-pulse bg-white/[0.02]" aria-hidden />
          ) : sample ? (
            <SamplePropPreview s={sample} />
          ) : null}
        </section>

        {coverage && <CoverageStrip cov={coverage} />}

        {/* ------------------------------------------------------------------ features */}
        <section aria-labelledby="features-title" className="mt-16 sm:mt-20">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="features-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              Everything you need to research a prop
            </h2>
            {sample && <SampleTag />}
          </div>
          {sample && <p className="mt-2 text-xs text-muted">Card previews use PropPulse's demo dataset: simulated players, stats and prices, not live odds or picks.</p>}
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <Feature
              icon={<BarChart3 size={18} />}
              title="Hit rates: L5 · L10 · L20"
              visual={
                sample && (
                  <div className="space-y-2.5">
                    <HitTiles s={sample} compact />
                    <MiniBars values={sample.recent} line={sample.line} side={sample.side} height={28} />
                  </div>
                )
              }
            >
              How often a player cleared the line over the last 5, 10 and 20 games and the season, with the opponent's defensive rank alongside.
            </Feature>
            <Feature icon={<Gauge size={18} />} title="0–100 Edge Score" visual={sample && <EdgeParts s={sample} />}>
              One number from hit rate, matchup softness and price value, so the strongest spots rise to the top of the board.
            </Feature>
            <Feature icon={<Scale size={18} />} title="Odds vs. Pinnacle no-vig" visual={sample && <EvCompare s={sample} />}>
              Each sportsbook's price on the same line next to Pinnacle's no-vig fair odds, with expected value spelled out.
            </Feature>
            <Feature icon={<Radio size={18} />} title="Live box-score tracking" visual={sample && <LiveMeterSample s={sample} />}>
              Add legs to your slip and watch each fill a meter from the live box score: green when it hits, red when it can't.
            </Feature>
            <Feature icon={<Layers size={18} />} title="Parlay hit chance" visual={sample?.parlay && <ParlaySample s={sample} />}>
              Build a slip and see the estimated chance the whole thing cashes, adjusted for same-game correlation.
            </Feature>
            <Feature icon={<CalendarDays size={18} />} title="Games, form and head-to-head" visual={sample?.form && <FormSample s={sample} />}>
              Schedule, scores and the best moneyline, spread and total across books, plus each team's recent form and past meetings.
            </Feature>
          </div>
        </section>

        {/* ------------------------------------------------------------------ how it works */}
        <section aria-labelledby="how-title" className="mt-16 sm:mt-20">
          <h2 id="how-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
            How it works
          </h2>
          <ol className="mt-6 grid gap-3 sm:grid-cols-3">
            {(
              [
                [<Search size={17} key="i" />, 'Find a player or browse props', 'Search any player, or scan the board by league, market and Edge Score.'],
                [<LineChart size={17} key="i" />, 'Research the numbers', 'Hit rates, matchup data and every book’s price against the sharp line.'],
                [<ListChecks size={17} key="i" />, 'Build a slip, track it', 'Collect legs into a research slip, see its hit chance and follow each leg live.'],
              ] as const
            ).map(([icon, t, d], i) => (
              <li key={t} className="bento flex gap-3 p-4">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-accent/[0.12] text-accent" aria-hidden>
                  {icon}
                </span>
                <div>
                  <p className="text-sm font-semibold">
                    <span className="text-muted num">{i + 1}.</span> {t}
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-muted">{d}</p>
                </div>
              </li>
            ))}
          </ol>
        </section>

        {/* ------------------------------------------------------------------ pricing */}
        <section ref={pricingRef} aria-labelledby="pricing-title" className="mt-16 grid items-start gap-8 border-t border-white/[0.06] pt-12 sm:mt-20 sm:pt-16 lg:grid-cols-2">
          <div>
            <h2 id="pricing-title" className="font-display text-2xl font-semibold tracking-tight sm:text-3xl">
              One plan. Every league. Every feature.
            </h2>
            <dl className="mt-6 space-y-4 text-sm">
              {[
                ['How the trial works', `Start on Whop and get full access for 3 days. If you don't cancel, it renews at ${PRICE}/month until you do.`],
                ['Billing', 'Payments are handled by Whop. PropPulse never sees or stores your card details.'],
                ['Cancelling', 'Cancel any time in your Whop hub (whop.com/hub). Cancel before the trial ends and you won’t be charged.'],
                ['Getting in', 'After checkout, use Sign in with Whop with the same account and your dashboard opens.'],
              ].map(([k, v]) => (
                <div key={k}>
                  <dt className="font-semibold">{k}</dt>
                  <dd className="mt-1 leading-relaxed text-muted">{v}</dd>
                </div>
              ))}
            </dl>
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
              {[
                'All leagues: NFL, NBA, MLB, NHL, EPL and UFC',
                'Every feature, no add-ons or tiers',
                'Edge Scores, L5/L10/L20 hit rates and matchups',
                'Odds comparison and +EV vs. Pinnacle',
                'Live leg tracking and parlay hit chance',
                'Games tab with lines, form and H2H',
              ].map((t) => (
                <li key={t} className="flex items-start gap-2">
                  <Check size={15} className="mt-0.5 shrink-0 text-pos" />
                  {t}
                </li>
              ))}
            </ul>
            <div className="mt-6 flex flex-wrap gap-2">
              {trialCta(true)}
              {!signedIn && signInCta()}
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-muted">
              Billed monthly by Whop. Manage or cancel at{' '}
              <a className="underline decoration-white/20 underline-offset-2 hover:text-text" href={WHOP_HUB} target="_blank" rel="noopener noreferrer">
                whop.com/hub
              </a>
              . Props show up for each league once sportsbooks post them, so a league in its off-season has none.
            </p>
          </div>
        </section>

        {/* ------------------------------------------------------------------ legal */}
        <footer className="mt-16 border-t border-white/[0.06] pt-6 text-[11px] leading-relaxed text-slate-500">
          <p className="flex items-start gap-2">
            <Activity size={13} className="mt-0.5 shrink-0" />
            <span>
              PropPulse is sports analytics software. It is not a sportsbook: it does not accept, place or settle wagers, and it does not hold funds. Odds come from third-party
              sportsbooks and may change or be out of date. Edge Scores, hit rates, expected value and probabilities are estimates from historical data and do not guarantee any
              outcome. Previews marked "Sample data" are built from simulated data. Use PropPulse only where sports betting is legal for you.
            </span>
          </p>
          <p className="mt-3">
            21+ · Gambling problem? Call 1-800-GAMBLER · Bet responsibly · © {new Date().getFullYear()} PropPulse ·{' '}
            {/* The installed app has no address bar: this is how the owner reaches /admin from it. */}
            <a className="underline decoration-white/15 underline-offset-2 hover:text-slate-300" href="./#/admin">
              Owner sign-in
            </a>
          </p>
        </footer>
      </main>

      {/* ------------------------------------------------------------------ sticky mobile CTA */}
      {checkoutUrl && (
        <div
          className={cn(
            'fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-ink/90 px-4 pb-[max(env(safe-area-inset-bottom),10px)] pt-2.5 backdrop-blur-md transition-transform duration-300 sm:hidden',
            showSticky ? 'translate-y-0' : 'pointer-events-none translate-y-full',
          )}
          aria-hidden={!showSticky}
          data-sticky
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs leading-tight text-muted">
              <span className="block font-semibold text-text">3 days free</span>then {PRICE}/mo
            </p>
            <a className="pill pill-volt" href={checkoutUrl} target="_blank" rel="noopener noreferrer" tabIndex={showSticky ? 0 : -1}>
              Start free trial <ArrowRight size={15} />
            </a>
          </div>
        </div>
      )}
    </div>
  );
}
