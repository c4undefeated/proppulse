import type { PropLine } from '../data/types';
import type { Freshness } from './freshness';

/** Why a prop's numbers should not be trusted right now (empty = fine). */
export type PropIssue = 'stale' | 'team-mismatch';

export const PROP_ISSUE_LABEL: Record<PropIssue, string> = {
  stale: 'Stale prices',
  'team-mismatch': 'Team / game mismatch',
};

export const PROP_ISSUE_DETAIL: Record<PropIssue, string> = {
  stale: 'No book has refreshed this price recently: the line or odds may have moved, so Edge and EV are not reliable.',
  'team-mismatch': 'The player’s team is not one of the two teams in the game this prop is listed for (a trade or a wrong player match). Check before using it.',
};

/**
 * Issues that make a prop's Edge Score / EV misleading. Such props stay visible (with a badge)
 * on the Board and in Player Lab, but are left out of rankings ("top edges", the EV scanner) so
 * bad data never sits at the top of a list.
 */
export function propIssues(prop: PropLine, fresh: (iso: string | null | undefined) => Freshness): PropIssue[] {
  const out: PropIssue[] = [];
  if (fresh(prop.updatedAt).kind === 'stale') out.push('stale');
  if (prop.warnings?.includes('team-mismatch')) out.push('team-mismatch');
  return out;
}

/** Split props into rankable ones and those left out, with a count per reason. */
export function splitReliable(props: PropLine[], fresh: (iso: string | null | undefined) => Freshness) {
  const ok: PropLine[] = [];
  const excluded: Record<PropIssue, number> = { stale: 0, 'team-mismatch': 0 };
  let left = 0;
  props.forEach((p) => {
    const issues = propIssues(p, fresh);
    if (!issues.length) ok.push(p);
    else {
      left++;
      issues.forEach((i) => excluded[i]++);
    }
  });
  return { ok, excluded, left };
}

export const excludedNote = (excluded: Record<PropIssue, number>, left: number): string | null => {
  if (!left) return null;
  const parts = (Object.keys(excluded) as PropIssue[]).filter((k) => excluded[k]).map((k) => `${excluded[k]} ${PROP_ISSUE_LABEL[k].toLowerCase()}`);
  return `${left} prop${left === 1 ? '' : 's'} left out of this ranking: ${parts.join(', ')}.`;
};
