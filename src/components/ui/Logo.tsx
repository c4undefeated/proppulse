import { useId } from 'react';
import { cn } from '../../lib/cn';

/** PropPulse mark: a glowing Volt Lime pulse wave inside a rounded obsidian bubble. */
export function LogoMark({ size = 40, animated = false, className }: { size?: number; animated?: boolean; className?: string }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" className={className} role="img" aria-label="PropPulse">
      <defs>
        <linearGradient id={`bg-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1A1F2E" />
          <stop offset="1" stopColor="#07080C" />
        </linearGradient>
        <linearGradient id={`rim-${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#BBFF00" stopOpacity="0.55" />
          <stop offset="0.5" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="1" stopColor="#8B5CF6" stopOpacity="0.45" />
        </linearGradient>
        <radialGradient id={`glow-${id}`} cx="0.5" cy="0.55" r="0.5">
          <stop offset="0" stopColor="#BBFF00" stopOpacity="0.28" />
          <stop offset="1" stopColor="#BBFF00" stopOpacity="0" />
        </radialGradient>
        <filter id={`blur-${id}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="2.2" />
        </filter>
      </defs>
      <rect x="2" y="2" width="60" height="60" rx="20" fill={`url(#bg-${id})`} />
      <rect x="2.75" y="2.75" width="58.5" height="58.5" rx="19.25" fill="none" stroke={`url(#rim-${id})`} strokeWidth="1.5" />
      <circle cx="32" cy="34" r="24" fill={`url(#glow-${id})`} />
      <path
        d="M10 34 H21 L25.5 24 L31 44 L36.5 16 L41.5 38 L44.5 34 H54"
        fill="none"
        stroke="#BBFF00"
        strokeWidth="6"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.55"
        filter={`url(#blur-${id})`}
      />
      <path
        d="M10 34 H21 L25.5 24 L31 44 L36.5 16 L41.5 38 L44.5 34 H54"
        fill="none"
        stroke="#BBFF00"
        strokeWidth="3.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={animated ? '120' : undefined}
        className={animated ? 'animate-pulse-wave' : undefined}
      />
      <circle cx="54" cy="34" r="2.6" fill="#BBFF00" />
    </svg>
  );
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn('font-display text-lg font-bold tracking-tight', className)}>
      Prop<span className="text-volt">Pulse</span>
    </span>
  );
}
