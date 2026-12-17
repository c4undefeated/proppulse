<?php
/**
 * HTTP-level integration tests: the real endpoints served by PHP's built-in server against the
 * disposable database, with a fake Whop API (tests/fixtures/fake-whop.php). Covers what unit
 * tests cannot: the session cookie → me.php → Whop recheck path (missed webhook), the Refresh
 * membership endpoint and its rate limit, and the migration token never being accepted in a URL.
 *
 *   PP_DB_* … PP_REQUIRE_DB_TESTS=1 php tests/http-integration.php
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
$secret = str_repeat('s', 64);
putenv('PP_SESSION_SECRET=' . $secret);
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/ops.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};
try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
} catch (Throwable $e) {
    $db = null;
}
if ($db === null) {
    echo "SKIPPED http integration tests: no database\n";
    exit(getenv('PP_REQUIRE_DB_TESTS') === '1' ? 1 : 0);
}

$root = dirname(__DIR__);
$state = tempnam(sys_get_temp_dir(), 'fakewhop');
$port = fn () => (function () { $s = stream_socket_server('tcp://127.0.0.1:0'); $n = (int) substr(strrchr(stream_socket_get_name($s, false), ':'), 1); fclose($s); return $n; })();
$whopPort = $port();
$appPort = $port();
$migrate = str_repeat('m', 64);
$env = [
    'PATH' => getenv('PATH'),
    'FAKE_WHOP_STATE' => $state,
    'PP_USE_MOCK_DATA' => 'false',
    'PP_SESSION_SECRET' => $secret,
    'PP_MIGRATE_TOKEN' => $migrate,
    'PP_SYNC_TOKEN' => str_repeat('y', 64),
    'PP_WHOP_BASE' => "http://127.0.0.1:$whopPort",
    'PP_WHOP_API_KEY' => 'fake-whop-key',
    'PP_WHOP_CLIENT_ID' => 'app_test',
    'PP_WHOP_CHECKOUT_URL' => 'https://whop.com/checkout/test',
    'PP_WHOP_WEBHOOK_SECRET' => 'ws_test_webhook_secret_0123456789',
];
foreach (['PP_DB_HOST', 'PP_DB_PORT', 'PP_DB_NAME', 'PP_DB_USER', 'PP_DB_PASS'] as $k) {
    $env[$k] = (string) getenv($k);
}
$procs = [];
$start = function (array $cmd) use ($env, $root, &$procs): void {
    $procs[] = proc_open($cmd, [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $pipes, $root, $env);
};
$start([PHP_BINARY, '-S', "127.0.0.1:$whopPort", 'tests/fixtures/fake-whop.php']);
$start([PHP_BINARY, '-S', "127.0.0.1:$appPort", '-t', $root]);
for ($i = 0; $i < 50 && !@fsockopen('127.0.0.1', $appPort); $i++) {
    usleep(100000);
}

$req = function (string $method, string $path, array $headers = [], ?string $body = null) use ($appPort): array {
    $ch = curl_init("http://127.0.0.1:$appPort/$path");
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_HTTPHEADER => $headers, CURLOPT_TIMEOUT => 30]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    $raw = (string) curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return [$code, json_decode($raw, true) ?? $raw];
};
$setWhop = function (string $mode, array $memberships) use ($state): void {
    file_put_contents($state, json_encode(['mode' => $mode, 'memberships' => $memberships, 'calls' => 0]));
};
$calls = fn () => (int) (json_decode((string) file_get_contents($state), true)['calls'] ?? 0);

$uid = 'user_h' . bin2hex(random_bytes(4));
$cookie = 'Cookie: pp_session=' . pp_sign('pp_session', ['uid' => $uid, 'email' => '', 'exp' => time() + 3600]);
$iso = fn (int $t) => gmdate('Y-m-d\TH:i:s\Z', $t);

try {
    // Missed renewal webhook: stored as lapsed, Whop says active.
    $db->prepare("INSERT INTO whop_memberships (whop_user_id, membership_id, status, current_period_end) VALUES (?, 'mem_old', 'active', ?)")
        ->execute([$uid, gmdate('Y-m-d H:i:s', time() - 2 * 86400)]);
    $setWhop('ok', [$uid => [['id' => 'mem_new', 'status' => 'active', 'current_period_end' => $iso(time() + 29 * 86400), 'created_at' => $iso(time() - 40 * 86400)]]]);
    [$code, $me] = $req('GET', 'api/me.php', [$cookie]);
    $check('http: me.php rechecks Whop for a lapsed-looking member (missed webhook) → active', $code === 200 && ($me['active'] ?? null) === true && ($me['reconciled'] ?? null) === true && $calls() === 1);
    [$code, $props] = $req('GET', 'api/get-props.php?sport=NBA', [$cookie]);
    $check('http: renewed member can read gated data', $code === 200);

    // Cancellation seen by Whop: next check (after the window) removes access.
    $db->prepare('UPDATE whop_memberships SET refreshed_at = UTC_TIMESTAMP() - INTERVAL 11 MINUTE, current_period_end = UTC_TIMESTAMP() - INTERVAL 1 DAY WHERE whop_user_id = ?')->execute([$uid]);
    $setWhop('ok', [$uid => [['id' => 'mem_new', 'status' => 'canceled', 'current_period_end' => $iso(time() - 86400)]]]);
    [$code, $me] = $req('GET', 'api/me.php', [$cookie]);
    $check('http: Whop says canceled → inactive, checkout allowed (check succeeded)', ($me['active'] ?? null) === false && ($me['membershipCheckFailed'] ?? null) === false && $me['membershipCheckedAt'] !== null);
    [$code] = $req('GET', 'api/get-props.php?sport=NBA', [$cookie]);
    $check('http: inactive member gets 401 on gated data', $code === 401);
    $check('http: the 401 request did not call Whop again (rate limit)', $calls() === 1);

    // Refresh button: rate-limited inside 10 minutes.
    $json = ['Content-Type: application/json', $cookie, "Origin: http://127.0.0.1:$appPort", "Host: 127.0.0.1:$appPort"];
    [$code, $r] = $req('POST', 'api/membership-refresh.php', $json, '{}');
    $check('http: Refresh membership inside 10 min → rate_limited, Whop not called', $code === 200 && ($r['result'] ?? null) === 'rate_limited' && $r['retryAfter'] > 0 && $calls() === 1);
    [$code] = $req('POST', 'api/membership-refresh.php', ['Content-Type: application/json', $cookie, 'Origin: https://evil.example'], '{}');
    $check('http: Refresh membership refuses a cross-site request', $code === 403);
    [$code] = $req('POST', 'api/membership-refresh.php', ['Content-Type: application/json'], '{}');
    $check('http: Refresh membership needs a session', $code === 401);

    // After the window the button reaches Whop; Whop down → stored state kept, failure flagged.
    $db->prepare('UPDATE whop_memberships SET refreshed_at = UTC_TIMESTAMP() - INTERVAL 11 MINUTE WHERE whop_user_id = ?')->execute([$uid]);
    $setWhop('down', []);
    [$code, $r] = $req('POST', 'api/membership-refresh.php', $json, '{}');
    $check('http: Refresh with Whop down → whop_error, status unchanged', ($r['result'] ?? null) === 'whop_error' && ($r['status'] ?? null) === 'canceled');
    [, $me] = $req('GET', 'api/me.php', [$cookie]);
    $check('http: me.php reports the failed check (UI offers Refresh before checkout)', ($me['membershipCheckFailed'] ?? null) === true);

    // Renewed after all: the button brings access back.
    $db->prepare('UPDATE whop_memberships SET refreshed_at = UTC_TIMESTAMP() - INTERVAL 11 MINUTE WHERE whop_user_id = ?')->execute([$uid]);
    $setWhop('ok', [$uid => [['id' => 'mem_new', 'status' => 'active', 'current_period_end' => $iso(time() + 30 * 86400)]]]);
    [, $r] = $req('POST', 'api/membership-refresh.php', $json, '{}');
    $check('http: Refresh after renewing → active', ($r['result'] ?? null) === 'updated' && ($r['active'] ?? null) === true);

    // Whop webhook while Whop's API is down: 500 so Whop retries, failure recorded for the alerts;
    // the retry (same webhook id) succeeds once Whop is back; a duplicate is acknowledged only.
    $hookUser = 'user_w' . bin2hex(random_bytes(4));
    $hook = function (string $id) use ($req, $hookUser): array {
        $body = json_encode(['id' => $id, 'type' => 'membership.went_valid', 'data' => ['id' => 'mem_w', 'user_id' => $hookUser, 'status' => 'active']]);
        $ts = (string) time();
        $sig = base64_encode(hash_hmac('sha256', "$id.$ts.$body", 'ws_test_webhook_secret_0123456789', true));
        return $req('POST', 'api/whop-webhook.php', ['Content-Type: application/json', "webhook-id: $id", "webhook-timestamp: $ts", "webhook-signature: v1,$sig"], $body);
    };
    $before = pp_ops_count($db, 'webhook_failed', 3600);
    $setWhop('down', []);
    $hid = 'msg_' . bin2hex(random_bytes(6));
    [$code] = $hook($hid);
    $check('http: webhook with Whop down → 500 (Whop retries)', $code === 500);
    $check('http: webhook failure recorded for the alerts', pp_ops_count($db, 'webhook_failed', 3600) === $before + 1);
    $setWhop('ok', [$hookUser => [['id' => 'mem_w', 'status' => 'active', 'current_period_end' => $iso(time() + 30 * 86400)]]]);
    [$code] = $hook($hid);
    $q = $db->prepare('SELECT status FROM whop_memberships WHERE whop_user_id = ?');
    $q->execute([$hookUser]);
    $check('http: the retried webhook stores the membership', $code === 200 && $q->fetchColumn() === 'active');
    [$code, $dup] = $hook($hid);
    $check('http: a duplicate delivery is acknowledged without reprocessing', $code === 200 && ($dup['duplicate'] ?? false) === true);
    [$code] = $req('POST', 'api/whop-webhook.php', ['Content-Type: application/json', 'webhook-id: x', 'webhook-timestamp: ' . time(), 'webhook-signature: v1,AAAA'], '{}');
    $check('http: a forged webhook is refused', $code === 401);
    $db->prepare('DELETE FROM whop_memberships WHERE whop_user_id = ?')->execute([$hookUser]);
    $db->prepare('DELETE FROM whop_webhook_events WHERE webhook_id = ?')->execute([$hid]);

    // D5: a started game is served flagged "started" (lines closed) and never ranked.
    $op = 'X-Sync-Token: ' . str_repeat('y', 64);
    $pidS = 'hs' . bin2hex(random_bytes(3));
    $pidF = 'hf' . bin2hex(random_bytes(3));
    foreach ([$pidS, $pidF] as $pid) {
        $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position, is_tracked) VALUES (?, 'NBA', 'T', ?, ?, 'SAS', 'G', 1)")
            ->execute([$pid, $pid, "T $pid"]);
    }
    $quote = $db->prepare("INSERT INTO prop_odds_current (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at) VALUES (?, 'pts', ?, ?, ?, 20.5, -110, -110, ?)");
    foreach (['pinnacle', 'fanduel'] as $book) {
        $quote->execute([$pidS, $book, 'evS' . $pidS, gmdate('Y-m-d H:i:s', time() - 3600), gmdate('Y-m-d H:i:s', time() - 3700)]);
        $quote->execute([$pidF, $book, 'evF' . $pidF, gmdate('Y-m-d H:i:s', time() + 7200), gmdate('Y-m-d H:i:s', time() - 60)]);
    }
    [$code, $pp] = $req('GET', 'api/get-props.php?sport=NBA', [$op]);
    $byId = [];
    foreach (($pp['props'] ?? $pp['data'] ?? []) as $pr) {
        $byId[$pr['playerId']] = $pr;
    }
    $check('http: get-props flags a started game "started" with its start time', in_array('started', $byId[$pidS]['warnings'] ?? [], true) && !empty($byId[$pidS]['startsAt']));
    $check('http: an upcoming game is not flagged started', isset($byId[$pidF]) && !in_array('started', $byId[$pidF]['warnings'], true));
    [$code, $ld] = $req('GET', 'api/get-leaders.php?sport=NBA&limit=100', [$op]);
    $ids = array_column($ld['leaders'] ?? [], 'playerId');
    $check('http: leaders never rank a started game', $code === 200 && !in_array($pidS, $ids, true));

    // C2: migration token never accepted in the URL; the header works.
    [$code, $m] = $req('GET', 'api/migrate.php?token=' . $migrate);
    $check('http: migrate.php refuses ?token= in the URL', $code === 403);
    [$code, $m] = $req('POST', 'api/migrate.php', ['X-Migrate-Token: ' . $migrate]);
    $check('http: migrate.php accepts the X-Migrate-Token header', $code === 200 && ($m['status'] ?? null) === 'ok');
    [$code] = $req('GET', 'api/sync-props.php?propline&token=' . str_repeat('y', 64));
    $check('http: sync-props.php over HTTP is off', $code === 403);
} finally {
    $db->prepare('DELETE FROM whop_memberships WHERE whop_user_id = ?')->execute([$uid]);
    foreach ([$pidS ?? null, $pidF ?? null] as $pid) {
        $pid && $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pid]);
    }
    foreach ($procs as $p) {
        proc_terminate($p);
    }
    @unlink($state);
    $db->exec("DELETE FROM ops_events WHERE kind IN ('webhook_failed', 'webhook_refused', 'reconcile_failed') AND created_at >= UTC_TIMESTAMP() - INTERVAL 1 HOUR");
}

echo "\nhttp integration tests: $ran ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
