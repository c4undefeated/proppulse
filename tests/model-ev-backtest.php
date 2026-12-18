<?php
require __DIR__ . '/../api/lib/model-ev-backtest.php';
$fails = 0;
$check = static function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'PASS ' : 'FAIL ') . $name . "\n";
    if (!$ok) $fails++;
};
$check('positive EV calculation', abs((pp_model_ev_value(0.55, 110, 0.0) ?? 0) - 0.155) < 1e-9);
$check('negative EV calculation', (pp_model_ev_value(0.50, -150, 0.0) ?? 0) < 0);
$check('push probability reduces EV', abs((pp_model_ev_value(0.55, 110, 0.10) ?? 0) - 0.1395) < 1e-9);
$check('unknown push estimate is rejected', pp_model_ev_value(0.55, -110, null) === null);
$check('invalid odds are rejected', pp_model_ev_value(0.55, 99, 0.0) === null);
$rows = [];
for ($i = 0; $i < 20; $i++) {
    $rows[] = ['sport'=>'NBA','market'=>'pts','line'=>20.5,'captured_at'=>sprintf('2026-01-%02d 00:00:00',$i+1),
        'grade_status'=>'graded','prob_over'=>0.55,'prob_under'=>0.45,'best_over_odds'=>110,'best_under_odds'=>-110,
        'outcome_over'=>1,'outcome_under'=>0];
}
$rows[] = ['sport'=>'NBA','market'=>'pts','line'=>20.0,'captured_at'=>'2026-02-01 00:00:00',
    'grade_status'=>'graded','prob_over'=>0.55,'prob_under'=>0.45,'best_over_odds'=>110,'best_under_odds'=>-110,
    'outcome_over'=>1,'outcome_under'=>0];
$rows[] = ['sport'=>'NBA','market'=>'pts','line'=>20.0,'captured_at'=>'2026-02-02 00:00:00',
    'grade_status'=>'push','prob_over'=>0.55,'prob_under'=>0.45,'best_over_odds'=>110,'best_under_odds'=>-110,
    'outcome_over'=>null,'outcome_under'=>null];
$report = pp_model_ev_backtest_rows($rows);
$check('half-line observations are scored without push-history warmup', $report['overall']['picks'] >= 40);
$check('whole-line rows wait for 20 prior outcomes before EV scoring', $report['skipped']['push_history_too_thin'] === 4);
$check('EV buckets report realized ROI and projected EV', isset($report['evBuckets']['10_plus']['realizedROI'], $report['evBuckets']['10_plus']['averageProjectedEV']));
echo $fails ? "$fails test(s) failed\n" : "all model EV backtest tests passed\n";
exit($fails ? 1 : 0);
