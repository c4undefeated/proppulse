<?php
/**
 * GET /api/whop-login.php — start "Sign in with Whop" (OAuth 2.1 + PKCE, https://docs.whop.com/developer/guides/oauth).
 *
 * Keeps state + the PKCE verifier in a signed, HTTP-only pp_oauth cookie (10 minutes) and sends
 * the browser to Whop's consent screen. Whop returns to /api/whop-callback.php.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'GET') {
    http_response_code(405);
    exit;
}
if ((string) WHOP_CLIENT_ID === '' || !pp_auth_ready()) {
    pp_redirect(rtrim((string) SITE_URL, '/') . '/?auth=unavailable');
}

$state = pp_b64u_encode(random_bytes(16));
$nonce = pp_b64u_encode(random_bytes(16));
$verifier = pp_b64u_encode(random_bytes(48));   // 64 chars, within RFC 7636's 43..128
pp_issue_signed('pp_oauth', ['state' => $state, 'verifier' => $verifier], 600);

pp_redirect(rtrim((string) WHOP_BASE, '/') . '/oauth/authorize?' . http_build_query([
    'response_type' => 'code',
    'client_id' => WHOP_CLIENT_ID,
    'redirect_uri' => rtrim((string) SITE_URL, '/') . '/api/whop-callback.php',
    'scope' => 'openid profile email',
    'state' => $state,
    'nonce' => $nonce,
    'code_challenge' => pp_b64u_encode(hash('sha256', $verifier, true)),
    'code_challenge_method' => 'S256',
]));
