import { useCallback, useEffect, useRef, useState } from 'react';
import { Hash, MessageCircle, Send, ShieldAlert, Trash2, Users, Zap } from 'lucide-react';
import { API_BASE } from '../lib/dataSource';
import { parseSharedSlip, SharedSlipCard } from '../components/SharedSlipCard';

type Room = { id: string; name: string; description: string };
type Message = { id: number; room: string; author: string; authorUsername?: string | null; avatarUrl?: string | null; body: string; createdAt: string };
type Payload = { ok: boolean; rooms: Room[]; messages: Message[]; member: { id: string; name: string; admin: boolean } };
const REACTIONS = ['👍','🔥','😂','💯','👀'];

async function request<T>(method: 'GET' | 'POST', data?: Record<string, unknown>): Promise<T> {
  const url = new URL(`${API_BASE}/community.php`, window.location.origin);
  if (method === 'GET') Object.entries(data ?? {}).forEach(([k,v]) => url.searchParams.set(k,String(v)));
  const res = await fetch(url, { method, credentials: 'same-origin', cache: 'no-store', headers: { Accept:'application/json', ...(method === 'POST' ? {'Content-Type':'application/json'} : {}) }, body: method === 'POST' ? JSON.stringify(data) : undefined });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || `Community request failed (${res.status})`);
  return json as T;
}

