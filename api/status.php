<?php
/**
 * GET /api/status.php — data-source status for the UI's "Data status" panel.
 *
 * Reports which mode the API serves (demo or live MySQL), when odds were last captured, the
 * stale threshold, and each provider's integration state and last successful sync. It never
 * returns credentials, hostnames or error details that could leak configuration.
 *
 * 200 → { ok, mode: "mock"|"mysql", latestSnapshotAt: ISO|null, oddsStaleMinutes,
 *         providers: [{ key, label, role, state, lastSuccessAt, lastRunAt, lastStatus, note }],
 *         dataQuality: null (demo) | { checkedAt, level: ok|warn|error|unknown,
 *                       issues: [{ code, severity, sport, count, title }] },
 *         cron: null (demo) | { lastRunAt: ISO|null, overdue: bool } }  (overdue: no cron run in 45 min)
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $iso = static fn (?string $utc): ?string => $utc ? (new DateTimeImmutable($utc, new DateTimeZone('UTC')))->format(DATE_ATOM) : null;

    // Last run / last success per provider (live mode only; demo mode has no sync history).
    $runs = [];
    $latest = null;
    if (!USE_MOCK_DATA) {
        try {
            $db = pp_db();
            $stmt = $db->query(
                "SELECT provider,
                        MAX(CASE WHEN status IN ('ok', 'partial') THEN finished_at END) AS last_ok,
                        MAX(started_at) AS last_run
                 FROM sync_runs GROUP BY provider"
            );
            foreach ($stmt->fetchAll() as $r) {
                $runs[$r['provider']] = ['ok' => $r['last_ok'], 'run' => $r['last_run'], 'status' => null];
            }
            $last = $db->query(
                'SELECT s.provider, s.status FROM sync_runs s
                 JOIN (SELECT provider, MAX(id) AS id FROM sync_runs GROUP BY provider) m ON m.id = s.id'
            );
            foreach ($last->fetchAll() as $r) {
                $runs[$r['provider']]['status'] = $r['status'];
            }
            // prop_odds_current is small and indexed on captured_at; the snapshot history is not.
            $latest = $db->query('SELECT MAX(captured_at) FROM prop_odds_current')->fetchColumn()
                ?: $db->query('SELECT MAX(captured_at) FROM prop_odds_snapshots')->fetchColumn() ?: null;
        } catch (Throwable $e) {
            error_log('[PropPulse] status: ' . $e->getMessage());
            throw new ApiError('Database unavailable', 503);
        }
    }

    $provider = static function (string $key, string $label, string $role, string $state, ?string $note = null) use ($runs, $iso): array {
        $r = $runs[$key] ?? null;
        return [
            'key' => $key,
            'label' => $label,
            'role' => $role,
            'state' => $state,
            'lastSuccessAt' => $iso($r['ok'] ?? null),
            'lastRunAt' => $iso($r['run'] ?? null),
            'lastStatus' => $r['status'] ?? null,
            'note' => $note,
        ];
    };

    $providers = [];
    if (USE_MOCK_DATA) {
        $providers[] = $provider('demo', 'PropPulse demo dataset', 'Simulated players, game logs, odds and movement', 'demo', 'Served while USE_MOCK_DATA is on. Not real sportsbook data.');
    }
    $propLineReady = PROPLINE_API_KEY !== '' && PROPLINE_BASE !== '';
    $providers[] = $provider(
        'propline',
        'PropLine',
        'Player-prop odds & line movement (NFL, NBA, MLB, NHL, EPL goalscorer, UFC)',
        $propLineReady ? 'integrated' : 'not-configured',
        $propLineReady ? null : 'Add a PropLine API key on the server to start syncing. Nothing is fetched from PropLine yet.'
    );
    $providers[] = $provider(
        'propline-logs',
        'PropLine game logs',
        'Real box scores for tracked players (NFL, NBA, MLB, NHL, EPL, UFC)',
        $propLineReady ? 'integrated' : 'not-configured'
    );
    $providers[] = $provider(
        'propline-injuries',
        'PropLine injury report',
        'Player status: Out / Doubtful / Questionable (NFL, NBA, MLB, NHL, EPL)',
        $propLineReady ? 'integrated' : 'not-configured'
    );
    $providers[] = $provider('oddsapi', 'The Odds API', 'Odds & line movement (NFL, NBA, MLB, NHL, EPL)', ODDS_API_KEY !== '' ? 'integrated' : 'not-configured');
    $providers[] = $provider(
        'sportsdataio',
        'SportsDataIO',
        'Box scores / game logs (NFL, NBA)',
        (SPORTSDATAIO_NFL_KEY !== '' || SPORTSDATAIO_NBA_KEY !== '') ? 'integrated' : 'not-configured'
    );

    // Data reliability (live mode): which leagues' numbers are not trustworthy right now.
    $quality = null;
    if (!USE_MOCK_DATA) {
        try {
            $quality = DataQuality::publicSummary((new DataQuality(pp_db()))->audit());
        } catch (Throwable $e) {
            error_log('[PropPulse] data quality: ' . $e->getMessage());
            $quality = ['checkedAt' => gmdate('Y-m-d\TH:i:s\Z'), 'level' => 'unknown', 'issues' => []];
        }
    }

    // When the cron's scheduled jobs last ran (api/lib/jobs.php). An external uptime monitor can
    // alert on cron.overdue = true (a keyword check), as a second net behind HEARTBEAT_URL.
    $cron = null;
    if (!USE_MOCK_DATA) {
        try {
            $last = pp_db()->query("SELECT v FROM ops_state WHERE k = 'cron:last'")->fetchColumn() ?: null;
            $cron = ['lastRunAt' => $last, 'overdue' => $last === null || strtotime((string) $last) < time() - 45 * 60];
        } catch (Throwable) {
            $cron = null;
        }
    }
    return [
        'ok' => true,
        'mode' => USE_MOCK_DATA ? 'mock' : 'mysql',
        'cron' => $cron,
        'dataQuality' => $quality,
        'latestSnapshotAt' => USE_MOCK_DATA ? null : $iso($latest),
        'oddsStaleMinutes' => (int) ODDS_STALE_MINUTES,
        'providers' => $providers,
    ];
});
