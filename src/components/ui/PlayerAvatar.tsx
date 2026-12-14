import type { Player } from '../../data/types';
import { cn } from '../../lib/cn';

const SIZES = {
  xs: 'h-7 w-7 text-[10px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-12 w-12 text-sm',
  lg: 'h-20 w-20 text-2xl sm:h-24 sm:w-24 sm:text-3xl',
};

export function PlayerAvatar({ player, size = 'md', ring = false, className }: { player: Player; size?: keyof typeof SIZES; ring?: boolean; className?: string }) {
  const initials = `${player.firstName[0] ?? ''}${player.lastName.replace(/^St\. /, 'S')[0] ?? ''}`;
  return (
    <span
      className={cn('relative inline-grid shrink-0 place-items-center rounded-full font-display font-bold text-white', SIZES[size], ring && 'ring-2 ring-volt/70 ring-offset-2 ring-offset-[#121621]', className)}
      style={{
        background: `radial-gradient(120% 120% at 30% 20%, ${player.teamColor} 0%, ${player.teamColor}CC 45%, #0B0E15 100%)`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.25), 0 8px 24px -8px ${player.teamColor}AA`,
      }}
      aria-hidden
    >
      <span className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">{initials}</span>
      {size === 'lg' && player.jersey > 0 && (
        <span
          className="absolute -bottom-1 -right-1 grid h-8 min-w-8 place-items-center rounded-full border-2 border-[#121621] px-1.5 text-xs font-bold text-obsidian"
          style={{ background: player.teamColorAlt === '#000000' ? '#F5F7FF' : player.teamColorAlt }}
        >
          {player.jersey}
        </span>
      )}
    </span>
  );
}
