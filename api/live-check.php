<?php
/**
 * GET /api/live-check.php   (header X-Sync-Token: <SYNC_TOKEN>)
 *
 * Operator-only go-live readiness report, read from MySQL whatever USE_MOCK_DATA is set to:
 * schema present, tracked players per league and which of them have a current price, demo rows
 * that would mix with live data, game logs and defense ranks by source, recent PropLine runs and
 * today's PropLine request count, plus the absolute sync script path and PHP version for the
 * StackCP cron. Read-only; returns no secrets. 403 without a valid token.
 *
 * CLI (over SSH): `php api/live-check.php` prints the same JSON with no token needed (shell access
 * to the account already implies access to the config); the web endpoint always needs the token.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

$token = (string) ($_SERVER['HTTP_X_SYNC_TOKEN'] ?? '');
if (!pp_is_cli() && (SYNC_TOKEN === '' || strlen((string) SYNC_TOKEN) < 16 || $token === '' || !hash_equals((string) SYNC_TOKEN, $token))) {
    pp_json(['ok' => false, 'error' => 'Forbidden'], 403, false);
}

try {
    $db = pp_db();
} catch (Throwable $e) {
    pp_json(['ok' => false, 'error' => 'Database unavailable: ' . $e->getMessage()], 503, false);
}

$one = fn (string $sql, array $p = []) => (function () use ($db, $sql, $p) {
    $s = $db->prepare($sql);
    $s->execute($p);
    return $s->fetchColumn();
})();
$all = function (string $sql, array $p = []) use ($db): array {
    $s = $db->prepare($sql);
    $s->execute($p);
    return $s->fetchAll();
};

$expected = ['players', 'player_splits', 'player_game_logs', 'team_defense_rankings', 'prop_odds_snapshots', 'prop_odds_current', 'line_movements', 'correlated_pairs', 'sync_runs'];
$tables = $db->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
$missingTables = array_values(array_diff($expected, $tables));
if ($missingTables) {
    pp_json(['ok' => false, 'error' => 'Missing tables: ' . implode(', ', $missingTables) . ' (run migrate.php)'], 200, false);
}

$staleHours = (int) PROPS_STALE_HOURS;
$leagues = [];
foreach (PP_SPORTS as $sport) {
    $tracked = $all('SELECT id, full_name, auto_tracked FROM players WHERE sport = ? AND is_tracked = 1 ORDER BY sort_order, last_name', [$sport]);
    $curated = array_values(array_filter($tracked, fn ($r) => (int) $r['auto_tracked'] === 0));
    $priced = $all(
        "SELECT DISTINCT s.player_id FROM prop_odds_snapshots s JOIN players p ON p.id = s.player_id
         WHERE p.sport = ? AND p.is_tracked = 1 AND s.source <> 'mock' AND s.commence_time >= UTC_TIMESTAMP() - INTERVAL ? HOUR",
        [$sport, $staleHours]
    );
    $pricedIds = array_column($priced, 'player_id');
    $leagues[$sport] = [
        'tracked' => count($tracked),
        'priced' => count($pricedIds),
        'autoAdded' => count($tracked) - count($curated),
        // Names only for the hand-picked roster; auto-added players are counted above.
        'pricedPlayers' => array_values(array_map(fn ($r) => $r['full_name'], array_filter($curated, fn ($r) => in_array($r['id'], $pricedIds, true)))),
        'unpricedPlayers' => array_values(array_map(fn ($r) => $r['full_name'], array_filter($curated, fn ($r) => !in_array($r['id'], $pricedIds, true)))),
        'playersWithLogs' => (int) $one("SELECT COUNT(DISTINCT l.player_id) FROM player_game_logs l JOIN players p ON p.id = l.player_id WHERE p.sport = ? AND p.is_tracked = 1 AND l.source <> 'mock'", [$sport]),
        'liveProps' => (int) $one(
            "SELECT COUNT(DISTINCT s.player_id, s.market) FROM prop_odds_snapshots s JOIN players p ON p.id = s.player_id
             WHERE p.sport = ? AND p.is_tracked = 1 AND s.source <> 'mock' AND s.commence_time >= UTC_TIMESTAMP() - INTERVAL ? HOUR",
            [$sport, $staleHours]
        ),
        'gameLogs' => (int) $one("SELECT COUNT(*) FROM player_game_logs l JOIN players p ON p.id = l.player_id WHERE p.sport = ? AND l.source <> 'mock'", [$sport]),
    ];
}

$mockRows = [
    'player_game_logs' => (int) $one("SELECT COUNT(*) FROM player_game_logs WHERE source = 'mock'"),
    'prop_odds_snapshots' => (int) $one("SELECT COUNT(*) FROM prop_odds_snapshots WHERE source = 'mock'"),
    'line_movements' => (int) $one("SELECT COUNT(*) FROM line_movements WHERE event_id LIKE 'mock-%'"),
    'correlated_pairs' => (int) $one('SELECT COUNT(*) FROM correlated_pairs'),
];

$runs = $all(
    "SELECT sport, status, requests, rows_written, quota_remaining, message, started_at FROM sync_runs
     WHERE provider = 'propline' ORDER BY id DESC LIMIT 12"
);
$requestsToday = (int) $one("SELECT COALESCE(SUM(requests), 0) FROM sync_runs WHERE provider IN ('propline', 'propline-logs', 'propline-injuries') AND started_at >= UTC_DATE()");
$logRuns = $all(
    "SELECT sport, status, requests, rows_written, message, started_at FROM sync_runs
     WHERE provider = 'propline-logs' ORDER BY id DESC LIMIT 6"
);
$latest = $one("SELECT MAX(captured_at) FROM prop_odds_snapshots WHERE source <> 'mock'");
$lastRunOk = $runs && $runs[0]['status'] === 'ok';

$totalTracked = array_sum(array_column($leagues, 'tracked'));
$totalPriced = array_sum(array_column($leagues, 'priced'));
$blockers = [];
if ($totalTracked === 0) {
    $blockers[] = 'No tracked players (run sync-props.php --roster)';
}
if ($totalPriced === 0) {
    $blockers[] = 'No tracked player has a current PropLine price';
}
if (!$lastRunOk) {
    $blockers[] = 'The latest PropLine sync did not succeed';
}
foreach ($mockRows as $t => $n) {
    if ($n > 0 && $t !== 'correlated_pairs') {
        $blockers[] = "$n demo rows in $t would mix with live data";
    }
}

// What the public API would serve with USE_MOCK_DATA off (same repository the endpoints use).
$apiRead = null;
try {
    $repo = new MysqlRepository($db);
    $apiRead = ['props' => count($repo->props()), 'players' => count($repo->players()), 'generatedAt' => $repo->generatedAt()];
} catch (Throwable $e) {
    $apiRead = ['error' => $e->getMessage()];
    $blockers[] = 'The live repository could not be read: ' . $e->getMessage();
}

pp_json([
    'ok' => true,
    'mode' => USE_MOCK_DATA ? 'mock' : 'mysql',
    'readyForLive' => !$blockers,
    'blockers' => $blockers,
    'liveApi' => $apiRead,
    'latestSnapshotAt' => $latest ? gmdate('c', (int) strtotime($latest . ' UTC')) : null,
    'leagues' => $leagues,
    'defenseRanks' => (int) $one('SELECT COUNT(*) FROM team_defense_rankings'),
    'mockRows' => $mockRows,
    'propline' => ['requestsToday' => $requestsToday, 'recentRuns' => $runs, 'gameLogRuns' => $logRuns],
    'cron' => [
        'script' => realpath(__DIR__ . '/sync-props.php') ?: null,
        'phpVersion' => PHP_VERSION,
        'tempDir' => sys_get_temp_dir(),
    ],
], 200, false);