export function Community() {
  const [rooms,setRooms] = useState<Room[]>([]);
  const [room,setRoom] = useState('general');
  const [messages,setMessages] = useState<Message[]>([]);
  const [body,setBody] = useState('');
  const [member,setMember] = useState<Payload['member'] | null>(null);
  const [error,setError] = useState('');
  const [loading,setLoading] = useState(true);
  const [sending,setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const latest = useRef(0);

  const load = useCallback(async (initial = false) => {
    try {
      const data = await request<Payload>('GET',{room});
      setRooms(data.rooms); setMember(data.member);
      setMessages(prev => {
        if (initial || prev.length === 0) {
          if (data.messages.length) latest.current = Math.max(...data.messages.map(m => m.id));
          return data.messages;
        }
        // Preserve messages already rendered and merge the latest server window by ID.
        const byId = new Map(prev.map(message => [message.id, message]));
        for (const message of data.messages) byId.set(message.id, message);
        const merged = [...byId.values()].sort((a, b) => a.id - b.id);
        if (merged.length) latest.current = Math.max(latest.current, ...merged.map(m => m.id));
        return merged;
      });
      setError('');
    } catch(e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  },[room]);

  useEffect(()=>{ latest.current=0; setMessages([]); setLoading(true); void load(true); },[load]);
  useEffect(()=>{ const timer=window.setInterval(()=>{ if(document.visibilityState==='visible') void load(false); },3000); return ()=>window.clearInterval(timer); },[load]);
  useEffect(()=>{ bottom.current?.scrollIntoView({behavior:'smooth',block:'end'}); },[messages.length]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault(); const value=body.trim(); if(!value || sending) return;
    setSending(true);
    try { await request('POST',{action:'send',room,body:value}); setBody(''); await load(false); }
    catch(e){setError(e instanceof Error?e.message:String(e));}
    finally{setSending(false);}
  };
  const react = async (messageId:number,reaction:string) => { try { await request('POST',{action:'react',messageId,reaction}); } catch(e){setError(e instanceof Error?e.message:String(e));} };
  const report = async (messageId:number) => { const reason=window.prompt('Why are you reporting this message?'); if(!reason?.trim()) return; try { await request('POST',{action:'report',messageId,reason:reason.trim()}); setError('Report submitted for moderator review.'); } catch(e){setError(e instanceof Error?e.message:String(e));} };
  const remove = async (messageId:number) => { if(!window.confirm('Remove this message?')) return; try { await request('POST',{action:'delete',messageId}); await load(true); } catch(e){setError(e instanceof Error?e.message:String(e));} };

  return <section className="space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><p className="eyebrow mb-2">Subscriber community</p><h2 className="type-page-title">Community</h2><p className="mt-1 text-sm text-muted">Talk games, compare reads, and share ideas with PropPulse members.</p></div><div className="pill pill-violet"><Users size={15}/><span>Members only</span></div></div>
    <div className="grid gap-4 lg:grid-cols-[220px_minmax(0,1fr)]">
      <aside className="bento h-fit space-y-2"><div className="eyebrow px-2 pb-1">Shared rooms</div>{rooms.map(r=><button key={r.id} onClick={()=>setRoom(r.id)} className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${room===r.id?'bg-accent/[0.13] text-accent':'text-slate-300 hover:bg-white/[0.05]'}`}><Hash size={16}/><span className="min-w-0"><span className="block text-sm font-semibold">{r.name}</span><span className="block truncate text-[11px] text-muted">{r.description}</span></span></button>)}</aside>
      <div className="bento flex min-h-[620px] min-w-0 flex-col p-0">
        <header className="flex items-center justify-between border-b border-white/[0.07] px-4 py-4 sm:px-6"><div><h3 className="text-base">{rooms.find(r=>r.id===room)?.name ?? 'Community Lobby'}</h3><p className="text-xs text-muted">Shared subscriber discussion</p></div><span className="flex items-center gap-1.5 text-xs text-teal"><span className="h-2 w-2 rounded-full bg-teal"/>Live updates</span></header>
        {error && <div role="status" className="mx-4 mt-3 rounded-xl border border-neg/20 bg-neg/[0.07] px-3 py-2 text-xs text-neg">{error}</div>}
        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-5 sm:px-6" aria-live="polite">
          {loading ? <div className="py-12 text-center text-sm text-muted">Loading conversation…</div> : messages.length===0 ? <div className="grid min-h-[300px] place-items-center text-center"><div><MessageCircle className="mx-auto mb-3 text-accent" size={30}/><p className="font-semibold">Start the conversation</p><p className="mt-1 text-xs text-muted">Be the first to post in this room.</p></div></div> : messages.map(m=><article key={m.id} className="group flex gap-3"><div className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-white/[0.07] text-xs font-bold text-accent">{m.avatarUrl?<img src={m.avatarUrl} alt="" className="h-full w-full object-cover"/>:m.author.slice(0,1).toUpperCase()}</div><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold">{m.author}</span>{m.authorUsername&&<span className="text-[11px] text-muted">@{m.authorUsername}</span>}<time className="text-[10px] text-muted">{new Date(m.createdAt.replace(' ','T')+'Z').toLocaleString()}</time>{member?.admin && <button onClick={()=>void remove(m.id)} aria-label="Remove message" className="icon-btn h-7 w-7"><Trash2 size={13}/></button>}</div>{parseSharedSlip(m.body) ? <SharedSlipCard slip={parseSharedSlip(m.body)!} /> : <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">{m.body}</p>}<div className="mt-2 flex flex-wrap gap-1">{REACTIONS.map(r=><button key={r} onClick={()=>void react(m.id,r)} className="rounded-full border border-white/[0.07] px-2 py-1 text-xs hover:bg-white/[0.06]" aria-label={`React ${r}`}>{r}</button>)}<button onClick={()=>void report(m.id)} className="ml-1 inline-flex items-center gap-1 px-2 text-[10px] text-muted hover:text-text"><ShieldAlert size={12}/>Report</button></div></div></article>)}
          <div ref={bottom}/>
        </div>
        <form onSubmit={send} className="border-t border-white/[0.07] p-3 sm:p-4"><div className="flex items-end gap-2 rounded-2xl border border-white/[0.09] bg-white/[0.035] p-2"><textarea value={body} onChange={e=>setBody(e.target.value)} maxLength={1000} rows={2} placeholder={`Message #${room}…`} className="min-h-11 flex-1 resize-none bg-transparent px-2 py-2 text-sm text-text outline-none placeholder:text-slate-500" /><button type="submit" disabled={!body.trim()||sending} className="pill pill-volt h-10 px-4"><Send size={15}/><span className="hidden sm:inline">{sending?'Sending':'Send'}</span></button></div><div className="mt-2 flex justify-between px-2 text-[10px] text-muted"><span>Keep it respectful. Reports go to moderators.</span><span>{body.length}/1000</span></div></form>
      </div>
    </div>
    <p className="flex items-center justify-center gap-2 text-center text-[11px] text-muted"><Zap size={13}/> Messages refresh automatically while this room is open. Membership access is verified by the server.</p>
  </section>;
}
