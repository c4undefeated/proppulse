<?php
/**
 * A stand-in for Whop's API in tests/http-integration.php (php -S router script). Serves
 * GET /api/v1/memberships?user_id=… from the JSON file named by FAKE_WHOP_STATE:
 *   { "mode": "ok" | "down", "memberships": { "<user id>": [ Membership, … ] }, "calls": N }
 * and counts every call so the test can prove the rate limit holds.
 */
declare(strict_types=1);

$file = (string) getenv('FAKE_WHOP_STATE');
$state = json_decode((string) @file_get_contents($file), true) ?: ['mode' => 'ok', 'memberships' => [], 'calls' => 0];
$state['calls'] = (int) ($state['calls'] ?? 0) + 1;
file_put_contents($file, json_encode($state));
header('Content-Type: application/json');
if (($_SERVER['HTTP_AUTHORIZATION'] ?? '') !== 'Bearer fake-whop-key') {
    http_response_code(401);
    echo '{"error":"unauthorized"}';
    return;
}
if (($state['mode'] ?? 'ok') === 'down') {
    http_response_code(503);
    echo '{"error":"unavailable"}';
    return;
}
if (parse_url((string) $_SERVER['REQUEST_URI'], PHP_URL_PATH) === '/api/v1/memberships') {
    echo json_encode(['data' => $state['memberships'][(string) ($_GET['user_id'] ?? '')] ?? []]);
    return;
}
http_response_code(404);
echo '{"error":"not found"}';
