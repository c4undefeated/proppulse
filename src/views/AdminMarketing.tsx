import { Activity, ArrowLeft, CalendarClock, CheckCircle2, Clock3, Image, Megaphone, MessageSquareText, RefreshCw, Send, Settings2, ShieldCheck, Sparkles, Trophy, TrendingUp, Webhook } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { API_BASE } from '../lib/dataSource';
import { LogoMark, Wordmark } from '../components/ui/Logo';
import { cn } from '../lib/cn';

type CampaignKey = 'daily_edge' | 'green_recap' | 'weekly_report';
type ContentType = CampaignKey | 'education' | 'product_spotlight' | 'trial_offer';
interface MarketingSettings {
  campaigns: Record<CampaignKey, { enabled: boolean; time: string; timezone: string }>;
  webhookUrl: string;
  channels: { threads: boolean; facebook: boolean; x: boolean; whop: boolean };
  requireApproval: boolean;
}
interface QueueItem { id: number; campaign: string; title: string; caption: string; graphic_svg: string; graphic_url?: string | null; status: string; created_at: string; }
interface AttributionRow { campaign: string; clicks: number; registrations: number; paid_events: number; }
interface ApiResponse { ok: boolean; authenticated?: boolean; settings?: MarketingSettings; items?: QueueItem[]; created?: number; skipped?: number; message?: string; error?: string; }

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
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: JSON.stringify(body ?? { action: 'load' }),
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

async function uploadMarketingGraphic(item: QueueItem): Promise<string> {
  if (item.graphic_url) return item.graphic_url;
  const svgBlob = new Blob([item.graphic_svg], { type: 'image/svg+xml;charset=utf-8' });
  const objectUrl = URL.createObjectURL(svgBlob);
  try {
    const image = new window.Image();
    image.decoding = 'async';
    image.src = objectUrl;
    await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Could not render the marketing graphic.')); });
    const canvas = document.createElement('canvas');
    canvas.width = 1200; canvas.height = 675;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Your browser could not prepare the marketing image.');
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const png_base64 = canvas.toDataURL('image/png');
    const response = await fetch(`${API_BASE}/marketing-content.php`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'upload_graphic', id: item.id, png_base64 }),
    });
    const data = await response.json() as ApiResponse & { graphic_url?: string };
    if (!response.ok || !data.ok || !data.graphic_url) throw new Error(data.error ?? 'Could not upload the PNG graphic.');
    return data.graphic_url;
  } finally { URL.revokeObjectURL(objectUrl); }
}

