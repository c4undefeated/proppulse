import { Activity, ArrowLeft, CalendarClock, CheckCircle2, Clock3, Image, Megaphone, RefreshCw, Send, Settings2, ShieldCheck, Sparkles, Trophy, TrendingUp, Webhook, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { API_BASE } from '../lib/dataSource';
import { LogoMark, Wordmark } from '../components/ui/Logo';
import { cn } from '../lib/cn';

type CampaignKey = 'daily_edge' | 'green_recap' | 'weekly_report';
interface MarketingSettings {
  campaigns: Record<CampaignKey, { enabled: boolean; time: string; timezone: string }>;
  webhookUrl: string;
  channels: { threads: boolean; facebook: boolean; x: boolean; whop: boolean };
  requireApproval: boolean;
}
interface ApiResponse { ok: boolean; authenticated?: boolean; settings?: MarketingSettings; error?: string; }

const DEFAULTS: MarketingSettings = {
  campaigns: {
    daily_edge: { enabled: false, time: '16:00', timezone: 'America/New_York' },
    green_recap: { enabled: false, time: '23:30', timezone: 'America/New_York' },
    weekly_report: { enabled: false, time: '12:00', timezone: 'America/New_York' },
  },
  webhookUrl: '',
  channels: { threads: false, facebook: false, x: false, whop: false },
  requireApproval: true,
};

async function request(body?: unknown): Promise<{ status: number; data: ApiResponse }> {
  const response = await fetch(`${API_BASE}/marketing.php`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` })) };
}

function Metric({ label, value, detail, icon: Icon }: { label: string; value: string; detail: string; icon: typeof Activity }) {
  return <div className="bento-inset p-4"><div className="flex items-center justify-between"><span className="eyebrow">{label}</span><Icon size={17} className="text-accent" /></div><p className="mt-3 font-display text-2xl font-semibold num">{value}</p><p className="mt-1 text-xs text-muted">{detail}</p></div>;
}

function CampaignCard({ title, description, icon: Icon, campaign, onChange }: {
  title: string; description: string; icon: typeof Activity;
  campaign: MarketingSettings['campaigns'][CampaignKey];
  onChange: (next: MarketingSettings['campaigns'][CampaignKey]) => void;
}) {
  return <section className="bento">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-3"><div className="grid h-10 w-10 shrink-0 place-items-center rounded-2xl border border-accent/20 bg-accent/[0.08]"><Icon size={19} className="text-accent" /></div><div><h3>{title}</h3><p className="bento-sub mt-1 max-w-xl">{description}</p></div></div>
      <button type="button" role="switch" aria-checked={campaign.enabled} onClick={() => onChange({ ...campaign, enabled: !campaign.enabled })} className={cn('relative h-7 w-12 rounded-full border transition', campaign.enabled ? 'border-accent bg-accent/80' : 'border-white/15 bg-white/10')}><span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all', campaign.enabled ? 'left-[25px]' : 'left-0.5')} /></button>
    </div>
    <div className="mt-4 flex flex-wrap items-end gap-3">
      <label className="text-xs font-semibold text-slate-300">Posting time <input className="field mt-1.5 block w-36" type="time" value={campaign.time} onChange={e => onChange({ ...campaign, time: e.target.value })} /></label>
      <span className="pb-2 text-xs text-muted">Eastern Time · {campaign.timezone}</span>
      <span className={cn('ml-auto rounded-full px-2.5 py-1 text-[11px] font-semibold', campaign.enabled ? 'bg-pos/10 text-pos' : 'bg-white/[0.05] text-muted')}>{campaign.enabled ? 'Enabled in settings' : 'Paused'}</span>
    </div>
  </section>;
}

export function AdminMarketing() {
  const [settings, setSettings] = useState<MarketingSettings>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { status, data } = await request();
      if (status === 401 || !data.authenticated) throw new Error('Owner sign-in is required to access Marketing.');
      if (!data.ok || !data.settings) throw new Error(data.error ?? 'Could not load marketing settings.');
      setSettings(data.settings);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { document.title = 'PropPulse · Marketing Autopilot'; void load(); }, [load]);

  const save = async (e?: FormEvent) => {
    e?.preventDefault(); setSaving(true); setNotice(null); setError(null);
    try {
      const { status, data } = await request({ action: 'save', settings });
      if (status !== 200 || !data.ok) throw new Error(data.error ?? `Save failed (HTTP ${status})`);
      if (data.settings) setSettings(data.settings);
      setNotice('Marketing settings saved.');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };

  const setCampaign = (key: CampaignKey, next: MarketingSettings['campaigns'][CampaignKey]) => setSettings(s => ({ ...s, campaigns: { ...s.campaigns, [key]: next } }));
  const setChannel = (key: keyof MarketingSettings['channels'], checked: boolean) => setSettings(s => ({ ...s, channels: { ...s.channels, [key]: checked } }));

  return <div className="relative min-h-screen overflow-x-clip">
    <div aria-hidden className="pointer-events-none fixed inset-0 -z-10"><div className="absolute -left-48 top-[-12%] h-[520px] w-[520px] rounded-full bg-accent/[0.05] blur-[130px]" /><div className="absolute -right-48 bottom-[-12%] h-[480px] w-[480px] rounded-full bg-teal/[0.04] blur-[130px]" /></div>
    <main className="mx-auto max-w-6xl px-4 pb-16 pt-[max(env(safe-area-inset-top),20px)] sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><LogoMark size={38} /><div><Wordmark /><p className="eyebrow mt-1">Marketing command center</p></div></div>
        <div className="flex flex-wrap gap-2"><a className="pill pill-idle" href="/admin"><ArrowLeft size={15} /> Admin</a><button className="pill pill-idle" onClick={() => void load()} disabled={loading}><RefreshCw size={15} className={cn(loading && 'animate-spin')} /> Refresh</button></div>
      </header>

      <div className="mt-8 flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2"><span className="pill pill-violet pill-sm"><ShieldCheck size={13} /> Owner only</span><span className="pill pill-cyan pill-sm"><Sparkles size={13} /> No AI required</span></div><h1 className="mt-3">PropPulse Autopilot</h1><p className="mt-1 max-w-2xl text-sm text-muted">Turn verified PropPulse data into branded content, then control how and when it reaches your audience.</p></div><button className="pill pill-volt" onClick={() => void save()} disabled={saving || loading}>{saving ? 'Saving…' : 'Save settings'}</button></div>

      {error && <div role="alert" className="mt-5 rounded-2xl border border-neg/30 bg-neg/[0.08] p-3 text-sm text-neg">{error}</div>}
      {notice && <div role="status" className="mt-5 rounded-2xl border border-pos/25 bg-pos/[0.07] p-3 text-sm text-pos">{notice}</div>}

      {loading ? <div className="bento mt-6 animate-pulse text-sm text-muted">Loading marketing workspace…</div> : <>
        <section className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <Metric label="Campaigns configured" value={String(Object.values(settings.campaigns).filter(c => c.enabled).length)} detail="Enabled in your settings" icon={Megaphone} />
          <Metric label="Publishing channels" value={String(Object.values(settings.channels).filter(Boolean).length)} detail="Selected destinations" icon={Send} />
          <Metric label="Approval mode" value={settings.requireApproval ? 'Manual' : 'Auto'} detail={settings.requireApproval ? 'Review before distribution' : 'Automatic distribution requested'} icon={ShieldCheck} />
          <Metric label="AI dependency" value="None" detail="Rules and templates first" icon={Activity} />
        </section>

        <section className="mt-6"><div className="mb-3 flex items-center gap-2"><CalendarClock size={17} className="text-accent" /><h2 className="text-lg">Campaign schedule</h2></div><div className="grid gap-3 lg:grid-cols-2">
          <CampaignCard title="Top Edge of the Day" description="Select a qualified pre-game opportunity from immutable PropPulse predictions. If no play clears your safeguards, skip the post." icon={TrendingUp} campaign={settings.campaigns.daily_edge} onChange={v => setCampaign('daily_edge', v)} />
          <CampaignCard title="Tonight's Green Hits" description="Create a recap from verified settled results, including the original line, odds, date and result—not wins alone." icon={Trophy} campaign={settings.campaigns.green_recap} onChange={v => setCampaign('green_recap', v)} />
          <CampaignCard title="Weekly Performance Report" description="Summarize the full record by league and outcome, with transparent wins, losses, pushes and voids." icon={Activity} campaign={settings.campaigns.weekly_report} onChange={v => setCampaign('weekly_report', v)} />
        </div></section>

        <section className="bento mt-6"><h2 className="bento-title"><Webhook size={17} className="text-accent" /> Distribution connection</h2><p className="bento-sub mt-1">Connect a Make.com custom webhook to distribute approved content to supported social destinations. Keep the webhook private.</p><label className="mt-4 block text-xs font-semibold text-slate-300">Make.com webhook URL<input className="field mt-1.5" type="url" inputMode="url" autoComplete="url" placeholder="https://hook.us1.make.com/…" value={settings.webhookUrl} onChange={e => setSettings(s => ({ ...s, webhookUrl: e.target.value }))} /></label><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{(['threads','facebook','x','whop'] as const).map(key => <label key={key} className="bento-inset flex cursor-pointer items-center gap-3 p-3 text-sm"><input type="checkbox" checked={settings.channels[key]} onChange={e => setChannel(key, e.target.checked)} className="accent-[#a3f76b]" /><span className="capitalize">{key === 'x' ? 'X' : key === 'whop' ? 'Whop community' : key === 'facebook' ? 'Facebook Page' : 'Threads'}</span></label>)}</div><p className="mt-3 text-[11px] text-muted">Channel selections are preferences only until the webhook scenario and each platform's publishing permissions are connected and tested.</p></section>

        <section className="bento mt-4"><h2 className="bento-title"><Settings2 size={17} className="text-accent" /> Publishing controls</h2><label className="mt-4 flex cursor-pointer items-start gap-3"><input type="checkbox" checked={settings.requireApproval} onChange={e => setSettings(s => ({ ...s, requireApproval: e.target.checked }))} className="mt-1 accent-[#a3f76b]" /><span><span className="block text-sm font-semibold">Require approval before publishing</span><span className="mt-1 block text-xs text-muted">Recommended during setup. Review every graphic and caption before enabling unattended publishing.</span></span></label><div className="mt-4 rounded-2xl border border-warn/20 bg-warn/[0.06] p-3 text-xs leading-relaxed text-amber-100/80"><strong>Safety rule:</strong> content must use verified PropPulse records. No qualifying edge means no edge post. Recaps must include losses, pushes and voids in the underlying record; winning highlights must not imply an overall winning record.</div></section>

        <section className="mt-6 grid gap-3 md:grid-cols-2"><div className="bento"><div className="flex items-center gap-2"><Image size={17} className="text-accent" /><h2 className="text-base">Graphic studio</h2></div><p className="bento-sub mt-2">The branded PNG/SVG template generator will use PropPulse's obsidian and volt-lime design system. Graphic generation and previews are the next implementation layer.</p><div className="mt-4 rounded-2xl border border-dashed border-white/10 bg-black/20 p-5 text-center"><div className="mx-auto grid h-10 w-10 place-items-center rounded-xl bg-accent/10"><Image className="text-accent" size={20} /></div><p className="mt-2 text-sm font-semibold">PropPulse social card</p><p className="mt-1 text-xs text-muted">Live data preview appears after the content generator is connected.</p></div></div>
        <div className="bento"><div className="flex items-center gap-2"><Clock3 size={17} className="text-accent" /><h2 className="text-base">Automation status</h2></div><p className="bento-sub mt-2">Settings are stored, but campaigns are not live until the server-side generator, cron entries and distribution webhook are configured.</p><div className="mt-4 space-y-2 text-xs"><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Owner settings</span><span className="text-pos"><CheckCircle2 size={14} className="inline" /> Available</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Content generation</span><span className="text-muted">Next layer</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>20i cron schedule</span><span className="text-muted">Not active</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Social publishing</span><span className="text-muted">Connection required</span></div></div></div></section>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4"><p className="text-xs text-muted">Changes are saved to PropPulse's database. No posts are sent from this setup screen.</p><button className="pill pill-volt" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save marketing settings'}</button></div>
      </>}
    </main>
  </div>;
}
