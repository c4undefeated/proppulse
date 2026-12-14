import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export function EmptyState({ icon, title, children, action, className }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex flex-col items-center gap-3 rounded-3xl border border-dashed border-white/10 px-6 py-10 text-center', className)}>
      {icon && <span className="grid h-12 w-12 place-items-center rounded-full bg-white/[0.05] text-slate-300">{icon}</span>}
      <p className="font-display text-base font-semibold text-text">{title}</p>
      {children && <div className="max-w-md text-sm leading-relaxed text-muted">{children}</div>}
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
