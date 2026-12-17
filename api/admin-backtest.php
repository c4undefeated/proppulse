<?php
/**
 * GET /api/admin-backtest.php?days=30&sport=NBA — model backtest (owner only, never cached).
 *
 * Scores the app's probabilities against real outcomes, using the pre-game prices archived in
 * prop_closing_lines and only games played before each game (see api/lib/backtest.php):
 * Brier score, log loss and calibration error per candidate model, Edge Score buckets (hit rate
 * vs. implied probability, flat-stake ROI) and the same-game correlation adjustment.
 *
 * Also runnable from a shell: php api/admin-backtest.php --days=30 [--sport=NBA]
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/backtest.php';

$cli = PHP_SAPI === 'cli';
$arg = function (string $name, ?string $default) use ($cli): ?string {
    if ($cli) {
        foreach ($GLOBALS['argv'] ?? [] as $a) {
            if (str_starts_with($a, "--{$name}=")) {
                return substr($a, strlen($name) + 3);
            }
        }
        return $default;
    }
    return isset($_GET[$name]) && is_string($_GET[$name]) ? $_GET[$name] : $default;
};

$report = function () use ($arg): array {
    $days = max(1, min(400, (int) $arg('days', '30')));
    $sport = strtoupper((string) $arg('sport', ''));
    if ($sport !== '' && !in_array($sport, PP_SPORTS, true)) {
        throw new ApiError('Unknown league');
    }
    $to = gmdate('Y-m-d');
    $from = gmdate('Y-m-d', time() - $days * 86400);
    $db = pp_db();
    $archived = (int) $db->query('SELECT COUNT(*) FROM prop_closing_lines')->fetchColumn();
    $oldest = $db->query('SELECT MIN(commence_time) FROM prop_closing_lines')->fetchColumn();
    return [
        'ok' => true,
        'window' => ['from' => $from, 'to' => $to, 'sport' => $sport ?: null],
        'archive' => ['props' => $archived, 'oldestGame' => $oldest ?: null],
        'report' => (new Backtest($db))->run($from, $to, $sport ?: null),
    ];
};

if ($cli) {
    echo json_encode($report(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
    exit(0);
}

pp_run(function () use ($report): array {
    if (pp_admin_session() === null) {
        throw new ApiError('Owner sign-in required', 401);
    }
    return $report();
}, 'GET', false);
