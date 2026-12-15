import { LogIn, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { LogoMark, Wordmark } from '../components/ui/Logo';
import { useAuth } from '../context/AuthContext';
import { signInUrl, signOut, statusLabel } from '../lib/auth';
import { AUTH_NOTICE } from './LandingPage';

/**
 * What the installed app (Home Screen / standalone) shows without an active membership: sign-in
 * only, no marketing page. The browser keeps the full landing page.
 */
export function AppSignIn() {
  const { me, error } = useAuth();
  const authParam = useMemo(() => new URLSearchParams(window.location.search).get('auth'), []);
  const signedIn = !!me?.authenticated;
  const canSignIn = !!me?.signInAvailable;
  const notice = authParam && AUTH_NOTICE[authParam] ? AUTH_NOTICE[authParam] : error ? "PropPulse couldn't check your sign-in right now. Please try again in a moment." : null;

  return (
    <div
      className="relative flex min-h-[100dvh] flex-col items-center justify-center px-6 pb-[max(env(safe-area-inset-bottom),24px)] pt-[max(env(safe-area-inset-top),24px)]"
      data-app-signin
    >
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-40 top-[-10%] h-[420px] w-[420px] rounded-full bg-teal/[0.06] blur-[120px]" />
        <div className="absolute -right-40 bottom-[-10%] h-[420px] w-[420px] rounded-full bg-accent/[0.05] blur-[120px]" />
      </div>

      <div className="w-full max-w-sm">
        <div className="flex flex-col items-center text-center">
          <LogoMark size={64} />
          <Wordmark className="mt-4 !text-[26px]" />
          <p className="mt-2 text-sm text-muted">Sign in to open your dashboard.</p>
        </div>

        {notice && (
          <div role="status" className="mt-6 flex items-start gap-2 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm text-amber-100/90">
            <TriangleAlert size={16} className="mt-0.5 shrink-0 text-warn" />
            {notice}
          </div>
        )}

        <div className="bento mt-6 p-5">
          {signedIn && me && !me.active ? (
            <>
              <p className="eyebrow">Signed in{me.email ? ` as ${me.email}` : ''}</p>
              <p className="mt-1 font-display text-base font-semibold">Membership: {statusLabel(me)}</p>
              <p className="mt-1 text-sm text-muted">
                {me.status === 'past_due'
                  ? 'Your last payment did not go through. Update your payment method on Whop to get back in.'
                  : 'This Whop account has no active PropPulse membership.'}
              </p>
              <div className="mt-4 flex flex-col gap-2">
                {me.status === 'past_due' ? (
                  <a className="pill pill-volt h-12 justify-center text-base" href={me.manageUrl} target="_blank" rel="noopener noreferrer">
                    Update payment
                  </a>
                ) : (
                  me.checkoutUrl && (
                    <a className="pill pill-volt h-12 justify-center text-base" href={me.checkoutUrl} target="_blank" rel="noopener noreferrer">
                      Start or renew membership
                    </a>
                  )
                )}
                <button className="pill pill-ghost justify-center" onClick={() => void signOut()}>
                  Sign out
                </button>
              </div>
            </>
          ) : canSignIn ? (
            <a className="pill pill-volt h-12 w-full justify-center text-base" href={signInUrl()}>
              <LogIn size={18} /> Sign in with Whop
            </a>
          ) : (
            <p className="text-center text-sm text-muted">{me ? 'Sign in is not available right now. Please try again shortly.' : 'Checking your sign-in…'}</p>
          )}
        </div>

        {!signedIn && me?.checkoutUrl && (
          <p className="mt-4 text-center text-xs text-muted">
            No membership yet?{' '}
            <a className="font-semibold text-accent underline-offset-2 hover:underline" href={me.checkoutUrl} target="_blank" rel="noopener noreferrer">
              Start the 3-day free trial
            </a>
          </p>
        )}

        <p className="mt-8 text-center">
          <a className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-300" href="./#/admin">
            <ShieldCheck size={13} /> Owner sign-in
          </a>
        </p>
        <p className="mt-4 text-center text-[10px] leading-relaxed text-slate-600">21+ · Gambling problem? Call 1-800-GAMBLER · PropPulse is analytics software, not a sportsbook.</p>
      </div>
    </div>
  );
}
