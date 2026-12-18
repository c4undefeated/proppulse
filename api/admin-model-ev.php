<?php
/** GET /api/admin-model-ev.php?days=365[&sport=NBA] — historical model-EV validation (owner only). */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/model-ev-backtest.php';

$cli = PHP_SAPI === 'cli';
$report = static function () use ($cli): array {
    $days = 365;
    $sport = null;
    if ($cli) {
        foreach ($GLOBALS['argv'] ?? [] as $arg) {
            if (str_starts_with($arg, '--days=')) $days = max(1, min(400, (int) substr($arg, 7)));
            if (str_starts_with($arg, '--sport=')) $sport = strtoupper(substr($arg, 8));
        }
    } else {
        if (isset($_GET['days']) && is_string($_GET['days'])) $days = max(1, min(400, (int) $_GET['days']));
        if (isset($_GET['sport']) && is_string($_GET['sport'])) $sport = strtoupper($_GET['sport']);
    }
    if ($sport === '') $sport = null;
    if ($sport !== null && !in_array($sport, PP_SPORTS, true)) throw new ApiError('Unknown league');
    $from = gmdate('Y-m-d H:i:s', time() - $days * 86400);
    $sql = "SELECT sport, market, line, captured_at, grade_status, prob_over, prob_under, edge_side,
                   best_over_odds, best_under_odds, outcome_over, outcome_under
            FROM predictions
            WHERE grade_status IN ('graded', 'push') AND captured_at >= ?
              AND (? IS NULL OR sport = ?)
            ORDER BY captured_at ASC, id ASC";
    $q = pp_db()->prepare($sql);
    $q->execute([$from, $sport, $sport]);
    $rows = $q->fetchAll(PDO::FETCH_ASSOC);
    return ['ok' => true, 'window' => ['days' => $days, 'from' => $from, 'field' => 'captured_at', 'sport' => $sport],
        'sourceRows' => count($rows), 'report' => pp_model_ev_backtest_rows($rows)];
};
if ($cli) {
    echo json_encode($report(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
    exit(0);
}
pp_run(static function () use ($report): array {
    if (pp_admin_session() === null) throw new ApiError('Owner sign-in required', 401);
    return $report();
}, 'GET', false);
