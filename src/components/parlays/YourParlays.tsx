import { FolderPlus, Layers3, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { useNav } from '../../context/NavContext';
import { useParlays } from '../../context/ParlaysContext';
import { isSettled } from '../../lib/parlays';
import { Bento } from '../ui/Bento';
import { ParlayCard } from './ParlayCard';

/** Slip → "Your parlays": create named parlays and edit the ones still open or in play. */
export function YourParlays() {
  const { parlays, loading, error, reload, create, busy } = useParlays();
  const { go } = useNav();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const active = parlays.filter((p) => !isSettled(p.status));
  const settled = parlays.length - active.length;

  const submit = async () => {
    const n = name.trim();
    if (!n) {
      setProblem('Give the parlay a name, e.g. "Sunday Money".');
      return;
    }
    const r = await create(n);
    if (r.ok) {
      setName('');
      setNaming(false);
      setProblem(null);
    } else setProblem(r.error ?? null);
  };

  return (
    <Bento
      title="Your parlays"
      subtitle="Named parlays saved to your account. Each one settles as a whole from the box scores."
      icon={<Layers3 size={15} />}
      action={
        !naming && (
          <button className="pill pill-sm pill-volt" onClick={() => setNaming(true)} data-new-parlay>
            <FolderPlus size={12} /> New parlay
          </button>
        )
      }
    >
      {naming && (
        <form
          className="mb-3 flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input
            autoFocus
            className="field min-w-0 flex-1"
            placeholder="Name it, e.g. Sunday Money"
            maxLength={40}
            value={name}
            onChange={(e) => setName(e.target.value)}
            aria-label="New parlay name"
            onKeyDown={(e) => e.key === 'Escape' && setNaming(false)}
          />
          <button className="pill pill-volt shrink-0" type="submit" disabled={busy}>
            <Plus size={14} /> Create
          </button>
          <button className="pill pill-idle shrink-0" type="button" onClick={() => (setNaming(false), setProblem(null))}>
            Cancel
          </button>
        </form>
      )}
      {problem && <p className="mb-3 text-xs text-warn" role="alert">{problem}</p>}

      {loading ? (
        <div className="space-y-2" aria-busy>
          <div className="skeleton h-24 rounded-[22px]" />
          <div className="skeleton h-24 rounded-[22px]" />
        </div>
      ) : error ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-white/[0.04] p-3 text-sm text-muted">
          {error}
          <button className="pill pill-sm pill-idle" onClick={() => void reload()}>
            <RefreshCw size={12} /> Try again
          </button>
        </div>
      ) : active.length ? (
        <div className="space-y-3">
          {active.map((p) => (
            <ParlayCard key={p.id} parlay={p} editable />
          ))}
        </div>
      ) : (
        <p className="rounded-2xl border border-dashed border-white/10 p-4 text-center text-sm text-muted">
          No open parlays. Tap <strong className="text-slate-300">New parlay</strong>, name it and add your players' props, or save the slip above as a parlay.
        </p>
      )}
      {settled > 0 && (
        <button className="mt-3 text-xs font-semibold text-teal hover:underline" onClick={() => go({ view: 'picks', params: { tab: 'parlays' } })}>
          {settled} settled parlay{settled === 1 ? '' : 's'}: see results in My Picks →
        </button>
      )}
    </Bento>
  );
}
