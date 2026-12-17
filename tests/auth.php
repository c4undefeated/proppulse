<?php
/**
 * Accounts unit tests: webhook signatures (Whop's documented example), signed cookies, which
 * membership decides access.  php tests/auth.php
 */
declare(strict_types=1);

putenv('PP_USE_MOCK_DATA=true');
putenv('PP_SESSION_SECRET=' . str_repeat('k', 40));
require __DIR__ . '/../api/whop-webhook.php';   // defines pp_webhook_verify, returns early under the CLI

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

// Whop's own test vector (https://docs.whop.com/developer/guides/webhooks, "Verify without an SDK").
$secret = 'ws_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
$id = 'msg_bQPHmO2eBnHYtWWuxAN9K3Xd';
$body = '{"id":"msg_bQPHmO2eBnHYtWWuxAN9K3Xd","type":"payment.succeeded","api_version":"v1"}';
$sig = 'v1,046B11XXOpx7zrQSTM+XYW8FwYZ+NqHCuvMDAF5Wr/A=';
$check('webhook: Whop documented signature verifies', pp_webhook_verify($secret, $id, '1786381404', $sig, $body, 1786381404) === true);
$check('webhook: one of several signatures', pp_webhook_verify($secret, $id, '1786381404', "v1,AAAA $sig", $body, 1786381404 + 60) === true);
$check('webhook: tampered body refused', pp_webhook_verify($secret, $id, '1786381404', $sig, str_replace('succeeded', 'failed', $body), 1786381404) === 'signature mismatch');
$check('webhook: old timestamp refused (replay)', pp_webhook_verify($secret, $id, '1786381404', $sig, $body, 1786381404 + 301) !== true);
$check('webhook: no secret configured refused', pp_webhook_verify('', $id, '1786381404', $sig, $body, 1786381404) !== true);

// Signed cookies
$_COOKIE['pp_session'] = pp_sign('pp_session', ['uid' => 'user_abc', 'exp' => time() + 60]);
$check('cookie: valid signature reads back', (pp_read_signed('pp_session')['uid'] ?? null) === 'user_abc');
$_COOKIE['pp_admin'] = $_COOKIE['pp_session'];
$check('cookie: one cookie cannot pose as another', pp_read_signed('pp_admin') === null);
[$b, $s] = explode('.', pp_sign('pp_session', ['uid' => 'user_abc', 'exp' => time() + 60]));
$_COOKIE['pp_session'] = pp_b64u_encode((string) json_encode(['uid' => 'user_owner', 'exp' => time() + 60])) . '.' . $s;
$check('cookie: edited payload refused', pp_read_signed('pp_session') === null);
$_COOKIE['pp_session'] = pp_sign('pp_session', ['uid' => 'user_abc', 'exp' => time() - 1]);
$check('cookie: expired refused', pp_read_signed('pp_session') === null);

// Access
$future = gmdate('Y-m-d H:i:s', time() + 86400);
$past = gmdate('Y-m-d H:i:s', time() - 2 * 86400);
$check('access: active in period', pp_member_active(['status' => 'active', 'current_period_end' => $future]));
$check('access: trialing', pp_member_active(['status' => 'trialing', 'current_period_end' => $future]));
$check('access: active but period long over', !pp_member_active(['status' => 'active', 'current_period_end' => $past]));
$check('access: renewal webhook a little late (grace)', pp_member_active(['status' => 'active', 'current_period_end' => gmdate('Y-m-d H:i:s', time() - 3600)]));
foreach (['past_due', 'canceled', 'expired', 'inactive', 'completed'] as $st) {
    $check("access: $st has none", !pp_member_active(['status' => $st, 'current_period_end' => $future]));
}
$iso = fn (int $t) => gmdate('Y-m-d\TH:i:s\Z', $t);
$pick = pp_pick_membership([
    ['id' => 'mem_old', 'status' => 'canceled', 'current_period_end' => $iso(time() - 40 * 86400), 'updated_at' => $iso(time() - 30 * 86400)],
    ['id' => 'mem_new', 'status' => 'active', 'current_period_end' => $iso(time() + 20 * 86400), 'updated_at' => $iso(time() - 86400)],
    ['id' => 'mem_ref', 'status' => 'expired', 'current_period_end' => null, 'updated_at' => $iso(time())],
]);
$check('membership: the one granting access wins over a newer expired one', ($pick['id'] ?? null) === 'mem_new');
$check('membership: none granting access → the newest one', (pp_pick_membership([
    ['id' => 'a', 'status' => 'canceled', 'created_at' => '2026-11-01T00:00:00Z', 'updated_at' => '2026-11-01T00:00:00Z'],
    ['id' => 'b', 'status' => 'expired', 'created_at' => '2025-03-01T00:00:00Z', 'updated_at' => '2026-12-01T00:00:00Z'],
])['id'] ?? null) === 'a');
$check('membership: empty list', pp_pick_membership([]) === null);

