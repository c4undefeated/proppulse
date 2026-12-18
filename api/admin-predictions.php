<?php
/**
 * GET /api/admin-predictions.php?sport=NBA — actual captured-prediction accuracy (owner only).
 * Grading itself runs on the scheduled cron job; this endpoint is read-only.
 * CLI: php api/admin-predictions.php [--sport=NBA]
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/prediction-grader.php';
require_once __DIR__ . '/lib/ops.php';

$cli = PHP_SAPI === 'cli';
$sport = null;
if ($cli) {
    foreach ($GLOBALS['argv'] ?? [] as $arg) {
        if (str_starts_with($arg, '--sport=')) {
            $sport = strtoupper(substr($arg, 8));
        }
    }
} elseif (isset($_GET['sport']) && is_string($_GET['sport'])) {
    $sport = strtoupper($_GET['sport']);
}
if ($sport === '') {
    $sport = null;
}
$report = static function () use ($sport): array {
    if ($sport !== null && !in_array($sport, PP_SPORTS, true)) {
        throw new ApiError('Unknown league');
    }
    $db = pp_db();
    $report = PredictionGrader::report($db, $sport);
    $last = pp_ops_get($db, 'grade:last');
    $report['gradingJobLastRun'] = $last !== null && $last !== '' ? json_decode($last, true) : null;
    return ['ok' => true, 'report' => $report];
};
if ($cli) {
    echo json_encode($report(), JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES), "\n";
    exit(0);
}
pp_run(static function () use ($report): array {
    if (pp_admin_session() === null) {
        throw new ApiError('Owner sign-in required', 401);
    }
    return $report();
}, 'GET', false);
