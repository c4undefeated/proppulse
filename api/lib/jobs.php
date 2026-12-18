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
        'settle-parlays' => function (PDO $db): string {
            require_once __DIR__ . '/parlays.php';
            require_once __DIR__ . '/live.php';
            $r = Parlays::settleAll($db, new LiveStats($db, new HttpClient()));
            pp_ops_set($db, 'settle:last', json_encode($r));
            if ($r['quotaBlocked']) {
                pp_ops_event($db, 'settle_quota', "PropLine quota reserve reached: {$r['waiting']} started leg(s) waiting");
            }
            return $r['legs'] === 0 ? 'nothing pending' : "{$r['legs']} started leg(s) · {$r['settled']} settled ({$r['fromLogs']} from game logs) · {$r['waiting']} waiting · {$r['missing']} awaiting box score" . ($r['quotaBlocked'] ? ' · PropLine quota reserve reached' : '');
        },
        'capture-predictions' => function (PDO $db): string {
            if (USE_MOCK_DATA) {
                return '';   // demo data is never a prediction
            }
            require_once __DIR__ . '/predictions.php';
            $r = (new Predictions($db))->capture(new MysqlRepository($db));
            return "{$r['inserted']} new · {$r['kept']} unchanged (kept as first captured) · {$r['skipped']} not predictable (started, no price, beyond " . Predictions::HORIZON_HOURS . ' h)';
        },
        'grade-predictions' => function (PDO $db): string {
            require_once __DIR__ . '/prediction-grader.php';
            $startedAt = gmdate('Y-m-d H:i:s');
            try {
                $r = PredictionGrader::run($db);
                pp_ops_set($db, 'grade:last', json_encode([
                    'status' => 'success', 'startedAt' => $startedAt, 'finishedAt' => gmdate('Y-m-d H:i:s'),
                    'checked' => $r['checked'], 'graded' => $r['graded'], 'pushes' => $r['pushes'],
                    'uncertain' => $r['uncertain'], 'waiting' => $r['waiting'],
                ], JSON_UNESCAPED_SLASHES));
                return "{$r['checked']} checked · {$r['graded']} graded · {$r['pushes']} pushes · {$r['uncertain']} uncertain · {$r['waiting']} waiting";
            } catch (Throwable $e) {
                // Preserve evidence of a failed invocation instead of leaving a misleading stale/null success record.
                pp_ops_set($db, 'grade:last', json_encode([
                    'status' => 'failed', 'startedAt' => $startedAt, 'finishedAt' => gmdate('Y-m-d H:i:s'),
                    'error' => mb_substr(pp_ops_scrub($e->getMessage()), 0, 240),
                ], JSON_UNESCAPED_SLASHES));
                throw $e;
            }
        },
        'monitor' => function (PDO $db): string {
            require_once __DIR__ . '/monitor.php';
            pp_ops_set($db, 'cron:last', gmdate('Y-m-d\TH:i:s\Z'));
            $audit = (new DataQuality($db))->audit();
            $events = [];
            foreach (['webhook_failed', 'reconcile_failed', 'settle_quota', 'job_failed'] as $kind) {
                $events[$kind] = pp_ops_count($db, $kind, 3600);
            }
            $r = pp_alerts_dispatch($db, pp_alerts_evaluate($audit, $events), pp_alert_webhook_sender());
            // Old operational events are not needed after a month.
            $db->exec('DELETE FROM ops_events WHERE created_at < UTC_TIMESTAMP() - INTERVAL 30 DAY LIMIT 5000');
            $hb = pp_heartbeat_ping();
            return "{$r['firing']} alert(s) active · {$r['sent']} sent · {$r['resolved']} resolved"
                . ($hb === 0 ? ' · no HEARTBEAT_URL' : " · heartbeat HTTP $hb");
        },
    ];
}
