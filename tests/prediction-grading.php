<?php
/** Prediction outcome grading: verified matches only, push handling, immutable inputs and metrics. */
declare(strict_types=1);

putenv('PP_USE_MOCK_DATA=false');
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/prediction-grader.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

$over = PredictionGrader::gradeResult(22, 20.5);
$under = PredictionGrader::gradeResult(15, 20.5);
$push = PredictionGrader::gradeResult(22, 22.0);
$check('over win and under loss are complementary', $over === ['status' => 'graded', 'over' => 1, 'under' => 0]
    && $under === ['status' => 'graded', 'over' => 0, 'under' => 1]);
$check('whole-number exact line is recorded as a push', $push === ['status' => 'push', 'over' => null, 'under' => null]);
$check('half-point line cannot push', PredictionGrader::gradeResult(22, 20.5)['status'] === 'graded');

try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
} catch (Throwable $e) {
    $db = null;
}
if ($db === null) {
    echo "\nSKIPPED prediction grading database tests: no database\n";
    if (getenv('PP_REQUIRE_DB_TESTS') === '1') {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        exit(1);
    }
    exit($fails ? 1 : 0);
}

$tag = 'pg' . bin2hex(random_bytes(3));
$pid = "$tag-player";
$ev = "$tag-game";
$evBad = "$tag-bad";
$now = time();
$start = $now - 8 * 3600;
$at = fn (int $t) => gmdate('Y-m-d H:i:s', $t);
$day = Backtest::localDate('NBA', $at($start));
$insertPrediction = $db->prepare("INSERT INTO predictions
    (sport, event_id, player_id, market, line, model_version, commence_time, captured_at,
     prob_over, prob_under, edge_side, inputs, inputs_sha256)
    VALUES ('NBA', ?, ?, 'pts', ?, 'pp-test-grade-v1', ?, ?, 0.65, 0.35, 'over', '{}', ?)");
try {
    $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position, is_tracked)
        VALUES (?, 'NBA', 'Grade', 'Test', 'Grade Test', 'LAL', 'PG', 1)")->execute([$pid]);
    $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status)
        VALUES ('NBA', ?, 'Los Angeles Lakers', 'Golden State Warriors', 'LAL', 'GSW', ?, 'final')")->execute([$ev, $at($start)]);
    $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status)
        VALUES ('NBA', ?, 'Boston Celtics', 'Toronto Raptors', 'BOS', 'TOR', ?, 'final')")->execute([$evBad, $at($start)]);
    $db->prepare("INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, pts, source)
        VALUES (?, 'NBA', 2026, ?, 'LAL', 'GSW', 'PG', 22, 'manual')")->execute([$pid, $day]);

    // Two outcomes for the same game: one winning over and one exact-line push.
    $digest = hash('sha256', '{}');
    $insertPrediction->execute([$ev, $pid, 20.5, $at($start), $at($start - 60), $digest]);
    $insertPrediction->execute([$ev, $pid, 22.0, $at($start), $at($start - 60), $digest]);
    // Same-date log, wrong teams: this must remain pending rather than be misgraded.
    $insertPrediction->execute([$evBad, $pid, 20.5, $at($start), $at($start - 60), $digest]);

    $run = PredictionGrader::run($db, $now);
    $check('grader processes the eligible prediction batch', $run['checked'] === 3);
    $q = $db->prepare("SELECT grade_status, outcome_value, outcome_over, outcome_under, inputs, inputs_sha256
        FROM predictions WHERE player_id = ? AND event_id = ? ORDER BY line");
    $q->execute([$pid, $ev]);
    $graded = $q->fetchAll(PDO::FETCH_ASSOC);
    $check('verified result grades over as win and under as loss', $graded[0]['grade_status'] === 'graded'
        && (float) $graded[0]['outcome_value'] === 22.0 && (int) $graded[0]['outcome_over'] === 1
        && (int) $graded[0]['outcome_under'] === 0);
    $check('exact whole-number line is recorded as push', $graded[1]['grade_status'] === 'push'
        && $graded[1]['outcome_over'] === null && $graded[1]['outcome_under'] === null);
    $check('grading does not modify immutable prediction inputs', $graded[0]['inputs'] === '{}'
        && hash('sha256', $graded[0]['inputs']) === $graded[0]['inputs_sha256']);
    $q = $db->prepare("SELECT grade_status, grade_note FROM predictions WHERE player_id = ? AND event_id = ?");
    $q->execute([$pid, $evBad]);
    $bad = $q->fetch(PDO::FETCH_ASSOC);
    $check('mismatched team outcome remains ungraded and marked ambiguous', $bad['grade_status'] === 'pending'
        && $bad['grade_note'] === 'ambiguous');
    $again = PredictionGrader::run($db, $now + 3600);
    $check('unresolved matches are not retried every cron run', $again['checked'] === 0);

    $report = PredictionGrader::report($db, 'NBA');
    $testGroup = null;
    foreach ($report['groups'] as $group) {
        if ($group['modelVersion'] === 'pp-test-grade-v1') {
            $testGroup = $group;
            break;
        }
    }
    $check('report separates classification accuracy from Board-pick results', $testGroup !== null
        && array_key_exists('classificationAccuracy', $testGroup)
        && !array_key_exists('hitRate', $testGroup)
        && $testGroup['boardPicks'] === 1
        && $testGroup['boardWins'] === 1 && $testGroup['boardLosses'] === 0
        && $testGroup['boardPushes'] === 1
        && $testGroup['boardPickHitRate'] === 1.0);
    $check('pending diagnostics separate eligible rows from future predictions',
        isset($report['pendingBreakdown']['eligible'], $report['pendingBreakdown']['future'],
            $report['pendingBreakdown']['due'], $report['pendingBreakdown']['notes'])
        && $report['pendingBreakdown']['eligible'] >= 1
        && $report['pendingBreakdown']['total'] === $report['pending']);
} finally {
    $db->prepare('DELETE FROM predictions WHERE player_id = ?')->execute([$pid]);
    $db->prepare('DELETE FROM player_game_logs WHERE player_id = ?')->execute([$pid]);
    $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pid]);
    $db->prepare("DELETE FROM games WHERE sport = 'NBA' AND event_id IN (?, ?)")->execute([$ev, $evBad]);
}

echo "\nprediction grading database tests: " . ($ran - 3) . " ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
