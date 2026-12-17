<?php
/**
 * Whop membership reconciliation (C1): webhooks can be missed or arrive late, so PropPulse asks
 * Whop's API directly before it ever treats a paying member as lapsed.
 *
 *   pp_whop_reconcile()       re-read one user's memberships from Whop; at most once per user per
 *                             PP_RECONCILE_MINUTES (atomic claim on whop_memberships.refreshed_at),
 *                             so neither a page reload loop nor the Refresh button can hammer Whop.
 *   pp_whop_reconcile_due()   the daily cron sweep: every membership whose period ends (or ended)
 *                             within the reconcile window, re-read before access would lapse.
 *
 * A failed Whop call never changes access: the stored row is kept and only refresh_error is set.
 */
declare(strict_types=1);

require_once __DIR__ . '/ops.php';

const PP_RECONCILE_MINUTES = 10;
const PP_RECONCILE_AHEAD_HOURS = 48;    // daily sweep: periods ending within the next 2 days …
const PP_RECONCILE_BEHIND_HOURS = 72;   // … or that ended in the last 3 (a missed renewal webhook)
const PP_RECONCILE_DAILY_MAX = 200;

/** Is the Whop API configured (company key)? */
function pp_whop_api_ready(): bool
{
    return (string) WHOP_API_KEY !== '';
}

/**
 * Re-read a user's memberships from Whop, rate-limited per user.
 * @param ?Closure(string): array $fetch memberships for a user id (tests inject one; default: Whop's API)
 * @return array{checked: bool, ok: bool, reason: string, refreshedAt: ?string, retryAfter: int}
 *   checked = Whop was asked now; ok = the answer was stored; reason = rate_limited | not_configured |
 *   whop_error | updated
 */
function pp_whop_reconcile(PDO $db, string $userId, ?Closure $fetch = null, ?int $now = null): array
{
    $now ??= time();
    $stamp = gmdate('Y-m-d H:i:s', $now);
    if ($fetch === null && !pp_whop_api_ready()) {
        return ['checked' => false, 'ok' => false, 'reason' => 'not_configured', 'refreshedAt' => null, 'retryAfter' => 0];
    }
    // The row exists for every signed-in member (the sign-in callback writes it); make sure anyway.
    $db->prepare('INSERT IGNORE INTO whop_memberships (whop_user_id) VALUES (?)')->execute([$userId]);
    $claim = $db->prepare('UPDATE whop_memberships SET refreshed_at = ?
        WHERE whop_user_id = ? AND (refreshed_at IS NULL OR refreshed_at <= ?)');
    $claim->execute([$stamp, $userId, gmdate('Y-m-d H:i:s', $now - PP_RECONCILE_MINUTES * 60)]);
    if ($claim->rowCount() !== 1) {
        $q = $db->prepare('SELECT refreshed_at FROM whop_memberships WHERE whop_user_id = ?');
        $q->execute([$userId]);
        $last = (string) $q->fetchColumn();
        $wait = max(1, strtotime($last . ' UTC') + PP_RECONCILE_MINUTES * 60 - $now);
        return ['checked' => false, 'ok' => false, 'reason' => 'rate_limited', 'refreshedAt' => pp_iso_utc($last), 'retryAfter' => $wait];
    }
    try {
        $list = $fetch ? $fetch($userId) : pp_whop_user_memberships($userId);
        pp_store_membership($db, $userId, pp_pick_membership($list));
        $db->prepare('UPDATE whop_memberships SET refresh_error = NULL WHERE whop_user_id = ?')->execute([$userId]);
        return ['checked' => true, 'ok' => true, 'reason' => 'updated', 'refreshedAt' => pp_iso_utc($stamp), 'retryAfter' => PP_RECONCILE_MINUTES * 60];
    } catch (Throwable $e) {
        // Keep the stored access exactly as it was; record why (no secrets, no customer details).
        $msg = mb_substr(pp_ops_scrub($e->getMessage()), 0, 160);
        $db->prepare('UPDATE whop_memberships SET refresh_error = ? WHERE whop_user_id = ?')->execute([$msg, $userId]);
        pp_ops_event($db, 'reconcile_failed', $msg);
        error_log('[PropPulse] whop reconcile: ' . $msg);
        return ['checked' => true, 'ok' => false, 'reason' => 'whop_error', 'refreshedAt' => pp_iso_utc($stamp), 'retryAfter' => PP_RECONCILE_MINUTES * 60];
    }
}

/**
 * The daily sweep: re-read memberships whose access is about to end or just ended (a renewal
 * webhook may have been missed), plus past_due ones. Each user still goes through the per-user
 * rate limit. Returns counts for the cron log.
 * @return array{candidates: int, updated: int, failed: int, skipped: int}
 */
function pp_whop_reconcile_due(PDO $db, ?Closure $fetch = null, ?int $now = null): array
{
    $now ??= time();
    $q = $db->prepare("SELECT whop_user_id FROM whop_memberships
        WHERE whop_user_id LIKE 'user\\_%'
          AND ((current_period_end BETWEEN ? AND ? AND status IN ('active','trialing','past_due','canceled'))
               OR status = 'past_due')
        ORDER BY current_period_end LIMIT " . PP_RECONCILE_DAILY_MAX);
    $q->execute([gmdate('Y-m-d H:i:s', $now - PP_RECONCILE_BEHIND_HOURS * 3600), gmdate('Y-m-d H:i:s', $now + PP_RECONCILE_AHEAD_HOURS * 3600)]);
    $out = ['candidates' => 0, 'updated' => 0, 'failed' => 0, 'skipped' => 0];
    foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $uid) {
        $out['candidates']++;
        $r = pp_whop_reconcile($db, (string) $uid, $fetch, $now);
        $out[$r['ok'] ? 'updated' : ($r['reason'] === 'whop_error' ? 'failed' : 'skipped')]++;
    }
    return $out;
}

function pp_iso_utc(?string $t): ?string
{
    return $t ? gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($t . ' UTC')) : null;
}
