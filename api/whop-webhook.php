<?php
/**
 * POST /api/whop-webhook.php — Whop membership / payment webhooks (https://docs.whop.com/developer/guides/webhooks).
 *
 * Verifies the Standard Webhooks signature: HMAC-SHA256 over "{webhook-id}.{webhook-timestamp}.{raw body}"
 * keyed with the UTF-8 bytes of the whole ws_… secret, base64, sent as "v1,<sig>" (several may be
 * listed, space-separated); timestamps more than 5 minutes off are refused. Each webhook-id is
 * processed once (whop_webhook_events), and only recorded after it succeeded, so Whop's retries
 * finish the job when a run fails.
 *
 * Events: membership.activated / membership.updated (Whop's current names; .updated also fires on
 * deactivation and cancel_at_period_end changes) and the older membership.went_valid / went_invalid /
 * deactivated / cancel_at_period_end_changed; payment.succeeded / payment.failed. Delivery order isn't
 * guaranteed, so with an API key the user's current memberships are re-read from Whop each time;
 * without one the payload's membership is stored as is.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/marketing-attribution.php';

/** @return true|string  true when valid, else the reason */
function pp_webhook_verify(string $secret, string $id, string $ts, string $sigHeader, string $body, int $now): true|string
{
    if ($secret === '') {
        return 'WHOP_WEBHOOK_SECRET is not set';
    }
    if ($id === '' || !ctype_digit($ts) || $sigHeader === '') {
        return 'missing signature headers';
    }
    if (abs($now - (int) $ts) > 300) {
        return 'timestamp outside the 5-minute window';
    }
    $want = base64_encode(hash_hmac('sha256', "$id.$ts.$body", $secret, true));
    foreach (preg_split('/\s+/', trim($sigHeader)) as $part) {
        [$ver, $sig] = array_pad(explode(',', $part, 2), 2, '');
        if ($ver === 'v1' && hash_equals($want, $sig)) {
            return true;
        }
    }
    return 'signature mismatch';
}

if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') !== __FILE__) {
    return; // included by tests for pp_webhook_verify
}

$respond = function (int $status, array $body): never {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($body, JSON_UNESCAPED_SLASHES);
    exit;
};

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    header('Allow: POST');
    $respond(405, ['ok' => false, 'error' => 'Method not allowed']);
}

$raw = (string) file_get_contents('php://input');
$id = (string) ($_SERVER['HTTP_WEBHOOK_ID'] ?? '');
$check = pp_webhook_verify((string) WHOP_WEBHOOK_SECRET, $id, (string) ($_SERVER['HTTP_WEBHOOK_TIMESTAMP'] ?? ''), (string) ($_SERVER['HTTP_WEBHOOK_SIGNATURE'] ?? ''), $raw, time());
if ($check !== true) {
    error_log('[PropPulse] whop-webhook refused: ' . $check);
    try {
        pp_ops_event(pp_db(), 'webhook_refused', (string) $check);
    } catch (Throwable) {
    }
    $respond(401, ['ok' => false, 'error' => 'Invalid signature']);
}

$event = json_decode($raw, true);
$type = is_array($event) ? (string) ($event['type'] ?? '') : '';
$data = is_array($event['data'] ?? null) ? $event['data'] : [];
if ($type === '') {
    $respond(400, ['ok' => false, 'error' => 'Invalid payload']);
}

try {
    $db = pp_db();
    $seen = $db->prepare('SELECT 1 FROM whop_webhook_events WHERE webhook_id = ?');
    $seen->execute([mb_substr($id, 0, 128)]);
    if ($seen->fetchColumn()) {
        $respond(200, ['ok' => true, 'duplicate' => true]);
    }

    $handled = false;
    if (str_starts_with($type, 'membership.')) {
        // data is the Membership object.
        $userId = (string) ($data['user_id'] ?? ($data['user']['id'] ?? ''));
        if ($userId !== '') {
            if ((string) WHOP_API_KEY !== '') {
                pp_whop_refresh_user($db, $userId);
            } else {
                pp_store_membership($db, $userId, $data);
            }
            $handled = true;
        }
    } elseif ($type === 'payment.succeeded' || $type === 'payment.failed') {
        // data is the Payment object: find its membership's user, then re-read their access.
        $membershipId = (string) ($data['membership_id'] ?? ($data['membership']['id'] ?? ''));
        $email = (string) ($data['customer_email'] ?? ($data['user']['email'] ?? ''));
        $userId = (string) ($data['user_id'] ?? ($data['user']['id'] ?? ''));
        if ($userId === '' && $membershipId !== '' && (string) WHOP_API_KEY !== '') {
            $userId = (string) (pp_whop_api('/memberships/' . rawurlencode($membershipId))['user_id'] ?? '');
        }
        if ($userId === '' && $membershipId !== '') {
            $q = $db->prepare('SELECT whop_user_id FROM whop_memberships WHERE membership_id = ?');
            $q->execute([$membershipId]);
            $userId = (string) ($q->fetchColumn() ?: '');
        }
        if ($userId !== '' && (string) WHOP_API_KEY !== '') {
            pp_whop_refresh_user($db, $userId, $email);
            $handled = true;
        } elseif ($userId !== '' && $email !== '') {
            $db->prepare("UPDATE whop_memberships SET email = ? WHERE whop_user_id = ? AND email = ''")->execute([mb_substr(strtolower($email), 0, 160), $userId]);
            $handled = true;
        }
    }

    if ($type === 'payment.succeeded' && $userId !== '') pp_marketing_paid_conversion($db, $id, $userId);

    $db->prepare('INSERT IGNORE INTO whop_webhook_events (webhook_id, event_type, processed_at) VALUES (?, ?, UTC_TIMESTAMP())')
        ->execute([mb_substr($id, 0, 128), mb_substr($type, 0, 64)]);
    $respond(200, ['ok' => true, 'type' => $type, 'handled' => $handled]);
} catch (Throwable $e) {
    error_log('[PropPulse] whop-webhook ' . $type . ': ' . $e->getMessage());
    // Counted for the alerts (api/lib/monitor.php); event type and error class only, no payload.
    try {
        pp_ops_event(pp_db(), 'webhook_failed', $type . ': ' . $e::class);
    } catch (Throwable) {
    }
    $respond(500, ['ok' => false, 'error' => 'Processing failed; Whop will retry']);
}