export function AdminMarketing() {
  const [settings, setSettings] = useState<MarketingSettings>(DEFAULTS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [attribution, setAttribution] = useState<AttributionRow[]>([]);
  const [generating, setGenerating] = useState<string | null>(null);
  const [postTitle, setPostTitle] = useState('');
  const [postCaption, setPostCaption] = useState('');
  const [postType, setPostType] = useState('text_post');
  const [includeGraphic, setIncludeGraphic] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const { status, data } = await request();
      if (status === 401 || !data.authenticated) throw new Error('Owner sign-in is required to access Marketing.');
      if (!data.ok || !data.settings) throw new Error(data.error ?? 'Could not load marketing settings.');
      setSettings(data.settings);
      const queue = await fetch(`${API_BASE}/marketing-content.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) });
      const queueData = await queue.json() as ApiResponse;
      if (!queue.ok || !queueData.ok) throw new Error(queueData.error ?? 'Could not load content queue.');
      setItems(queueData.items ?? []);
      const funnel = await fetch(`${API_BASE}/marketing-attribution-report.php`, { method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' } });
      const funnelData = await funnel.json() as { ok?: boolean; campaigns?: AttributionRow[] };
      if (funnel.ok && funnelData.ok) setAttribution(funnelData.campaigns ?? []);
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

  const generate = async (campaign: ContentType) => {
    setGenerating(campaign); setError(null); setNotice(null);
    try {
      const response = await fetch(`${API_BASE}/marketing-content.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'generate', campaign }) });
      const data = await response.json() as ApiResponse;
      if (!response.ok || !data.ok) throw new Error(data.error ?? `Generation failed (HTTP ${response.status})`);
      setNotice(data.message ?? `${data.created ?? 0} draft(s) generated.`);
      const refreshed = await fetch(`${API_BASE}/marketing-content.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) });
      const queue = await refreshed.json() as ApiResponse; if (refreshed.ok && queue.ok) setItems(queue.items ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setGenerating(null); }
  };

  const createManualPost = async () => {
    setGenerating('manual'); setError(null); setNotice(null);
    try {
      const response = await fetch(`${API_BASE}/marketing-content.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create_manual', title: postTitle, caption: postCaption, content_type: postType, include_graphic: includeGraphic }) });
      const data = await response.json() as ApiResponse;
      if (!response.ok || !data.ok) throw new Error(data.error ?? `Draft save failed (HTTP ${response.status})`);
      setPostTitle(''); setPostCaption(''); setNotice(data.message ?? 'Post saved as a draft.');
      const refreshed = await fetch(`${API_BASE}/marketing-content.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'load' }) });
      const queue = await refreshed.json() as ApiResponse; if (refreshed.ok && queue.ok) setItems(queue.items ?? []);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setGenerating(null); }
  };

  const publishAction = async (id: number, action: 'approve' | 'reject' | 'publish') => {
    setError(null); setNotice(null);
    try {
      if (action === 'publish') {
        const item = items.find(entry => entry.id === id);
        if (!item) throw new Error('Draft not found in the current queue. Refresh and try again.');
        setNotice('Rendering and uploading the branded PNG graphic…');
        if (item.graphic_svg) await uploadMarketingGraphic(item);
      }
      const response = await fetch(`${API_BASE}/marketing-publish.php`, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, body: JSON.stringify(action === 'publish' ? { action: 'publish', id } : { action: 'review', id, status: action === 'approve' ? 'approved' : 'rejected' }) });
      const data = await response.json() as ApiResponse;
      if (!response.ok || !data.ok) throw new Error(data.error ?? `Publishing action failed (HTTP ${response.status})`);
      setNotice(data.message ?? (action === 'approve' ? 'Draft approved.' : action === 'reject' ? 'Draft rejected.' : 'Make.com accepted the dispatch.'));
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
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

        <section className="bento mt-6"><div className="flex items-center gap-2"><TrendingUp size={17} className="text-accent" /><h2 className="text-base">Audience conversion funnel</h2></div><p className="bento-sub mt-1">First-touch campaign attribution · rolling 90 days. Registrations are linked after Whop OAuth; paid conversions count successful Whop payment events.</p><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[520px] text-left text-sm"><thead className="text-xs text-muted"><tr><th className="py-2">Campaign</th><th className="py-2 text-right">Clicks</th><th className="py-2 text-right">Registrations</th><th className="py-2 text-right">Paid events</th></tr></thead><tbody>{attribution.length === 0 ? <tr><td colSpan={4} className="py-4 text-center text-muted">No attributed activity yet. Publish a post with its tracked link to begin.</td></tr> : attribution.map(row => <tr key={row.campaign} className="border-t border-white/[0.07]"><td className="py-2 capitalize">{row.campaign.replace(/_/g, ' ')}</td><td className="py-2 text-right num">{row.clicks}</td><td className="py-2 text-right num">{row.registrations}</td><td className="py-2 text-right num">{row.paid_events}</td></tr>)}</tbody></table></div><p className="mt-3 text-[11px] text-muted">This is first-touch attribution. Visitors who block cookies, switch devices, or register through an untracked link may not be attributed. Paid events are event counts, not unique subscriber counts or revenue.</p></section>

        <section className="mt-6"><div className="mb-3 flex items-center gap-2"><CalendarClock size={17} className="text-accent" /><h2 className="text-lg">Campaign schedule</h2></div><div className="grid gap-3 lg:grid-cols-2">
          <CampaignCard title="Top Edge of the Day" description="Select a qualified pre-game opportunity from immutable PropPulse predictions. If no play clears your safeguards, skip the post." icon={TrendingUp} campaign={settings.campaigns.daily_edge} onChange={v => setCampaign('daily_edge', v)} />
          <CampaignCard title="Tonight's Green Hits" description="Create a recap from verified settled results, including the original line, odds, date and result—not wins alone." icon={Trophy} campaign={settings.campaigns.green_recap} onChange={v => setCampaign('green_recap', v)} />
          <CampaignCard title="Weekly Performance Report" description="Summarize the full record by league and outcome, with transparent wins, losses, pushes and voids." icon={Activity} campaign={settings.campaigns.weekly_report} onChange={v => setCampaign('weekly_report', v)} />
        </div></section>

        <section className="bento mt-6"><h2 className="bento-title"><Webhook size={17} className="text-accent" /> Distribution connection</h2><p className="bento-sub mt-1">Connect a Make.com custom webhook to distribute approved content to supported social destinations. Keep the webhook private.</p><label className="mt-4 block text-xs font-semibold text-slate-300">Make.com webhook URL<input className="field mt-1.5" type="url" inputMode="url" autoComplete="url" placeholder="https://hook.us1.make.com/…" value={settings.webhookUrl} onChange={e => setSettings(s => ({ ...s, webhookUrl: e.target.value }))} /></label><div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">{(['threads','facebook','x','whop'] as const).map(key => <label key={key} className="bento-inset flex cursor-pointer items-center gap-3 p-3 text-sm"><input type="checkbox" checked={settings.channels[key]} onChange={e => setChannel(key, e.target.checked)} className="accent-[#a3f76b]" /><span className="capitalize">{key === 'x' ? 'X' : key === 'whop' ? 'Whop community' : key === 'facebook' ? 'Facebook Page' : 'Threads'}</span></label>)}</div><p className="mt-3 text-[11px] text-muted">Channel selections are preferences only until the webhook scenario and each platform's publishing permissions are connected and tested.</p></section>

        <section className="bento mt-4"><h2 className="bento-title"><Settings2 size={17} className="text-accent" /> Publishing controls</h2><label className="mt-4 flex cursor-pointer items-start gap-3"><input type="checkbox" checked={settings.requireApproval} onChange={e => setSettings(s => ({ ...s, requireApproval: e.target.checked }))} className="mt-1 accent-[#a3f76b]" /><span><span className="block text-sm font-semibold">Require approval before publishing</span><span className="mt-1 block text-xs text-muted">Recommended during setup. Review every graphic and caption before enabling unattended publishing.</span></span></label><div className="mt-4 rounded-2xl border border-warn/20 bg-warn/[0.06] p-3 text-xs leading-relaxed text-amber-100/80"><strong>Safety rule:</strong> content must use verified PropPulse records. No qualifying edge means no edge post. Recaps must include losses, pushes and voids in the underlying record; winning highlights must not imply an overall winning record.</div></section>

        <section className="bento mt-6">
          <div className="flex flex-wrap items-center justify-between gap-3"><div><div className="flex items-center gap-2"><Image size={17} className="text-accent" /><h2 className="text-base">Content studio & review queue</h2></div><p className="bento-sub mt-1">Generate drafts from verified PropPulse records. Nothing is published from this screen.</p></div><span className="pill pill-idle">{items.length} recent drafts</span></div>
          <div className="mt-4">
            <section className="mb-5 rounded-2xl border border-accent/20 bg-white/[0.02] p-4">
<div className="flex items-center gap-2"><Megaphone size={17} className="text-accent" /><h3 className="text-base">Write a post yourself</h3></div>
<p className="mt-1 text-xs text-muted">Create text posts, discussions, educational content, or promotions. No AI or generated copy required.</p>
<div className="mt-4 grid gap-3 sm:grid-cols-[220px_minmax(0,1fr)]">
<label className="text-xs font-semibold text-slate-300">Post category<select className="field mt-1.5 block w-full" value={postType} onChange={e => setPostType(e.target.value)}><option value="text_post">General text post</option><option value="education">Education</option><option value="engagement">Question / engagement</option><option value="community">Community discussion</option><option value="product_spotlight">Product spotlight</option><option value="promotion">Promotion</option></select></label>
<label className="text-xs font-semibold text-slate-300">Internal title<input className="field mt-1.5 block w-full" maxLength={180} placeholder="e.g. Why the price matters" value={postTitle} onChange={e => setPostTitle(e.target.value)} /></label>
</div>
<label className="mt-3 block text-xs font-semibold text-slate-300">Post text / caption<textarea className="field mt-1.5 min-h-36 w-full resize-y" maxLength={5000} placeholder="Write the exact post you want people to read…" value={postCaption} onChange={e => setPostCaption(e.target.value)} /></label>
<div className="mt-3 flex flex-wrap items-center justify-between gap-3"><label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" checked={includeGraphic} onChange={e => setIncludeGraphic(e.target.checked)} className="accent-[#a3f76b]" /> Attach branded graphic (optional)</label><span className="text-[11px] text-muted">{postCaption.length}/5000 characters</span><button className="pill pill-volt" disabled={generating !== null || !postTitle.trim() || !postCaption.trim()} onClick={() => void createManualPost()}>{generating === 'manual' ? 'Saving…' : 'Save post as draft'}</button></div>
</section>
<p className="eyebrow mb-2">Data-backed campaigns</p>
            <div className="grid gap-2 sm:grid-cols-3">
              {(['daily_edge','green_recap','weekly_report'] as CampaignKey[]).map(key => <button key={key} className="pill pill-volt justify-center" disabled={generating !== null} onClick={() => void generate(key)}>{generating === key ? 'Generating…' : key === 'daily_edge' ? 'Generate Daily Edge' : key === 'green_recap' ? 'Generate Green Recap' : 'Generate Weekly Report'}</button>)}
            </div>
            <p className="mt-3 text-xs text-muted">Daily Edge requires a fresh same-line market quote, a frozen prediction, at least 8 L10 decisions and calculated expected value of at least +2%. If none qualify, generation is skipped.</p>
          </div>
          <div className="mt-5">
            <p className="eyebrow mb-2">Audience growth campaigns</p>
            <div className="grid gap-2 sm:grid-cols-3">
              <button className="pill pill-idle justify-center" disabled={generating !== null} onClick={() => void generate('education')}>{generating === 'education' ? 'Generating…' : 'Create Education Post'}</button>
              <button className="pill pill-idle justify-center" disabled={generating !== null} onClick={() => void generate('product_spotlight')}>{generating === 'product_spotlight' ? 'Generating…' : 'Create Product Spotlight'}</button>
              <button className="pill pill-idle justify-center" disabled={generating !== null} onClick={() => void generate('trial_offer')}>{generating === 'trial_offer' ? 'Generating…' : 'Create Trial Promotion'}</button>
            </div>
            <p className="mt-3 text-xs text-muted">Evergreen templates rotate daily. They do not invent player statistics, claim winning records, or promise betting outcomes. Review and edit every caption before dispatch.</p>
          </div>
          <div className="mt-5 space-y-4">{items.length === 0 ? <div className="rounded-2xl border border-dashed border-white/10 p-6 text-center text-sm text-muted">No drafts yet. Generate a campaign to create the first review item.</div> : items.map(item => <article key={item.id} className="bento-inset grid gap-4 p-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
            {item.graphic_svg ? <div className="overflow-hidden rounded-xl border border-white/10 bg-[#090d12]"><img className="block h-auto w-full" alt={item.title} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(item.graphic_svg)}`} /></div> : <div className="grid min-h-36 place-items-center rounded-xl border border-dashed border-white/10 bg-white/[0.02] p-4 text-center"><div><MessageSquareText size={24} className="mx-auto text-accent" /><p className="mt-2 text-sm font-semibold">Text-only post</p><p className="mt-1 text-xs text-muted">No image will be attached</p></div></div>}
            <div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><span className="pill pill-idle pill-sm">{item.campaign.replace('_',' ')}</span><span className="text-[11px] text-muted">{item.status} · {item.created_at} UTC</span></div><h3 className="mt-2">{item.title}</h3><pre className="mt-3 whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-300">{item.caption}</pre><button className="pill pill-idle mt-3" onClick={() => { void navigator.clipboard.writeText(item.caption); setNotice('Caption copied.'); }}>Copy caption</button><div className="mt-3 flex flex-wrap gap-2">{item.status !== 'approved' && item.status !== 'published' && <button className="pill pill-volt" onClick={() => void publishAction(item.id, 'approve')}>Approve</button>}{item.status !== 'rejected' && item.status !== 'published' && <button className="pill pill-idle" onClick={() => void publishAction(item.id, 'reject')}>Reject</button>}{(item.status === 'approved' || (!settings.requireApproval && item.status === 'pending')) && <button className="pill pill-volt" onClick={() => void publishAction(item.id, 'publish')}><Send size={13} /> Send to Make.com</button>}</div></div>
          </article>)}</div>
        </section>
        <section className="bento mt-4"><div className="flex items-center gap-2"><Clock3 size={17} className="text-accent" /><h2 className="text-base">Automation status</h2></div><p className="bento-sub mt-2">Content generation and review queue are available. Scheduled cron execution and external social publishing remain disabled until separately implemented and configured.</p><div className="mt-4 space-y-2 text-xs"><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Owner settings & queue</span><span className="text-pos"><CheckCircle2 size={14} className="inline" /> Available</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Manual content generation</span><span className="text-pos">Available</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>20i cron schedule</span><span className="text-muted">Not active</span></div><div className="flex items-center justify-between rounded-xl bg-white/[0.03] p-3"><span>Social publishing</span><span className="text-muted">Not connected</span></div></div></section>
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.06] pt-4"><p className="text-xs text-muted">Changes are saved to PropPulse's database. No posts are sent from this setup screen.</p><button className="pill pill-volt" onClick={() => void save()} disabled={saving}>{saving ? 'Saving…' : 'Save marketing settings'}</button></div>
      </>}
    </main>
  </div>;
}
