import { CheckCircle2 } from 'lucide-react';
import { useSlip } from '../context/SlipContext';

export function Toast() {
  const { toast } = useSlip();
  if (!toast) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 lg:bottom-8" role="status" aria-live="polite">
      <div key={toast.id} className="animate-float-in flex items-center gap-2 rounded-full border border-accent/30 bg-elevated/95 px-4 py-2.5 text-sm font-medium text-text backdrop-blur-xl">
        <CheckCircle2 size={16} className="text-accent" />
        {toast.text}
      </div>
    </div>
  );
}
