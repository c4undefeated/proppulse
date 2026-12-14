<?php
/**
 * Post-deploy auto-migration: the database is upgraded by the site itself, so the deploy never has
 * to call /api/migrate.php through StackCDN (whose bot check can block GitHub's runners).
 *
 * 1. The deploy uploads api/data/migrate-pending.json ({"id": "<run id>"}) over FTPS.
 * 2. The next PHP request (any visitor opening the site, the sync cron, …) sees the file and runs
 *    the same idempotent migration as api/migrate.php, once, under a file lock.
 * 3. The result goes to api/data/migrate-result.json; on success the pending file is removed.
 *    The deploy reads the result back over FTPS. Both files are .json under api/, which
 *    api/.htaccess denies to the web, so they are never publicly readable.
 *
 * A visitor cannot choose to trigger it: it only runs while a deploy has left the pending file, it
 * only applies the deployed database/schema.sql (never drops anything), and a failed attempt is
 * retried at most once a minute. Without the pending file the cost is a single is_file() call.
 */
declare(strict_types=1);

require_once __DIR__ . '/migrator.php';

const PP_MIGRATE_PENDING = __DIR__ . '/../data/migrate-pending.json';
const PP_MIGRATE_RESULT = __DIR__ . '/../data/migrate-result.json';

function pp_auto_migrate(): void
{
    if (!is_file(PP_MIGRATE_PENDING)) {
        return;
    }
    $lock = null;
    try {
        $dir = dirname(PP_MIGRATE_PENDING);
        if (!is_writable($dir)) {
            error_log('[PropPulse] auto-migrate: ' . $dir . ' is not writable; run api/migrate.php instead');
            return;
        }
        $lock = @fopen($dir . '/migrate-lock.json', 'c');
        if ($lock === false || !flock($lock, LOCK_EX | LOCK_NB)) {
            return; // another request is migrating right now
        }
        clearstatcache();
        if (!is_file(PP_MIGRATE_PENDING)) {
            return; // finished by the request that held the lock
        }
        $pending = json_decode((string) @file_get_contents(PP_MIGRATE_PENDING), true);
        $id = is_array($pending) ? (string) ($pending['id'] ?? '') : '';
        $prev = is_file(PP_MIGRATE_RESULT) ? json_decode((string) @file_get_contents(PP_MIGRATE_RESULT), true) : null;
        if (is_array($prev) && ($prev['id'] ?? null) === $id) {
            if (($prev['status'] ?? '') === 'ok') {
                @unlink(PP_MIGRATE_PENDING);
                return;
            }
            if (time() - (int) ($prev['attemptedAt'] ?? 0) < 60) {
                return; // failed less than a minute ago
            }
        }

        [$status, $body] = pp_migrate_run();
        $body += [
            'id' => $id,
            'attemptedAt' => time(),
            'at' => gmdate('c'),
            'trigger' => PHP_SAPI === 'cli' ? 'cli' : 'web request',
            // Lets the deploy print the exact StackCP cron command (FTP-only; never served over HTTP).
            'apiDir' => (string) realpath(__DIR__ . '/..'),
        ];
        @file_put_contents(
            PP_MIGRATE_RESULT,
            json_encode($body, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRETTY_PRINT),
            LOCK_EX
        );
        if ($status === 200) {
            @unlink(PP_MIGRATE_PENDING);
        }
    } catch (Throwable $e) {
        error_log('[PropPulse] auto-migrate: ' . $e->getMessage());
    } finally {
        if (is_resource($lock)) {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }
}
