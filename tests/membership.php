<?php
/**
 * C1 Whop membership reconciliation and the ops helpers, against a database. A fake Whop
 * (injected closure) stands in for the API, so missed / late webhooks, Whop outages and the
 * per-user rate limit are tested without network access.
 *
 *   php tests/membership.php     (needs PP_DB_*; CI sets PP_REQUIRE_DB_TESTS=1, see tests/setup-db.php)
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/jobs.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

// Pure: the scrubber never lets customer details or secrets into ops logs / alerts.
$check('scrub: email removed', !str_contains(pp_ops_scrub('user jane.doe@example.com failed'), '@example.com'));
$check('scrub: bearer token removed', !str_contains(pp_ops_scrub('Authorization: Bearer abc.def.ghi'), 'abc.def.ghi'));
$check('scrub: long key-like strings removed', !str_contains(pp_ops_scrub('key 9f8e7d6c5b4a39281706f5e4d3c2b1a0ffeeddcc'), '9f8e7d6c5b4a'));
$check('scrub: ordinary text kept', pp_ops_scrub('Whop API /memberships → HTTP 503') === 'Whop API /memberships → HTTP 503');

$db = null;
$skip = null;
try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
    $skip = $db ? null : 'PP_DB_NAME is not set';
} catch (Throwable $e) {
    $skip = 'database unreachable: ' . $e->getMessage();
}
if ($db === null) {
    echo "\nSKIPPED database tests (membership reconciliation): $skip\n";
    if (getenv('PP_REQUIRE_DB_TESTS') === '1') {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        exit(1);
    }
    exit($fails ? 1 : 0);
}
$pure = $ran;

$tag = 'user_t' . bin2hex(random_bytes(4));
$uid = fn (string $k) => $tag . $k;
$iso = fn (int $t) => gmdate('Y-m-d\TH:i:s\Z', $t);
$now = time();
$row = function (string $u) use ($db): array {
    $q = $db->prepare('SELECT * FROM whop_memberships WHERE whop_user_id = ?');
    $q->execute([$u]);
    return $q->fetch() ?: [];
};
$seed = function (string $u, string $status, ?int $end, ?int $refreshed = null) use ($db): void {
    $db->prepare('INSERT INTO whop_memberships (whop_user_id, membership_id, status, current_period_end, refreshed_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$u, 'mem_' . $u, $status, $end ? gmdate('Y-m-d H:i:s', $end) : null, $refreshed ? gmdate('Y-m-d H:i:s', $refreshed) : null]);
};
$calls = 0;
$whopSays = function (array $memberships) use (&$calls): Closure {
    return function (string $u) use ($memberships, &$calls): array {
        $calls++;
        return $memberships;
    };
};
$whopDown = function () use (&$calls): Closure {
    return function () use (&$calls): array {
        $calls++;
        throw new RuntimeException('Whop API /memberships → HTTP 503');
    };
};

try {
    // Missed renewal webhook: stored row says the period ended 2 days ago; Whop says renewed.
    $seed($uid('a'), 'active', $now - 2 * 86400);
    $check('db: missed renewal webhook → stored row looks lapsed', !pp_member_active($row($uid('a'))));
    $renewed = [['id' => 'mem_x', 'status' => 'active', 'current_period_end' => $iso($now + 28 * 86400), 'created_at' => $iso($now - 60 * 86400)]];
    $calls = 0;
    $r = pp_whop_reconcile($db, $uid('a'), $whopSays($renewed), $now);
    $check('db: reconcile asks Whop and stores the renewal', $r['checked'] && $r['ok'] && $calls === 1 && pp_member_active($row($uid('a'))));
    $check('db: reconcile records when Whop was checked', $row($uid('a'))['refreshed_at'] === gmdate('Y-m-d H:i:s', $now));

    // Rate limit: a second check within 10 minutes does not call Whop.
    $calls = 0;
    $r2 = pp_whop_reconcile($db, $uid('a'), $whopSays([]), $now + 5 * 60);
    $check('db: second check inside 10 min is rate-limited (Whop not called)', !$r2['checked'] && $r2['reason'] === 'rate_limited' && $calls === 0);
    $check('db: rate limit reports seconds until the next check', $r2['retryAfter'] === 5 * 60);
    $check('db: rate-limited check leaves access unchanged', pp_member_active($row($uid('a'))));
    $r3 = pp_whop_reconcile($db, $uid('a'), $whopSays($renewed), $now + 10 * 60);
    $check('db: after 10 minutes Whop can be asked again', $r3['checked'] && $calls === 1);

    // Missed cancellation webhook: Whop says canceled + period over → access ends.
    $seed($uid('b'), 'active', $now + 86400);
    pp_whop_reconcile($db, $uid('b'), $whopSays([['id' => 'mem_b', 'status' => 'expired', 'current_period_end' => $iso($now - 86400), 'created_at' => $iso($now - 90 * 86400)]]), $now);
    $check('db: Whop says expired → stored as expired, no access', $row($uid('b'))['status'] === 'expired' && !pp_member_active($row($uid('b'))));

    // Whop outage: the stored state is kept (an active member keeps access, a lapsed one is not
    // given access) and the error is recorded without secrets.
    $seed($uid('c'), 'active', $now + 3 * 86400);
    $events = pp_ops_count($db, 'reconcile_failed', 3600);
    $r = pp_whop_reconcile($db, $uid('c'), $whopDown(), $now);
    $check('db: Whop down → result whop_error', $r['checked'] && !$r['ok'] && $r['reason'] === 'whop_error');
    $check('db: Whop down → active member keeps access', pp_member_active($row($uid('c'))));
    $check('db: Whop down → refresh_error recorded', str_contains((string) $row($uid('c'))['refresh_error'], 'HTTP 503'));
    $check('db: Whop down → ops event for the alerts', pp_ops_count($db, 'reconcile_failed', 3600) === $events + 1);
    $seed($uid('d'), 'canceled', $now - 5 * 86400);
    pp_whop_reconcile($db, $uid('d'), $whopDown(), $now);
    $check('db: Whop down → lapsed member is not given access', !pp_member_active($row($uid('d'))));
    pp_whop_reconcile($db, $uid('c'), $whopSays([['id' => 'mem_c', 'status' => 'active', 'current_period_end' => $iso($now + 30 * 86400)]]), $now + 11 * 60);
    $check('db: a good check clears refresh_error', $row($uid('c'))['refresh_error'] === null);

    // A user with no row yet (signed in while the DB write failed): reconcile creates it.
    $r = pp_whop_reconcile($db, $uid('e'), $whopSays([['id' => 'mem_e', 'status' => 'trialing', 'current_period_end' => $iso($now + 2 * 86400)]]), $now);
    $check('db: reconcile creates a missing row', $r['ok'] && pp_member_active($row($uid('e'))) && $row($uid('e'))['status'] === 'trialing');

    // Concurrent requests: only one claim wins inside the window.
    $seed($uid('f'), 'expired', $now - 86400);
    $calls = 0;
    $f = $whopSays([]);
    pp_whop_reconcile($db, $uid('f'), $f, $now);
    pp_whop_reconcile($db, $uid('f'), $f, $now);
    $check('db: two simultaneous checks call Whop once', $calls === 1);

    // Daily sweep: picks memberships ending within 48 h or ended within 72 h, and past_due.
    $seed($uid('g'), 'active', $now + 20 * 3600);            // ends tomorrow → due
    $seed($uid('h'), 'active', $now + 20 * 86400);           // far away → not due
    $seed($uid('i'), 'past_due', $now + 20 * 86400);         // past_due → due
    $seed($uid('j'), 'active', $now - 30 * 3600);            // ended yesterday (missed webhook) → due
    $seed($uid('k'), 'expired', $now - 30 * 86400);          // long gone → not due
    $seed($uid('l'), 'active', $now + 3600, $now - 60);      // due but checked a minute ago → rate-limited
    $asked = [];
    $fetch = function (string $u) use (&$asked, $iso, $now): array {
        $asked[] = $u;
        return [['id' => 'mem_' . $u, 'status' => 'active', 'current_period_end' => $iso($now + 30 * 86400)]];
    };
    // Scope the sweep to this test's users: run it, then look only at our ids.
    pp_whop_reconcile_due($db, $fetch, $now + 60);
    $mine = array_values(array_filter($asked, fn ($u) => str_starts_with($u, $tag)));
    sort($mine);
    $check('db: daily sweep re-checks ending-soon, just-ended and past_due memberships', $mine === [$uid('g'), $uid('i'), $uid('j')]);
    $check('db: daily sweep renews the missed-webhook member', pp_member_active($row($uid('j'))));
    $check('db: daily sweep respects the per-user rate limit', !in_array($uid('l'), $asked, true));

    // Job gate: the daily job runs once per window.
    $key = 'test:' . $tag;
    $check('db: ops claim — first run allowed', pp_ops_claim($db, $key, 23 * 3600, $now));
    $check('db: ops claim — second run in the window refused', !pp_ops_claim($db, $key, 23 * 3600, $now + 3600));
    $check('db: ops claim — allowed again after the window', pp_ops_claim($db, $key, 23 * 3600, $now + 23 * 3600));
    $db->prepare('DELETE FROM ops_state WHERE k = ?')->execute([$key]);

    // Webhook failure events are counted for the alerts and carry no customer data.
    pp_ops_event($db, 'webhook_failed', 'membership.went_valid: PDOException for jane@example.com');
    $q = $db->query("SELECT detail FROM ops_events WHERE kind = 'webhook_failed' ORDER BY id DESC LIMIT 1");
    $check('db: webhook failure event stored without the email', !str_contains((string) $q->fetchColumn(), 'jane@'));
} finally {
    $db->prepare('DELETE FROM whop_memberships WHERE whop_user_id LIKE ?')->execute([$tag . '%']);
    $db->prepare("DELETE FROM ops_events WHERE kind IN ('reconcile_failed','webhook_failed') AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 HOUR")->execute();
}

echo "\ndatabase tests: " . ($ran - $pure) . " ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
