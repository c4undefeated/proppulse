<?php
/**
 * GET /api/admin-me.php — the owner's control panel data (never cached).
 *
 * 200 → { ok, authenticated, email, configured, stats?: { members: { active, trialing, pastDue,
 *         canceled, other, total }, subscribers: [{ email, name, status, cancelAtPeriodEnd,
 *         trialEndsAt, currentPeriodEnd, updatedAt }], sync: [{ provider, sport, status,
 *         finishedAt, quotaRemaining, message }], quotaRemaining, latestSnapshotAt,
 *         trackedPlayers, liveProps, dataQuality: { checkedAt, level, issues: [{ code, severity,
 *         sport, count, title, detail, examples }] }, whop: { signIn, webhook, checkout } } }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $db = pp_db();
    $row = pp_admin_session();
    if ($row === null) {
        return ['ok' => true, 'authenticated' => false, 'email' => null, 'configured' => pp_auth_ready() && pp_admin_row($db) !== null];
    }
    $iso = fn ($t) => $t ? gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($t . ' UTC')) : null;

    $counts = ['active' => 0, 'trialing' => 0, 'pastDue' => 0, 'canceled' => 0, 'other' => 0, 'total' => 0];
    foreach ($db->query('SELECT status, COUNT(*) AS n FROM whop_memberships GROUP BY status') as $r) {
        $key = match ($r['status']) { 'active' => 'active', 'trialing' => 'trialing', 'past_due' => 'pastDue', 'canceled', 'expired' => 'canceled', default => 'other' };
        $counts[$key] += (int) $r['n'];
        $counts['total'] += (int) $r['n'];
    }
    $subs = [];
    foreach ($db->query('SELECT email, name, status, cancel_at_period_end, trial_ends_at, current_period_end, updated_at FROM whop_memberships ORDER BY updated_at DESC LIMIT 300') as $r) {
        $subs[] = [
            'email' => $r['email'], 'name' => $r['name'], 'status' => $r['status'], 'cancelAtPeriodEnd' => (bool) $r['cancel_at_period_end'],
            'trialEndsAt' => $iso($r['trial_ends_at']), 'currentPeriodEnd' => $iso($r['current_period_end']), 'updatedAt' => $iso($r['updated_at']),
        ];
    }
    $sync = [];
    foreach ($db->query("SELECT provider, sport, status, finished_at, started_at, quota_remaining, message FROM sync_runs ORDER BY id DESC LIMIT 12") as $r) {
        $sync[] = ['provider' => $r['provider'], 'sport' => $r['sport'], 'status' => $r['status'], 'finishedAt' => $iso($r['finished_at'] ?? $r['started_at']),
            'quotaRemaining' => $r['quota_remaining'] === null ? null : (int) $r['quota_remaining'], 'message' => $r['message']];
    }
    $quota = $db->query("SELECT quota_remaining FROM sync_runs WHERE provider LIKE 'propline%' AND quota_remaining IS NOT NULL ORDER BY id DESC LIMIT 1")->fetchColumn();
    $latest = $db->query('SELECT MAX(captured_at) FROM prop_odds_current')->fetchColumn();
    try {
        $quality = (new DataQuality($db))->audit();
    } catch (Throwable $e) {
        error_log('[PropPulse] data quality: ' . $e->getMessage());
        $quality = ['checkedAt' => gmdate('Y-m-d\TH:i:s\Z'), 'level' => 'unknown', 'issues' => [[
            'code' => 'audit_failed', 'severity' => 'error', 'sport' => null, 'count' => 0, 'title' => 'Data-quality check failed', 'detail' => 'See the server error log.', 'examples' => [],
        ]]];
    }

    return [
        'ok' => true,
        'authenticated' => true,
        'email' => strtolower($row['email']),
        'configured' => true,
        'stats' => [
            'members' => $counts,
            'subscribers' => $subs,
            'sync' => $sync,
            'quotaRemaining' => $quota === false ? null : (int) $quota,
            'latestSnapshotAt' => $iso($latest ?: null),
            'dataQuality' => $quality,
            'trackedPlayers' => (int) $db->query('SELECT COUNT(*) FROM players WHERE is_tracked = 1')->fetchColumn(),
            'liveProps' => (int) $db->query('SELECT COUNT(DISTINCT player_id, market) FROM prop_odds_current WHERE commence_time > UTC_TIMESTAMP() - INTERVAL ' . (int) PROPS_STALE_HOURS . ' HOUR')->fetchColumn(),
            'whop' => [
                'signIn' => (string) WHOP_CLIENT_ID !== '' && (string) WHOP_CLIENT_SECRET !== '',
                'apiKey' => (string) WHOP_API_KEY !== '',
                'webhook' => (string) WHOP_WEBHOOK_SECRET !== '',
                'checkout' => (string) WHOP_CHECKOUT_URL !== '',
            ],
        ],
    ];
}, 'GET', false);
