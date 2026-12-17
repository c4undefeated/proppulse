<?php
/**
 * Operational bookkeeping shared by the cron jobs, the alerts and the Whop handlers:
 *   ops_state  key/value (UTC timestamps of the last daily run, the last alert per code …)
 *   ops_events append-only failures and job runs, read by the alerts (api/lib/monitor.php)
 * Never store secrets or customer details here: details are short technical messages.
 */
declare(strict_types=1);

function pp_ops_get(PDO $db, string $key): ?string
{
    $q = $db->prepare('SELECT v FROM ops_state WHERE k = ?');
    $q->execute([$key]);
    $v = $q->fetchColumn();
    return $v === false ? null : (string) $v;
}

function pp_ops_set(PDO $db, string $key, string $value): void
{
    $db->prepare('INSERT INTO ops_state (k, v, updated_at) VALUES (?, ?, UTC_TIMESTAMP())
        ON DUPLICATE KEY UPDATE v = VALUES(v), updated_at = VALUES(updated_at)')
        ->execute([substr($key, 0, 64), mb_substr($value, 0, 255)]);
}

/**
 * Claim a job slot: true (and the slot is taken) when the job last ran at least $everySeconds ago
 * or never. Atomic, so two overlapping cron runs cannot both run a daily job.
 */
function pp_ops_claim(PDO $db, string $key, int $everySeconds, ?int $now = null): bool
{
    $now ??= time();
    $stamp = gmdate('Y-m-d H:i:s', $now);
    $before = gmdate('Y-m-d H:i:s', $now - $everySeconds);
    $db->prepare('INSERT IGNORE INTO ops_state (k, v, updated_at) VALUES (?, ?, ?)')->execute([$key, '', '1970-01-01 00:00:00']);
    $u = $db->prepare('UPDATE ops_state SET v = ?, updated_at = ? WHERE k = ? AND updated_at <= ?');
    $u->execute([$stamp, $stamp, $key, $before]);
    return $u->rowCount() === 1;
}

/** Record an operational event. $detail must not contain secrets, emails or names. */
function pp_ops_event(PDO $db, string $kind, string $detail = ''): void
{
    try {
        $db->prepare('INSERT INTO ops_events (kind, detail, created_at) VALUES (?, ?, UTC_TIMESTAMP())')
            ->execute([substr($kind, 0, 32), mb_substr(pp_ops_scrub($detail), 0, 255)]);
    } catch (Throwable $e) {
        error_log('[PropPulse] ops event ' . $kind . ': ' . $e->getMessage());
    }
}

/** Remove anything that looks like an email address, bearer token or long secret from a message. */
function pp_ops_scrub(string $s): string
{
    $s = (string) preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '[email]', $s);
    $s = (string) preg_replace('/(Bearer\s+)\S+/i', '$1[redacted]', $s);
    $s = (string) preg_replace('/\b(?=[A-Za-z0-9_\-]*\d)[A-Za-z0-9_\-]{32,}\b/', '[redacted]', $s);
    foreach (['MIGRATE_TOKEN', 'SYNC_TOKEN', 'SESSION_SECRET', 'PROPLINE_API_KEY', 'WHOP_API_KEY', 'WHOP_CLIENT_SECRET', 'WHOP_WEBHOOK_SECRET', 'DB_PASS'] as $c) {
        if (defined($c) && strlen((string) constant($c)) >= 8) {
            $s = str_replace((string) constant($c), '[redacted]', $s);
        }
    }
    return $s;
}

/** How many events of a kind since N seconds ago. */
function pp_ops_count(PDO $db, string $kind, int $sinceSeconds): int
{
    $q = $db->prepare('SELECT COUNT(*) FROM ops_events WHERE kind = ? AND created_at >= UTC_TIMESTAMP() - INTERVAL ? SECOND');
    $q->execute([$kind, $sinceSeconds]);
    return (int) $q->fetchColumn();
}
