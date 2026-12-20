import { useId, useState } from 'react';
import { Lock, Share2 } from 'lucide-react';
import { API_BASE } from '../lib/dataSource';
import type { SharedSlip } from './SharedSlipCard';

const ROOMS = [
  { id: 'general', name: 'General' },
  { id: 'nba', name: 'NBA' },
  { id: 'nfl', name: 'NFL' },
  { id: 'mlb', name: 'MLB' },
  { id: 'nhl', name: 'NHL' },
  { id: 'soccer', name: 'Soccer' },
  { id: 'ufc', name: 'UFC' },
];

export function ShareSlipButton({ slip }: { slip: SharedSlip }) {
  const body = JSON.stringify(slip);
  const roomSelectId = useId();
  const [open, setOpen] = useState(false);
  const [room, setRoom] = useState('general');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const share = async () => {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(new URL(`${API_BASE}/community.php`, window.location.origin), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'send', room, body }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || `Community request failed (${response.status})`);
      setMessage('Shared with the room.');
      setOpen(false);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not share this slip. Try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2">
      <button type="button" className="pill pill-sm pill-idle" onClick={() => { setOpen(v => !v); setMessage(''); }} aria-expanded={open}>
        <Share2 size={12} /> Share to Community
      </button>
      {open && (
        <div className="mt-2 rounded-2xl border border-white/[0.08] bg-white/[0.035] p-3">
          <label className="mb-1 block text-xs font-semibold text-muted" htmlFor={roomSelectId}>Choose a subscriber room</label>
          <select id={roomSelectId} className="field w-full text-sm" value={room} onChange={e => setRoom(e.target.value)}>
            {ROOMS.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className="pill pill-volt pill-sm" onClick={() => void share()} disabled={busy}>
              {busy ? 'Sharing…' : 'Post slip'}
            </button>
            <button type="button" className="pill pill-sm pill-idle" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            <span className="inline-flex items-center gap-1 text-[10px] text-muted"><Lock size={10}/> Subscribers only · no external link</span>
          </div>
        </div>
      )}
      {message && <p role="status" className="mt-2 text-xs text-muted">{message}</p>}
    </div>
  );
}