// C2: the migration token travels in a header or POST body only, never the URL
require_once __DIR__ . '/../api/lib/migrator.php';
$mt = str_repeat('m', 64);
$check('migrate: header token accepted', pp_migrate_auth_error($mt, ['HTTP_X_MIGRATE_TOKEN' => $mt], [], []) === null);
$check('migrate: POST body token accepted', pp_migrate_auth_error($mt, [], [], ['token' => $mt]) === null);
$check('migrate: correct token in the URL refused', pp_migrate_auth_error($mt, [], ['token' => $mt], []) !== null);
$check('migrate: URL token refused even with a valid header', pp_migrate_auth_error($mt, ['HTTP_X_MIGRATE_TOKEN' => $mt], ['token' => $mt], []) !== null);
$check('migrate: wrong token refused', pp_migrate_auth_error($mt, ['HTTP_X_MIGRATE_TOKEN' => str_repeat('n', 64)], [], []) === 'Unauthorized');
$check('migrate: missing token refused', pp_migrate_auth_error($mt, [], [], []) === 'Unauthorized');
$check('migrate: unconfigured MIGRATE_TOKEN refused', pp_migrate_auth_error('', ['HTTP_X_MIGRATE_TOKEN' => ''], [], []) !== null);
$check('migrate: array token refused', pp_migrate_auth_error($mt, [], [], ['token' => [$mt]]) !== null);
$check('migrate: refusal never echoes the token', !str_contains((string) pp_migrate_auth_error($mt, [], ['token' => $mt], []), $mt));

// C2: no session key is derived from MIGRATE_TOKEN; without SESSION_SECRET sign-in is off
$php = escapeshellarg(PHP_BINARY);
$probe = escapeshellarg('require "' . addslashes(__DIR__ . '/../api/lib/bootstrap.php') . '"; require_once "' . addslashes(__DIR__ . '/../api/lib/auth.php') . '"; echo json_encode(["key" => PP_SESSION_KEY, "ready" => pp_auth_ready()]);');
$run = fn (string $env) => json_decode((string) shell_exec("env -i PATH=" . escapeshellarg((string) getenv('PATH')) . " PP_USE_MOCK_DATA=true $env $php -r $probe"), true);
$noSecret = $run('PP_MIGRATE_TOKEN=' . $mt);
$check('session key: not derived from MIGRATE_TOKEN', is_array($noSecret) && $noSecret['key'] === '' && $noSecret['key'] !== hash('sha256', $mt . ':session'));
$check('session key: sign-in off without SESSION_SECRET', is_array($noSecret) && $noSecret['ready'] === false);
$withSecret = $run('PP_MIGRATE_TOKEN=' . $mt . ' PP_SESSION_SECRET=' . str_repeat('s', 64));
$check('session key: SESSION_SECRET used as is', is_array($withSecret) && $withSecret['key'] === str_repeat('s', 64) && $withSecret['ready'] === true);

echo $fails ? "\n$fails failing\n" : "\nall passed\n";
exit($fails ? 1 : 0);
