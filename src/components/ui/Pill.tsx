import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type PillTone = 'volt' | 'violet' | 'cyan' | 'coral';

interface PillButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  tone?: PillTone;
  size?: 'sm' | 'md';
  children: ReactNode;
}

export function PillButton({ active, tone = 'volt', size = 'md', className, children, ...rest }: PillButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn('pill', size === 'sm' && 'pill-sm', active ? `pill-${tone}` : 'pill-idle', className)}
      {...rest}
    >
      {children}
    </button>
  );
}

interface PillGroupProps<T extends string> {
  options: { value: T; label: ReactNode; hint?: string }[];
  value: T;
  onChange: (v: T) => void;
  tone?: PillTone;
  size?: 'sm' | 'md';
  className?: string;
  ariaLabel: string;
}

export function PillGroup<T extends string>({ options, value, onChange, tone, size, className, ariaLabel }: PillGroupProps<T>) {
  return (
    <div role="group" aria-label={ariaLabel} className={cn('flex gap-2 overflow-x-auto no-scrollbar', className)}>
      {options.map((o) => (
        <PillButton key={o.value} active={o.value === value} tone={tone} size={size} title={o.hint} onClick={() => onChange(o.value)}>
          {o.label}
        </PillButton>
      ))}
    </div>
  );
}

export function Tag({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-[11px] font-medium text-slate-300', className)}>
      {children}
    </span>
  );
}
