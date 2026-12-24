<?php
/**
 * GET /api/whop-callback.php?code=…&state=… — Whop sends the browser back here after consent.
 *
 * 1. Checks state against the pp_oauth cookie (CSRF), then exchanges the code + PKCE verifier at
 *    POST /oauth/token.
 * 2. Reads the user (sub, email, name) from /oauth/userinfo.
 * 3. Reads the user's memberships with the company API key (GET /api/v1/memberships?user_id=…)
 *    and stores the one that decides access in whop_memberships.
 * 4. Sets the pp_session cookie and returns to /#/dashboard (or the home page when there is no
 *    active membership, where the trial offer is shown).
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/marketing-attribution.php';

$site = rtrim((string) SITE_URL, '/');
$fail = function (string $why, ?Throwable $e = null) use ($site): never {
    if ($e !== null) {
        error_log('[PropPulse] whop-callback: ' . $e->getMessage());
    }
    pp_clear_cookie('pp_oauth');
    pp_redirect($site . '/?auth=' . $why);
};

$oauth = pp_read_signed('pp_oauth');
if (isset($_GET['error'])) {
    $fail('denied');
}
$code = (string) ($_GET['code'] ?? '');
$state = (string) ($_GET['state'] ?? '');
if ($oauth === null || $code === '' || $state === '' || !is_string($oauth['state'] ?? null) || !hash_equals($oauth['state'], $state)) {
    $fail('expired');
}

try {
    $body = [
        'grant_type' => 'authorization_code',
        'code' => $code,
        'redirect_uri' => $site . '/api/whop-callback.php',
        'client_id' => WHOP_CLIENT_ID,
        'code_verifier' => (string) $oauth['verifier'],
    ];
    if ((string) WHOP_CLIENT_SECRET !== '') {
        $body['client_secret'] = WHOP_CLIENT_SECRET;
    }
    [$status, $tokens] = pp_whop_http('POST', rtrim((string) WHOP_BASE, '/') . '/oauth/token', [], $body);
    if ($status !== 200 || !is_string($tokens['access_token'] ?? null)) {
        throw new RuntimeException("token exchange → HTTP $status " . (string) ($tokens['error'] ?? ''));
    }
    [$status, $user] = pp_whop_http('GET', rtrim((string) WHOP_BASE, '/') . '/oauth/userinfo', ['Authorization: Bearer ' . $tokens['access_token']]);
    $uid = (string) ($user['sub'] ?? '');
    if ($status !== 200 || !preg_match('/^user_[A-Za-z0-9]+$/', $uid)) {
        throw new RuntimeException("userinfo → HTTP $status");
    }
    $email = is_string($user['email'] ?? null) ? $user['email'] : '';
    $name = is_string($user['name'] ?? null) ? $user['name'] : (is_string($user['preferred_username'] ?? null) ? $user['preferred_username'] : '');
} catch (Throwable $e) {
    $fail('error', $e);
}

$db = pp_db();
try {
    $m = pp_whop_refresh_user($db, $uid, $email, $name);
} catch (Throwable $e) {
    // Whop's API is unreachable: keep what the webhooks last stored and sign the user in anyway.
    error_log('[PropPulse] whop-callback memberships: ' . $e->getMessage());
    $db->prepare("INSERT INTO whop_memberships (whop_user_id, email, name) VALUES (?, ?, ?)
        ON DUPLICATE KEY UPDATE email = IF(VALUES(email) = '', email, VALUES(email)), name = IF(VALUES(name) = '', name, VALUES(name))")
        ->execute([$uid, mb_substr(strtolower($email), 0, 160), mb_substr($name, 0, 120)]);
}

pp_marketing_attribute_user($db, $uid);
pp_clear_cookie('pp_oauth');
pp_issue_signed('pp_session', ['uid' => $uid, 'email' => strtolower($email)], (int) SESSION_DAYS * 86400);
pp_redirect($site . '/#/dashboard');
