<?php
/**
 * O1 monitoring: which conditions raise alerts, throttling / repeat / resolve, and that alert
 * text never carries secrets or customer details.
 *
 *   php tests/monitor.php    (pure checks always; dispatch checks need PP_DB_*)
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
putenv('PP_WHOP_API_KEY=apikey_SECRET_abcdefghijklmnopqrstuvwxyz0123456789');
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/monitor.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

$audit = ['issues' => [
    ['code' => 'sync_overdue', 'severity' => 'error', 'sport' => 'NFL', 'count' => 1, 'title' => 'Odds sync overdue'],
    ['code' => 'sync_failures_24h', 'severity' => 'warn', 'sport' => 'NFL', 'count' => 8, 'title' => 'Repeated sync failures'],
    ['code' => 'quota_exhausted', 'severity' => 'error', 'sport' => null, 'count' => 12, 'title' => 'PropLine quota used up'],
    ['code' => 'props_stale', 'severity' => 'warn', 'sport' => 'NBA', 'count' => 4, 'title' => 'Props with stale prices'],
    ['code' => 'did_not_play', 'severity' => 'info', 'sport' => 'NBA', 'count' => 3, 'title' => 'Recent games not played'],
]];
$a = pp_alerts_evaluate($audit, ['webhook_failed' => 2, 'reconcile_failed' => 1, 'settle_quota' => 1, 'job_failed' => 0]);
$check('alerts: overdue sync per league', isset($a['sync_overdue:NFL']));
$check('alerts: repeated failures per league', isset($a['sync_failures_24h:NFL']) && str_contains($a['sync_failures_24h:NFL'], '(8)'));
$check('alerts: quota exhausted', isset($a['quota_exhausted']));
$check('alerts: Whop webhook failures', isset($a['webhook_failed']) && str_contains($a['webhook_failed'], '2 time'));
$check('alerts: settlement paused by quota', isset($a['settle_quota']));
$check('alerts: a single reconcile failure is below the threshold', !isset($a['reconcile_failed']));
$check('alerts: stale props / did-not-play do not page anyone', !isset($a['props_stale:NBA']) && !isset($a['did_not_play:NBA']));
$check('alerts: no failure → no job alert', !isset($a['job_failed']));
$leaky = pp_alerts_evaluate(['issues' => [['code' => 'sync_error', 'severity' => 'error', 'sport' => 'NFL', 'count' => 1, 'title' => 'failed for jane@example.com with apikey_SECRET_abcdefghijklmnopqrstuvwxyz0123456789']]], []);
$check('alerts: emails and configured secrets are scrubbed', !str_contains(implode(' ', $leaky), 'jane@') && !str_contains(implode(' ', $leaky), 'apikey_SECRET'));

try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
} catch (Throwable $e) {
    $db = null;
}
if ($db === null) {
    echo "\nSKIPPED alert dispatch database tests: no database\n";
    if (getenv('PP_REQUIRE_DB_TESTS') === '1') {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        exit(1);
    }
    exit($fails ? 1 : 0);
}
$pure = $ran;
$db->exec("DELETE FROM ops_state WHERE k LIKE 'alert:%'");
$sent = [];
$send = function (string $t) use (&$sent): bool {
    $sent[] = $t;
    return true;
};
$now = time();
try {
    $alerts = ['sync_overdue:NFL' => 'NFL · Odds sync overdue (1)', 'webhook_failed' => 'Whop webhook processing failed 1 time(s) in the last hour'];
    $r = pp_alerts_dispatch($db, $alerts, $send, $now);
    $check('dispatch: new alerts are sent once each', $r['sent'] === 2 && count($sent) === 2);
    $check('dispatch: message says what to do', str_contains($sent[0], 'What to do:') && str_contains($sent[0], 'cron'));
    $sent = [];
    pp_alerts_dispatch($db, $alerts, $send, $now + 900);
    $check('dispatch: still firing 15 min later → not repeated (throttled)', $sent === []);
    pp_alerts_dispatch($db, $alerts, $send, $now + PP_ALERT_REPEAT_HOURS * 3600 + 60);
    $check('dispatch: reminder after the repeat window', count($sent) === 2);
    $sent = [];
    $r = pp_alerts_dispatch($db, ['webhook_failed' => $alerts['webhook_failed']], $send, $now + 7 * 3600);
    $check('dispatch: cleared condition → one resolved message', $r['resolved'] === 1 && count($sent) === 1 && str_contains($sent[0], 'resolved: sync_overdue:NFL'));
    $sent = [];
    pp_alerts_dispatch($db, ['webhook_failed' => $alerts['webhook_failed']], $send, $now + 7 * 3600 + 900);
    $check('dispatch: resolved is not repeated', $sent === []);
    $failing = fn (string $t): bool => false;
    $r = pp_alerts_dispatch($db, ['quota_exhausted' => 'PropLine quota used up (0)'], $failing, $now);
    $r2 = pp_alerts_dispatch($db, ['quota_exhausted' => 'PropLine quota used up (0)'], $send, $now + 60);
    $check('dispatch: an undelivered alert is retried on the next run', $r['sent'] === 0 && $r2['sent'] === 1);
} finally {
    $db->exec("DELETE FROM ops_state WHERE k LIKE 'alert:%'");
}

echo "\nalert dispatch database tests: " . ($ran - $pure) . " ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
