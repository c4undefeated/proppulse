<?php
/**
 * Monitoring (O1), run by the cron job "monitor" at the end of every full sync.
 *
 *   Heartbeat  HEARTBEAT_URL (optional; e.g. a healthchecks.io / Better Stack / Cronitor check)
 *              is pinged on every cron run. If the pings stop, that external service alerts:
 *              this is what catches a cron that no longer runs at all (it cannot alert itself).
 *   Alerts     ALERT_WEBHOOK_URL (optional; a Slack / Discord / generic incoming webhook) gets one
 *              JSON message when a condition starts, a reminder every PP_ALERT_REPEAT_HOURS while
 *              it lasts, and a "resolved" message when it clears.
 *
 * Messages carry an alert code, the league, a count and the next step: never a secret, token,
 * URL with credentials, email address, customer name or payload (every line goes through
 * pp_ops_scrub()). Without ALERT_WEBHOOK_URL the alerts are only written to the PHP error log.
 */
declare(strict_types=1);

require_once __DIR__ . '/ops.php';

const PP_ALERT_REPEAT_HOURS = 6;

/** What each alert means and what to do; keyed by alert code. */
const PP_ALERT_HELP = [
    'sync_overdue' => 'No successful odds sync recently. Check the StackCP cron job (php api/sync-props.php) and its output.',
    'sync_error' => 'The last sync of a provider failed. Owner panel → Data quality shows the message.',
    'sync_stuck' => 'A sync started but never finished (timeout or crash). Check the cron output / PHP error log.',
    'sync_failures_24h' => 'A provider failed 3+ times in 24 h. Owner panel → Data quality shows the failure categories.',
    'quota_exhausted' => 'PropLine daily quota is used up: odds and live box scores pause until it resets (00:00 UTC).',
    'settle_quota' => 'Parlay settlement is waiting: PropLine quota reserve reached, box scores are not being read.',
    'webhook_failed' => 'Whop webhooks failed to process (Whop retries them). Check the PHP error log; memberships are re-checked with Whop on sign-in and daily.',
    'reconcile_failed' => 'Whop API calls to re-check memberships are failing. Check WHOP_API_KEY and Whop status.',
    'job_failed' => 'A scheduled job (membership reconciliation, settlement, predictions) failed. Check the cron output.',
    'box_scores_missing' => 'Finished games have no box scores after 12 h. Affected props are marked History incomplete.',
];

/**
 * Turn the audit and recent ops events into active alerts. Pure, for tests.
 * @param array{issues: array<int, array{code: string, severity: string, sport: ?string, count: int, title: string}>} $audit
 * @param array<string, int> $events kind → count in the last hour
 * @return array<string, string> alert key (code[:sport]) → one-line message
 */
function pp_alerts_evaluate(array $audit, array $events): array
{
    $out = [];
    $fromAudit = ['sync_overdue', 'sync_error', 'sync_stuck', 'sync_failures_24h', 'quota_exhausted', 'box_scores_missing'];
    foreach ($audit['issues'] ?? [] as $i) {
        if (!in_array($i['code'], $fromAudit, true)) {
            continue;
        }
        $key = $i['code'] . ($i['sport'] ? ':' . $i['sport'] : '');
        $out[$key] = pp_ops_scrub(trim(($i['sport'] ? $i['sport'] . ' · ' : '') . $i['title'] . ' (' . $i['count'] . ')'));
    }
    $thresholds = ['webhook_failed' => 1, 'reconcile_failed' => 3, 'settle_quota' => 1, 'job_failed' => 1];
    foreach ($thresholds as $kind => $min) {
        $n = (int) ($events[$kind] ?? 0);
        if ($n >= $min) {
            $out[$kind] = match ($kind) {
                'webhook_failed' => "Whop webhook processing failed $n time(s) in the last hour",
                'reconcile_failed' => "Whop membership re-check failed $n time(s) in the last hour",
                'settle_quota' => 'Parlay settlement paused by the PropLine quota reserve',
                'job_failed' => "$n scheduled job failure(s) in the last hour",
            };
        }
    }
    return $out;
}

/**
 * Send new / repeating / resolved alerts. State lives in ops_state ("alert:<key>").
 * @param Closure(string): bool $send posts one message; returns whether it was delivered
 * @return array{sent: int, firing: int, resolved: int}
 */
function pp_alerts_dispatch(PDO $db, array $alerts, Closure $send, ?int $now = null): array
{
    $now ??= time();
    $site = parse_url((string) (defined('SITE_URL') ? SITE_URL : ''), PHP_URL_HOST) ?: 'PropPulse';
    $out = ['sent' => 0, 'firing' => count($alerts), 'resolved' => 0];
    $q = $db->query("SELECT k, v, updated_at FROM ops_state WHERE k LIKE 'alert:%'");
    $state = [];
    foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
        $state[substr($r['k'], 6)] = $r;
    }
    foreach ($alerts as $key => $msg) {
        $prev = $state[$key] ?? null;
        $firing = $prev !== null && $prev['v'] !== '';
        $due = !$firing || strtotime($prev['updated_at'] . ' UTC') <= $now - PP_ALERT_REPEAT_HOURS * 3600;
        if (!$due) {
            continue;
        }
        $code = explode(':', $key)[0];
        $text = "⚠️ $site: $msg\nWhat to do: " . (PP_ALERT_HELP[$code] ?? 'See the owner panel → Data quality.') . "\nAlert: $key";
        if ($send(pp_ops_scrub($text))) {
            $out['sent']++;
            $db->prepare('INSERT INTO ops_state (k, v, updated_at) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE v = VALUES(v), updated_at = VALUES(updated_at)')
                ->execute(['alert:' . substr($key, 0, 58), 'firing', gmdate('Y-m-d H:i:s', $now)]);
        }
    }
    foreach ($state as $key => $r) {
        if ($r['v'] === '' || isset($alerts[$key])) {
            continue;
        }
        if ($send(pp_ops_scrub("✅ $site: resolved: $key"))) {
            $out['resolved']++;
            $db->prepare("UPDATE ops_state SET v = '', updated_at = ? WHERE k = ?")->execute([gmdate('Y-m-d H:i:s', $now), 'alert:' . $key]);
        }
    }
    return $out;
}

/** POST one alert to ALERT_WEBHOOK_URL (Slack reads "text", Discord "content"). */
function pp_alert_webhook_sender(): Closure
{
    return function (string $text): bool {
        $url = (string) ALERT_WEBHOOK_URL;
        if ($url === '') {
            error_log('[PropPulse] alert: ' . $text);
            return true;   // logged; state still advances so the log is not flooded every 15 min
        }
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => json_encode(['text' => $text, 'content' => $text], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            CURLOPT_HTTPHEADER => ['Content-Type: application/json'],
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 10,
            CURLOPT_CONNECTTIMEOUT => 5,
            CURLOPT_FOLLOWLOCATION => false,
        ]);
        curl_exec($ch);
        $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        if ($status < 200 || $status >= 300) {
            error_log("[PropPulse] alert webhook → HTTP $status");   // never the URL (it is a secret)
            return false;
        }
        return true;
    };
}

/** GET HEARTBEAT_URL (no body, short timeout). Returns the HTTP status, 0 when not configured. */
function pp_heartbeat_ping(): int
{
    $url = (string) HEARTBEAT_URL;
    if ($url === '') {
        return 0;
    }
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10, CURLOPT_CONNECTTIMEOUT => 5, CURLOPT_FOLLOWLOCATION => true, CURLOPT_MAXREDIRS => 2]);
    curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);
    return $status;
}
