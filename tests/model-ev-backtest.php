<?php
require __DIR__ . '/../api/lib/model-ev-backtest.php';
$fails = 0;
$check = static function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'PASS ' : 'FAIL ') . $name . "\n";
    if (!$ok) $fails++;
};
$row = static function (string $sport, string $market, float $line, string $at, string $status = 'graded',
    int $over = 1, int $under = 0, ?string $boardSide = 'over'): array {
    return [
        'sport' => $sport, 'market' => $market, 'line' => $line, 'captured_at' => $at,
        'grade_status' => $status, 'prob_over' => 0.55, 'prob_under' => 0.45,
        'best_over_odds' => 110, 'best_under_odds' => -110,
        'outcome_over' => $status === 'push' ? null : $over,
        'outcome_under' => $status === 'push' ? null : $under,
        'edge_side' => $boardSide,
    ];
};

$check('positive EV calculation', abs((pp_model_ev_value(0.55, 110, 0.0) ?? 0) - 0.155) < 1e-9);
$check('negative EV calculation', (pp_model_ev_value(0.50, -150, 0.0) ?? 0) < 0);
$check('push probability reduces EV', abs((pp_model_ev_value(0.55, 110, 0.10) ?? 0) - 0.1395) < 1e-9);
$check('unknown push estimate is rejected', pp_model_ev_value(0.55, -110, null) === null);
$check('invalid odds are rejected', pp_model_ev_value(0.55, 99, 0.0) === null);

$rows = [];
for ($i = 0; $i < 20; $i++) {
    $rows[] = $row('NBA', 'pts', 20.0, sprintf('2026-01-%02d 00:00:00', $i + 1), 'graded', $i % 2, 1 - ($i % 2));
}
$rows[] = $row('NBA', 'pts', 20.0, '2026-02-01 00:00:00');
$rows[] = $row('NBA', 'pts', 30.0, '2026-02-02 00:00:00');
$rows[] = $row('NFL', 'pts', 20.0, '2026-02-03 00:00:00');
$rows[] = $row('NBA', 'reb', 20.0, '2026-02-04 00:00:00');
$rows[] = $row('NBA', 'pts', 20.0, '2026-02-05 00:00:00', 'push');
$rows[] = $row('NBA', 'pts', 20.0, '2026-02-06 00:00:00');
$report = pp_model_ev_backtest_rows($rows);
$check('exact-line history scores only rows after 20 prior same-line observations', $report['overall']['picks'] === 6);
$check('different lines, sports and markets do not borrow push history', $report['skipped']['push_history_too_thin'] === 46);
$check('push rows count as two returned-stake sides once eligible', $report['overall']['pushes'] === 2);
$check('half-point lines have structural zero-push EV without warmup',
    pp_model_ev_backtest_rows([$row('NBA', 'pts', 20.5, '2026-01-01 00:00:00')])['overall']['picks'] === 2);

$calRows = [
    $row('NBA', 'pts', 20.5, '2026-01-01 00:00:00', 'graded', 1, 0),
    $row('NBA', 'pts', 20.5, '2026-01-02 00:00:00', 'graded', 0, 1),
    $row('NBA', 'pts', 20.5, '2026-01-03 00:00:00', 'push'),
];
$calRows[0]['prob_over'] = 0.72; $calRows[0]['prob_under'] = 0.28;
$calRows[1]['prob_over'] = 0.55; $calRows[1]['prob_under'] = 0.45;
$calRows[2]['prob_over'] = 0.68; $calRows[2]['prob_under'] = 0.32;
$cal = pp_model_ev_backtest_rows($calRows);
$check('calibration reports samples, wins and pushes',
    $cal['probabilityCalibration']['buckets']['70_plus']['observations'] === 1
    && $cal['probabilityCalibration']['buckets']['70_plus']['wins'] === 1
    && $cal['probabilityCalibration']['buckets']['65_70']['pushes'] === 1);
$check('calibration compares average prediction with actual decided win rate',
    $cal['probabilityCalibration']['buckets']['70_plus']['actualWinRate'] === 1.0
    && $cal['probabilityCalibration']['buckets']['70_plus']['actualMinusPredicted'] === 0.28);
$check('captured Board side is distinguished from user picks',
    $cal['capturedBoardSide']['bySide']['over']['picks'] === 3
    && str_contains($cal['capturedBoardSide']['method'], 'not user-submitted picks'));

echo $fails ? "$fails test(s) failed\n" : "all model EV backtest tests passed\n";
exit($fails ? 1 : 0);
