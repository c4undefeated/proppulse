import type { PropLine } from '../data/types';
import type { Freshness } from './freshness';

/** Why a prop's numbers should not be trusted right now (empty = fine). */
export type PropIssue = 'started' | 'stale' | 'team-mismatch' | 'history-incomplete';

export const PROP_ISSUE_LABEL: Record<PropIssue, string> = {
  started: 'In progress · Lines closed',
  stale: 'Stale prices',
  'team-mismatch': 'Team / game mismatch',
  'history-incomplete': 'History incomplete',
};

export const PROP_ISSUE_DETAIL: Record<PropIssue, string> = {
  started: 'This game has started. The prices shown are the last pre-game lines; new picks and parlay legs are not accepted.',
  stale: 'No book has refreshed this price recently: the line or odds may have moved, so Edge and EV are not reliable.',
  'team-mismatch': 'The player’s team is not one of the two teams in the game this prop is listed for (a trade or a wrong player match). Check before using it.',
  'history-incomplete': 'Some of this player’s recent games are missing from the box scores, so the hit rates and Edge Score may be off.',
};

/** Has this prop's game started? The server's flag, or its start time against this device's clock. */
export function propStarted(prop: Pick<PropLine, 'warnings' | 'startsAt'>, now = Date.now()): boolean {
  if (prop.warnings?.includes('started')) return true;
  const t = prop.startsAt ? Date.parse(prop.startsAt) : NaN;
  return Number.isFinite(t) && t <= now;
}

/** Has a game (ISO start) started? Used for picks saved on this device. */
export const gameStarted = (iso: string | null | undefined, now = Date.now()): boolean => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) && t <= now;
};

/**
 * Issues that make a prop's Edge Score / EV misleading. Such props stay visible (with a badge)
 * on the Board and in Player Lab, but are left out of rankings ("top edges", the EV scanner) so
 * bad data never sits at the top of a list.
 */
export function propIssues(prop: PropLine, fresh: (iso: string | null | undefined) => Freshness, now = Date.now()): PropIssue[] {
  const out: PropIssue[] = [];
  if (propStarted(prop, now)) out.push('started');
  else if (fresh(prop.updatedAt).kind === 'stale') out.push('stale');
  if (prop.warnings?.includes('team-mismatch')) out.push('team-mismatch');
  if (prop.warnings?.includes('history-incomplete')) out.push('history-incomplete');
  return out;
}

/** Split props into rankable ones and those left out, with a count per reason. */
export function splitReliable(props: PropLine[], fresh: (iso: string | null | undefined) => Freshness, now = Date.now()) {
  const ok: PropLine[] = [];
  const excluded: Record<PropIssue, number> = { started: 0, stale: 0, 'team-mismatch': 0, 'history-incomplete': 0 };
  let left = 0;
  props.forEach((p) => {
    const issues = propIssues(p, fresh, now);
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
