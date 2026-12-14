import type { ReactNode } from 'react';
import type { GlossaryTerm } from '../../lib/glossary';
import { cn } from '../../lib/cn';
import { InfoTip } from './InfoTip';

interface BentoProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  /** Glossary entry explained by an ⓘ next to the title. */
  info?: GlossaryTerm;
  /** Extra inline element after the title (e.g. a Demo tag). */
  badge?: ReactNode;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
  as?: 'section' | 'div' | 'article';
  id?: string;
}

export function Bento({ title, subtitle, icon, action, info, badge, className, bodyClassName, children, as: Tag = 'section', id }: BentoProps) {
  return (
    <Tag id={id} className={cn('bento animate-float-in', className)}>
      {(title || action) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
          <div className="min-w-[min(100%,220px)] flex-1">
            {title && (
              <h2 className="bento-title">
                {icon && <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white/[0.06] text-accent">{icon}</span>}
                <span className="truncate">{title}</span>
                {info && <InfoTip term={info} />}
                {badge}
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
