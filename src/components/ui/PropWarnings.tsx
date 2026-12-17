import { AlertTriangle } from 'lucide-react';
import type { PropLine } from '../../data/types';
import { BOOKS } from '../../data/constants';
import { PROP_ISSUE_DETAIL, PROP_ISSUE_LABEL, propStarted } from '../../lib/quality';
import { cn } from '../../lib/cn';

/**
 * Data warnings on a prop (stale prices are shown by FreshBadge): the game has started (lines
 * closed), the player's recent history is incomplete, the player is listed against a game his
 * team is not in, and, with `showPulled`, the books whose old quote was dropped.
 */
export function PropWarnings({ prop, showPulled = false, className }: { prop: PropLine; showPulled?: boolean; className?: string }) {
  const mismatch = prop.warnings?.includes('team-mismatch');
  const started = propStarted(prop);
  const incomplete = prop.warnings?.includes('history-incomplete');
  const pulled = showPulled ? (prop.pulledBooks ?? []) : [];
  if (!mismatch && !started && !incomplete && !pulled.length) return null;
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
      {started && (
        <span className="inline-flex items-center gap-1 rounded-full bg-teal/15 px-2 py-0.5 text-[10px] font-semibold text-teal" title={PROP_ISSUE_DETAIL.started} data-started>
          {PROP_ISSUE_LABEL.started}
        </span>
      )}
      {incomplete && (
        <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-semibold text-warn" title={PROP_ISSUE_DETAIL['history-incomplete']}>
          <AlertTriangle size={11} aria-hidden /> {PROP_ISSUE_LABEL['history-incomplete']}
        </span>
      )}
      {mismatch && (
        <span className="inline-flex items-center gap-1 rounded-full bg-warn/15 px-2 py-0.5 text-[10px] font-semibold text-warn" title={PROP_ISSUE_DETAIL['team-mismatch']}>
          <AlertTriangle size={11} aria-hidden /> {PROP_ISSUE_LABEL['team-mismatch']}
        </span>
      )}
      {pulled.length > 0 && (
        <span
          className="inline-flex items-center gap-1 rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold text-slate-300"
          title="These books stopped refreshing this prop (pulled it) or posted an invalid price. Their old quotes are not used anywhere."
        >
          Pulled: {pulled.map((b) => BOOKS[b]?.abbr ?? b).join(', ')}
        </span>
      )}
    </span>
  );
}
