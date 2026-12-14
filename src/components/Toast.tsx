import { useSyncExternalStore } from 'react';
import { CheckCircle2, RefreshCw } from 'lucide-react';
import { useSlip } from '../context/SlipContext';
import { applyUpdate, onUpdateReady, updateReady } from '../lib/pwa';

/** Sits above the phone dock and the Home Indicator; bottom-right corner on desktop. */
const DOCK_OFFSET = 'bottom-[calc(max(env(safe-area-inset-bottom),12px)+84px)] lg:bottom-8';

export function Toast() {
  const { toast } = useSlip();
  const update = useSyncExternalStore(onUpdateReady, updateReady, () => false);
  if (!toast && !update) return null;
  return (
    <div className={`pointer-events-none fixed inset-x-0 z-50 flex flex-col items-center gap-2 px-4 ${DOCK_OFFSET}`} role="status" aria-live="polite">
      {update && (
        <button
          type="button"
          onClick={applyUpdate}
          className="animate-float-in pointer-events-auto flex items-center gap-2.5 rounded-full border border-accent/40 bg-elevated/95 py-2 pl-3 pr-2 text-sm font-medium text-text shadow-pop backdrop-blur-xl active:scale-[0.98]"
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-accent/15 text-accent">
            <RefreshCw size={14} />
          </span>
          New PropPulse update ready
          <span className="rounded-full bg-accent px-3 py-1 text-xs font-semibold text-ink">Tap to refresh</span>
        </button>
      )}
      {toast && (
        <div key={toast.id} className="animate-float-in flex items-center gap-2 rounded-full border border-accent/30 bg-elevated/95 px-4 py-2.5 text-sm font-medium text-text backdrop-blur-xl">
          <CheckCircle2 size={16} className="text-accent" />
          {toast.text}
        </div>
      )}
    </div>
  );
}
