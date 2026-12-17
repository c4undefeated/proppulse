<?php
/**
 * Scheduled server-side jobs, run at the end of every full cron sync (php api/sync-props.php,
 * every 15 minutes on StackCP). They never depend on a customer opening the app. Each job is
 * isolated: one failing never stops the others or the sync; failures are logged as ops events
 * (no secrets, no customer details) and picked up by the alerts.
 *
 *   membership-reconcile  daily: re-check Whop memberships ending soon / just ended (C1)
 *   settle-parlays        every run: settle pending parlay legs from final box scores (U1)
 *   capture-predictions   every run: freeze pre-game predictions for upcoming props (P1)
 *   monitor               every run: heartbeat ping + alerts (O1)
 */
declare(strict_types=1);

require_once __DIR__ . '/ops.php';

/**
 * @param array<string, Closure(PDO, SyncLogger): string> $jobs name → job (returns a one-line summary)
 * @return array<string, array{ok: bool, summary: string}>
 */
function pp_run_jobs(PDO $db, SyncLogger $log, array $jobs): array
{
    $out = [];
    foreach ($jobs as $name => $job) {
        try {
            $summary = $job($db, $log);
            $out[$name] = ['ok' => true, 'summary' => $summary];
            $summary !== '' && $log->info("  $name: $summary");
        } catch (Throwable $e) {
            $msg = pp_ops_scrub($e->getMessage());
            $out[$name] = ['ok' => false, 'summary' => $msg];
            $log->warn("  $name failed: $msg");
            pp_ops_event($db, 'job_failed', "$name: " . mb_substr($msg, 0, 200));
        }
    }
    return $out;
}

/** The production job list. */
function pp_default_jobs(): array
{
    return [
        'membership-reconcile' => function (PDO $db): string {
            if (!pp_whop_api_ready()) {
                return '';
            }
            // Once a day (23 h so the run drifts with the cron rather than skipping a day).
            if (!pp_ops_claim($db, 'job:membership-reconcile', 23 * 3600)) {
                return '';
            }
            $r = pp_whop_reconcile_due($db);
            return "{$r['candidates']} due · {$r['updated']} updated · {$r['failed']} failed · {$r['skipped']} rate-limited";
        },
    ];
}
