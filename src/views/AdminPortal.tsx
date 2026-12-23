import { Activity, AlertTriangle, ArrowRight, Database, KeyRound, LayoutDashboard, LoaderCircle, LogOut, Megaphone, RefreshCw, ShieldCheck, Users } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../context/AuthContext';
import { fmtDate, signOut, statusLabel } from '../lib/auth';
import { cn } from '../lib/cn';
import { API_BASE } from '../lib/dataSource';
import { LogoMark, Wordmark } from '../components/ui/Logo';
import { ModelCheck } from '../components/admin/ModelCheck';

interface Subscriber {
  email: string;
  name: string;
  status: string;
  cancelAtPeriodEnd: boolean;
  trialEndsAt: string | null;
  currentPeriodEnd: string | null;
  updatedAt: string | null;
}

interface SyncRow {
  provider: string;
  sport: string;
  status: string;
  finishedAt: string | null;
  quotaRemaining: number | null;
  message: string | null;
}

interface AdminMe {
  ok: boolean;
  authenticated: boolean;
  email: string | null;
  configured: boolean;
  stats?: {
    members: { active: number; trialing: number; pastDue: number; canceled: number; other: number; total: number };
    subscribers: Subscriber[];
    sync: SyncRow[];
    quotaRemaining: number | null;
    latestSnapshotAt: string | null;
    trackedPlayers: number;
    liveProps: number;
    dataQuality?: {
      checkedAt: string;
      level: 'ok' | 'warn' | 'error' | 'unknown';
      issues: { code: string; severity: 'error' | 'warn' | 'info'; sport: string | null; count: number; title: string; detail: string; examples: string[] }[];
    };
    whop: { signIn: boolean; apiKey: boolean; webhook: boolean; checkout: boolean };
  };
}

const MONTHLY = 19.99;

async function call<T>(path: string, body?: unknown): Promise<{ status: number; json: T & { ok?: boolean; error?: string } }> {
  const res = await fetch(`${API_BASE}/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const json = (await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }))) as T & { ok?: boolean; error?: string };
  return { status: res.status, json };
}

const ago = (iso: string | null) => {
  if (!iso) return '—';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} d ago`;
};

const STATUS_CLS: Record<string, string> = {
  active: 'bg-pos/15 text-pos',
  trialing: 'bg-teal/15 text-teal',
  past_due: 'bg-warn/15 text-warn',
  canceled: 'bg-neg/15 text-neg',
  expired: 'bg-neg/15 text-neg',
};

function Shell({ children }: { children: ReactNode }) {
  return (
    <div className="relative min-h-screen overflow-x-clip">
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-48 top-[-12%] h-[520px] w-[520px] rounded-full bg-accent/[0.05] blur-[130px]" />
      </div>
      <div className="mx-auto max-w-6xl px-4 pb-[calc(env(safe-area-inset-bottom)+3rem)] pt-[max(env(safe-area-inset-top),16px)] sm:px-6">{children}</div>
    </div>
  );
}

// ------------------------------------------------------------------------------------ sign-in

function AdminLogin({ onDone, configured }: { onDone: () => void; configured: boolean }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { status, json } = await call<{ email: string }>('admin-login.php', { email, password });
      if (status === 200 && json.ok) {
        setPassword('');
        onDone();
      } else {
        setError(json.error ?? 'Invalid credentials');
      }
    } catch {
      setError("Couldn't reach PropPulse. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <div className="grid min-h-[80vh] place-items-center">
        <form onSubmit={submit} className="bento w-full max-w-sm" aria-labelledby="admin-login-title">
          <div className="flex items-center gap-2.5">
            <LogoMark size={34} />
            <div>
              <p className="eyebrow">PropPulse</p>
              <h1 id="admin-login-title" className="font-display text-lg font-semibold">
                Owner sign-in
              </h1>
            </div>
          </div>
          {!configured && (
            <p className="mt-4 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-xs leading-relaxed text-amber-100/90">
              The owner account is not set up on this server yet.
            </p>
          )}
          <label className="mt-5 block text-xs font-semibold text-slate-300" htmlFor="admin-email">
            Email
          </label>
          <input id="admin-email" className="field mt-1.5" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          <label className="mt-3 block text-xs font-semibold text-slate-300" htmlFor="admin-password">
            Password
          </label>
          <input id="admin-password" className="field mt-1.5" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          {error && (
            <p role="alert" className="mt-3 text-sm text-neg">
              {error}
            </p>
          )}
          <button className="pill pill-volt mt-5 w-full" type="submit" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : null} Sign In
          </button>
        </form>
      </div>
    </Shell>
  );
}

