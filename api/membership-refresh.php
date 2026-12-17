<?php
/**
 * POST /api/membership-refresh.php  (JSON body {}; same-origin)
 *
 * The "Refresh membership" button: re-reads the signed-in member's memberships from Whop and
 * stores the one that decides access. Rate-limited to once per user per 10 minutes (shared with
 * the automatic check in api/me.php), so the answer may be the stored state with retryAfter.
 *
 * 200 → { ok, active, status, currentPeriodEnd, checked, result: updated|rate_limited|whop_error|
 *         not_configured, membershipCheckedAt, retryAfter }
 * 401 → not signed in as a member
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    pp_json_body();   // JSON content type + same-origin check (a cross-site form cannot trigger it)
    $s = pp_read_signed('pp_session');
    $uid = is_string($s['uid'] ?? null) ? $s['uid'] : '';
    if ($uid === '' || pp_is_admin()) {
        throw new ApiError('Sign in with Whop to refresh a membership', 401);
    }
    $db = pp_db();
    $r = pp_whop_reconcile($db, $uid);
    $q = $db->prepare('SELECT status, current_period_end, refreshed_at FROM whop_memberships WHERE whop_user_id = ?');
    $q->execute([$uid]);
    $row = $q->fetch() ?: ['status' => 'inactive', 'current_period_end' => null, 'refreshed_at' => null];
    return [
        'ok' => true,
        'active' => pp_member_active($row),
        'status' => $row['status'],
        'currentPeriodEnd' => pp_iso_utc($row['current_period_end']),
        'checked' => $r['checked'],
        'result' => $r['reason'],
        'membershipCheckedAt' => pp_iso_utc($row['refreshed_at']),
        'retryAfter' => $r['retryAfter'],
    ];
}, 'POST', false);
