import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

interface BentoProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
  as?: 'section' | 'div' | 'article';
}

export function Bento({ title, subtitle, icon, action, className, bodyClassName, children, as: Tag = 'section' }: BentoProps) {
  return (
    <Tag className={cn('bento animate-float-in', className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-[min(100%,240px)] flex-1">
            {title && (
              <h2 className="bento-title">
                {icon && <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/[0.06] text-volt">{icon}</span>}
                <span className="truncate">{title}</span>
              </h2>
            )}
            {subtitle && <p className="bento-sub mt-1">{subtitle}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </Tag>
  );
}