// ------------------------------------------------------------------------------------ panel

function Kpi({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: string; tone?: string }) {
  return (
    <div className="bento-inset p-4">
      <p className="eyebrow">{label}</p>
      <p className={cn('mt-2 font-display text-3xl font-semibold tracking-tight num', tone)}>{value}</p>
      {sub && <p className="mt-1 text-[11px] text-muted">{sub}</p>}
    </div>
  );
}

function Credentials({ email, onSaved }: { email: string; onSaved: () => void }) {
  const [currentPassword, setCurrent] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (newPassword && newPassword !== confirm) {
      setMsg({ ok: false, text: "The new passwords don't match." });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { status, json } = await call<{ email: string }>('admin-update.php', { currentPassword, newEmail: newEmail.trim(), newPassword });
      if (status === 200 && json.ok) {
        setMsg({ ok: true, text: `Saved. Owner sign-in is now ${json.email}.` });
        setCurrent('');
        setNewEmail('');
        setNewPassword('');
        setConfirm('');
        onSaved();
      } else {
        setMsg({ ok: false, text: json.error ?? 'Could not save.' });
      }
    } catch {
      setMsg({ ok: false, text: "Couldn't reach PropPulse." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="bento" aria-labelledby="creds-title">
      <h2 id="creds-title" className="bento-title">
        <KeyRound size={16} className="text-accent" /> Owner credentials
      </h2>
      <p className="bento-sub mt-1">Signed in as {email}. Changing either value signs out every other owner session.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-xs font-semibold text-slate-300">
          New email
          <input className="field mt-1.5" type="email" autoComplete="username" placeholder={email} value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
        </label>
        <span className="hidden sm:block" />
        <label className="text-xs font-semibold text-slate-300">
          New password
          <input className="field mt-1.5" type="password" autoComplete="new-password" minLength={12} maxLength={72} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-300">
          Confirm new password
          <input className="field mt-1.5" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <label className="text-xs font-semibold text-slate-300 sm:col-span-2">
          Current password (required)
          <input className="field mt-1.5" type="password" autoComplete="current-password" required value={currentPassword} onChange={(e) => setCurrent(e.target.value)} />
        </label>
      </div>
      {msg && (
        <p role="status" className={cn('mt-3 text-sm', msg.ok ? 'text-pos' : 'text-neg')}>
          {msg.text}
        </p>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="pill pill-volt" type="submit" disabled={busy || (!newEmail.trim() && !newPassword)}>
          {busy && <LoaderCircle size={15} className="animate-spin" />} Save changes
        </button>
        <button className="pill pill-ghost" type="button" onClick={() => void signOut()}>
          <LogOut size={15} /> Sign Out
        </button>
      </div>
    </form>
  );
}

function Panel({ data, reload, loading }: { data: AdminMe; reload: () => void; loading: boolean }) {
  const s = data.stats!;
  const m = s.members;
  const paying = m.active;
  const setupMissing = Object.entries({ 'Sign in with Whop': s.whop.signIn, 'Whop API key': s.whop.apiKey, 'Webhook secret': s.whop.webhook, 'Checkout link': s.whop.checkout })
    .filter(([, ok]) => !ok)
    .map(([k]) => k);

  return (
    <Shell>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <LogoMark size={36} />
          <Wordmark className="hidden sm:inline" />
          <span className="pill pill-sm pill-violet">
            <ShieldCheck size={13} /> Owner / Admin
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="pill pill-idle" onClick={reload} disabled={loading} aria-label="Refresh control panel">
            <RefreshCw size={15} className={cn(loading && 'animate-spin')} /> Refresh
          </button>
          <a className="pill pill-idle" href="/marketing">
            <Megaphone size={15} /> Marketing
          </a>
          <a className="pill pill-volt" href="./#/dashboard">
            <LayoutDashboard size={15} /> Open dashboard <ArrowRight size={15} />
          </a>
        </div>
      </header>

      <h1 className="mt-8 font-display text-3xl font-semibold tracking-tight">Control panel</h1>
      <p className="mt-1 text-sm text-muted">Full dashboard access with this sign-in; no Whop subscription needed.</p>

      {setupMissing.length > 0 && (
        <p role="status" className="mt-4 rounded-2xl border border-warn/25 bg-warn/[0.08] p-3 text-sm text-amber-100/90">
          Whop is not fully connected yet. Missing on the server: {setupMissing.join(', ')}.
        </p>
      )}

      <section className="bento mt-6" aria-labelledby="subs-title">
        <h2 id="subs-title" className="bento-title">
          <Users size={16} className="text-accent" /> Subscribers & revenue
        </h2>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Kpi label="Active" value={m.active} tone="text-pos" sub="Paying members" />
          <Kpi label="3-day trials" value={m.trialing} tone="text-teal" />
          <Kpi label="Past due" value={m.pastDue} tone={m.pastDue ? 'text-warn' : undefined} />
          <Kpi label="Canceled" value={m.canceled} sub="Canceled or expired" />
          <Kpi label="Est. MRR" value={`$${(paying * MONTHLY).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} sub={`${paying} × $${MONTHLY}/mo, list price`} />
        </div>
        <div className="mt-5 overflow-x-auto">
          {s.subscribers.length ? (
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="text-[11px] uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-2 pr-3 font-semibold">Email</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Trial ends</th>
                  <th className="py-2 pr-3 font-semibold">Renews / ends</th>
                  <th className="py-2 font-semibold">Updated</th>
                </tr>
              </thead>
              <tbody>
                {s.subscribers.map((r, i) => (
                  <tr key={`${r.email}-${i}`} className="border-t border-white/[0.06]">
                    <td className="max-w-[220px] truncate py-2 pr-3">{r.email || <span className="text-muted">(no email yet)</span>}</td>
                    <td className="py-2 pr-3">
                      <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', STATUS_CLS[r.status] ?? 'bg-white/[0.06] text-slate-300')}>
                        {statusLabel({ isAdmin: false, status: r.status, cancelAtPeriodEnd: r.cancelAtPeriodEnd, active: false })}
                      </span>
                    </td>
                    <td className="py-2 pr-3 num text-slate-300">{fmtDate(r.trialEndsAt)}</td>
                    <td className="py-2 pr-3 num text-slate-300">{fmtDate(r.currentPeriodEnd)}</td>
                    <td className="py-2 text-muted">{ago(r.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted">No subscribers yet. Members appear here after they sign in with Whop or when Whop sends a membership webhook.</p>
          )}
        </div>
      </section>

      <section className="bento mt-4" aria-labelledby="sync-title">
        <h2 id="sync-title" className="bento-title">
          <Activity size={16} className="text-accent" /> System & PropLine sync health
        </h2>
        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Kpi label="Latest odds" value={ago(s.latestSnapshotAt)} sub={s.latestSnapshotAt ? new Date(s.latestSnapshotAt).toLocaleString() : 'No snapshot yet'} />
          <Kpi label="Live props" value={s.liveProps.toLocaleString()} sub="Player × market with prices" />
          <Kpi label="Tracked players" value={s.trackedPlayers.toLocaleString()} />
          <Kpi label="PropLine quota" value={s.quotaRemaining === null ? '—' : s.quotaRemaining.toLocaleString()} sub="Requests left today (latest run)" />
        </div>
        <ul className="mt-4 divide-y divide-white/[0.06] text-sm">
          {s.sync.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
              <Database size={13} className="text-muted" />
              <span className="font-semibold">{r.provider}</span>
              <span className="text-muted">{r.sport}</span>
              <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', r.status === 'ok' ? 'bg-pos/15 text-pos' : r.status === 'error' ? 'bg-neg/15 text-neg' : 'bg-white/[0.06] text-slate-300')}>
                {r.status}
              </span>
              <span className="text-muted">{ago(r.finishedAt)}</span>
              {r.message && <span className="w-full truncate text-[11px] text-muted sm:w-auto sm:flex-1">{r.message}</span>}
            </li>
          ))}
        </ul>
      </section>

      {s.dataQuality && (
        <section className="bento mt-4" aria-labelledby="dq-title">
          <h2 id="dq-title" className="bento-title">
            <AlertTriangle size={16} className={cn(s.dataQuality.level === 'error' ? 'text-neg' : s.dataQuality.level === 'warn' ? 'text-warn' : 'text-accent')} /> Data quality
          </h2>
          <p className="mt-1 text-xs text-muted">Checked {ago(s.dataQuality.checkedAt)}: odds freshness, prices, schedule, player/team matches, box scores, syncs and PropLine quota.</p>
          {s.dataQuality.issues.length ? (
            <ul className="mt-3 space-y-2">
              {s.dataQuality.issues.map((i) => (
                <li key={`${i.code}:${i.sport ?? ''}`} className="bento-inset p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', i.severity === 'error' ? 'bg-neg/15 text-neg' : i.severity === 'warn' ? 'bg-warn/15 text-warn' : 'bg-white/[0.06] text-slate-300')}>
                      {i.severity}
                    </span>
                    <span className="font-semibold">
                      {i.sport ? `${i.sport} · ` : ''}
                      {i.title}
                    </span>
                    {i.count > 0 && <span className="text-xs text-muted num">{i.count}</span>}
                  </div>
                  <p className="mt-1 text-xs text-muted">{i.detail}</p>
                  {i.examples.length > 0 && <p className="mt-1 text-[11px] text-slate-400">e.g. {i.examples.join(' · ')}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-pos">No missing or stale data detected.</p>
          )}
        </section>
      )}

      <ModelCheck />

      <div className="mt-4">
        <Credentials email={data.email ?? ''} onSaved={reload} />
      </div>
    </Shell>
  );
}

export function AdminPortal() {
  const { refresh } = useAuth();
  const [data, setData] = useState<AdminMe | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const { status, json } = await call<AdminMe>('admin-me.php');
      if (status !== 200 || !json.ok) throw new Error(json.error ?? `HTTP ${status}`);
      setData(json);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    document.title = 'PropPulse · Owner';
    void load();
  }, [load]);

  if (!data) {
    return (
      <Shell>
        <div className="grid min-h-[80vh] place-items-center text-sm text-muted">
          {error ? (
            <div className="text-center">
              <p>Couldn't load the control panel.</p>
              <button className="pill pill-idle mt-3" onClick={() => void load()}>
                Try again
              </button>
            </div>
          ) : (
            <LoaderCircle className="animate-spin" />
          )}
        </div>
      </Shell>
    );
  }
  if (!data.authenticated) {
    return (
      <AdminLogin
        configured={data.configured}
        onDone={() => {
          void load();
          void refresh();
        }}
      />
    );
  }
  return (
    <Panel
      data={data}
      loading={loading}
      reload={() => {
        void load();
        void refresh();
      }}
    />
  );
}
