<?php
/** Push-aware historical hit-rate regression tests. Run: php tests/analytics.php */
declare(strict_types=1);

require __DIR__ . '/../api/lib/analytics.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

$logs = static function (array $values): array {
    return array_map(static fn ($v) => ['stats' => ['reb' => $v]], $values);
};

$over = pp_summarize($logs([20, 21, 19, 20, 22]), 'reb', 20, 'over');
$check('whole-number over: pushes excluded from denominator', $over['total'] === 3 && $over['pushes'] === 2);
$check('whole-number over: only values above line count as hits', $over['hits'] === 2 && abs($over['rate'] - (2 / 3)) < 0.000001);
$check('whole-number over: averages still include pushes', abs($over['avg'] - 20.4) < 0.000001);
$check('whole-number over: sample count (games) includes pushes', $over['games'] === 5 && $over['median'] === 20.0);

$under = pp_summarize($logs([20, 19, 21, 20, 18]), 'reb', 20, 'under');
$check('whole-number under: exact line is a push', $under['total'] === 3 && $under['pushes'] === 2);
$check('whole-number under: only values below line count as hits', $under['hits'] === 2 && abs($under['rate'] - (2 / 3)) < 0.000001);

$half = pp_summarize($logs([7, 6, 8]), 'reb', 6.5, 'over');
$check('half-point line: no pushes are possible', $half['pushes'] === 0 && $half['total'] === 3 && $half['hits'] === 2);

$allPush = pp_summarize($logs([20, 20]), 'reb', 20, 'over');
$check('all pushes: rate safely returns zero with no decided games', $allPush['total'] === 0 && $allPush['pushes'] === 2 && $allPush['rate'] === 0.0);
$check('all pushes: average and games still reported', $allPush['avg'] === 20.0 && $allPush['games'] === 2 && $allPush['streak'] === 0);

$streak = pp_summarize($logs([20, 22, 21, 18]), 'reb', 20, 'over');
$check('pushes do not break a decided-outcome hit streak', $streak['streak'] === 2);

$pair = [
    'legs' => [
        ['playerId' => 'a', 'market' => 'reb', 'side' => 'over'],
        ['playerId' => 'b', 'market' => 'reb', 'side' => 'over'],
    ],
];
$game = static fn (string $date, string $team, string $opponent, float $reb) => [
    'date' => $date, 'team' => $team, 'opponent' => $opponent, 'stats' => ['reb' => $reb],
];
$correlation = pp_co_hit($pair, [
    'a' => [$game('2026-01-01', 'AAA', 'BBB', 20), $game('2026-01-02', 'AAA', 'BBB', 22), $game('2026-01-03', 'AAA', 'BBB', 18)],
    'b' => [$game('2026-01-01', 'BBB', 'AAA', 21), $game('2026-01-02', 'BBB', 'AAA', 20), $game('2026-01-03', 'BBB', 'AAA', 25)],
], ['a:reb' => 20, 'b:reb' => 20]);
$check('correlation: each leg counts its own pushes', $correlation['pushesA'] === 1 && $correlation['pushesB'] === 1);
$check('correlation: co-hit denominator excludes either-leg pushes', $correlation['shared'] === 3 && $correlation['paired'] === 1 && $correlation['coHits'] === 0);
$check('correlation: individual rates exclude their own pushes', abs($correlation['rateA'] - 0.5) < 0.000001 && $correlation['rateB'] === 1.0);

echo $fails ? "\n{$fails} FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
