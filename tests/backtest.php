<?php
/**
 * Backtesting framework: metrics, the archive row builder, the no-lookahead evaluation, and
 * (with a database) the closing-line archive and the end-to-end run.
 *
 *   php tests/backtest.php                                   pure tests
 *   PP_DB_HOST=… PP_DB_NAME=… … php tests/backtest.php       + database tests (throwaway rows, cleaned up)
 *   PP_REQUIRE_DB_TESTS=1                                    fail instead of skipping without a database
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
require __DIR__ . '/../api/lib/bootstrap.php';
require __DIR__ . '/../api/lib/backtest.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};
$near = fn (?float $a, float $b, float $eps = 1e-4) => $a !== null && abs($a - $b) < $eps;

// ---------------------------------------------------------------------------------- metrics
$m = pp_bt_metrics([['p' => 0.8, 'y' => 1], ['p' => 0.3, 'y' => 0]]);
$check('brier: mean squared error of the probabilities', $near($m['brier'], 0.065));
$check('log loss: mean negative log likelihood', $near($m['logLoss'], (-log(0.8) - log(0.7)) / 2));
$check('base rate and Brier reference', $near($m['baseRate'], 0.5) && $near($m['brierReference'], 0.25) && $near($m['brierSkill'], 1 - 0.065 / 0.25));
$check('calibration: one observation per occupied bin, ECE = mean gap', count($m['bins']) === 2 && $near($m['ece'], (0.2 + 0.3) / 2) && $near($m['mce'], 0.3));

$perfect = [];
for ($i = 0; $i < 100; $i++) {
    $perfect[] = ['p' => 0.7, 'y' => $i < 70 ? 1 : 0];
}
$pm = pp_bt_metrics($perfect);
$check('calibration: 70% predictions hitting 70% → ECE 0', $near($pm['ece'], 0.0) && $near($pm['brier'], 0.21));
$check('empty sample → nulls, not NaN', pp_bt_metrics([])['brier'] === null && pp_bt_metrics([])['n'] === 0);
$check('a confident wrong prediction is clipped (finite log loss)', is_finite(pp_bt_metrics([['p' => 1.0, 'y' => 0]])['logLoss']));

// ------------------------------------------------------------------------- model mirrors
$check('leg probability: blend weight total / (total + 20)', $near(pp_bt_leg_probability(6, 10, 0.5), (10 / 30) * 0.6 + (20 / 30) * 0.5));
$check('leg probability: no market anchor → (hits + 1) / (total + 2)', $near(pp_bt_leg_probability(6, 10, null), 7 / 12));
$check('leg probability: no history → the anchor; neither → unknown', $near(pp_bt_leg_probability(0, 0, 0.42), 0.42) && pp_bt_leg_probability(0, 0, null) === null);
$check('lift shrink: 5 paired games keep a third of the lift; clamped 0.4–2.5', $near(pp_bt_shrink_lift(1.6, 5), 1.2) && $near(pp_bt_shrink_lift(9.0, 1000), 2.5) && $near(pp_bt_shrink_lift(0.0, 10), 1.0));
$check('edge labels match the app (70 / 55 / 40)', pp_bt_edge_label(70) === 'Strong' && pp_bt_edge_label(69) === 'Lean' && pp_bt_edge_label(55) === 'Lean' && pp_bt_edge_label(40) === 'Neutral' && pp_bt_edge_label(39) === 'Weak');

// ---------------------------------------------------------------------- closing row builder
$q = fn ($book, $line, $o, $u, $at = '2026-12-01 23:00:00') => ['book' => $book, 'line' => $line, 'over_odds' => $o, 'under_odds' => $u, 'captured_at' => $at];
$row = pp_bt_closing_row([$q('fanduel', 20.5, -110, -110), $q('draftkings', 20.5, +100, -120), $q('pinnacle', 20.5, -105, -115, '2026-12-01 23:30:00'), $q('betmgm', 21.5, +120, -150)]);
$check('closing row: consensus is Pinnacle\'s line', $row['line'] === 20.5 && $row['sharp_line'] === 20.5 && $row['sharp_over'] === -105);
$check('closing row: best prices only at the consensus line', $row['best_over'] === 100 && $row['best_over_book'] === 'draftkings' && $row['best_under'] === -110 && $row['best_under_book'] === 'fanduel');
$check('closing row: latest capture and book count', $row['captured_at'] === '2026-12-01 23:30:00' && $row['books'] === 4);
$noPin = pp_bt_closing_row([$q('fanduel', 5.5, -110, -110), $q('draftkings', 5.5, -115, -105), $q('betmgm', 6.5, +130, -160)]);
$check('closing row: without Pinnacle, the most common line, no sharp price', $noPin['line'] === 5.5 && $noPin['sharp_over'] === null);

// --------------------------------------------------------------------- evaluation (pure)
// One player, 25 games of rebounds, then three props on later games. Logs most recent first.
$logs = [];
$day = strtotime('2026-11-30');
$vals = [12, 8, 10, 11, 9, 13, 7, 10, 12, 6, 11, 10, 9, 14, 8, 10, 12, 9, 11, 10, 8, 13, 9, 10, 12];
foreach ($vals as $i => $v) {
    $logs[] = ['date' => gmdate('Y-m-d', $day - $i * 2 * 86400), 'team' => 'SAS', 'opponent' => 'CLE', 'stats' => ['reb' => $v]];
}
$prop = fn (string $date, float $line, int $over = -110, int $under = -110, ?array $sharp = null) => [
    'player_id' => 'p', 'sport' => 'NBA', 'market' => 'reb', 'event_id' => 'e' . $date, 'commence_time' => $date . ' 00:30:00',
    'line' => $line, 'sharp_line' => $sharp ? $line : null, 'sharp_over' => $sharp[0] ?? null, 'sharp_under' => $sharp[1] ?? null,
    'best_over' => $over, 'best_over_book' => 'fanduel', 'best_under' => $under, 'best_under_book' => 'fanduel', 'books' => 3,
    'position' => 'C', 'player_team' => 'SAS', 'home_abbr' => 'SAS', 'away_abbr' => 'CLE',
];
// The 2026-11-30 game (value 12, local date = commence − 10 h) and 2026-11-28 (value 8), and 11-26 (10, line 10 → push).
$rows = [$prop('2026-12-01', 10.5, -110, -110, [-120, 100]), $prop('2026-11-29', 9.5), $prop('2026-11-27', 10)];
$bt = new Backtest();
$r = $bt->evaluate($rows, ['p' => $logs]);
$check('evaluation: every prop matched to its box score; whole-number landing counted as a push', $r['counts']['props'] === 3 && $r['counts']['pushes'] === 1 && $r['counts']['scored'] === 2 && $r['counts']['noOutcome'] === 0);
$check('evaluation: outcomes are over = 1 (12 > 10.5) and 0 (8 < 9.5)', array_column(array_slice($r['models']['market']['bins'], 0), 'observed') !== [] && $r['models']['market']['n'] === 2 && $near($r['models']['market']['baseRate'], 0.5));
// No lookahead: the 2026-12-01 prop's L20 must be the 20 games BEFORE 11-30 (indexes 1..20).
$prior = array_slice($logs, 1, 20);
$exp = pp_summarize($prior, 'reb', 10.5, 'over');
$pin = pp_devig(-120, 100, 'over');
$expected = pp_bt_leg_probability($exp['hits'], $exp['total'], $pin);
$single = $bt->evaluate([$rows[0]], ['p' => $logs]);
$check('evaluation: L20 uses only games before the game (no lookahead)', $near($single['models']['l20']['meanPrediction'], round($exp['rate'], 4)));
$check('evaluation: app probability = blend of prior L20 and Pinnacle no-vig', $near($single['models']['app']['meanPrediction'], round($expected, 4)) && $single['models']['pinnacle']['n'] === 1);
$check('evaluation: no Pinnacle → market anchor is the best price\'s implied probability', $near($bt->evaluate([$rows[1]], ['p' => $logs])['models']['market']['meanPrediction'], round(pp_american_to_prob(-110), 4)));
$check('evaluation: a game whose box score is missing is counted, not scored', $bt->evaluate([$prop('2026-12-09', 10.5)], ['p' => $logs])['counts']['noOutcome'] === 1);
$wrongOpp = $prop('2026-12-01', 10.5);
$wrongOpp['home_abbr'] = 'BOS';
$wrongOpp['away_abbr'] = 'LAL';
$check('evaluation: a box score against another team is not this game', $bt->evaluate([$wrongOpp], ['p' => $logs])['counts']['noOutcome'] === 1);
$edgeN = array_sum(array_column($r['edge'], 'n'));
$edgeP = array_sum(array_column($r['edge'], 'pushes'));
$check('evaluation: Edge buckets hold every scored prop and the push separately', $edgeN === 2 && $edgeP === 1);
$check('evaluation: report carries its caveats', count($r['caveats']) >= 3);

// Correlation: two teammates with 10 prior shared games, strongly co-moving.
$la = $lb = [];
for ($i = 0; $i < 12; $i++) {
    $d = gmdate('Y-m-d', strtotime('2026-11-30') - $i * 86400);
    $hi = $i % 2 === 0;
    $la[] = ['date' => $d, 'team' => 'SAS', 'opponent' => 'CLE', 'stats' => ['pts' => $hi ? 30 : 10]];
    $lb[] = ['date' => $d, 'team' => 'SAS', 'opponent' => 'CLE', 'stats' => ['ast' => $hi ? 12 : 3]];
}
$pa = ['player_id' => 'a', 'market' => 'pts', 'line' => 19.5] + $prop('2026-12-01', 19.5);
$pa['player_id'] = 'a';
$pa['market'] = 'pts';
$pb = $prop('2026-12-01', 7.5);
$pb['player_id'] = 'b';
$pb['market'] = 'ast';
$c = $bt->evaluate([$pa, $pb], ['a' => $la, 'b' => $lb]);
$check('correlation: a same-game pair with ≥ 5 prior decided shared games is scored', $c['correlation']['pairs'] === 1 && $c['correlation']['independent']['n'] === 1);
$check('correlation: the lift raises the joint probability for co-moving legs', $c['correlation']['withLift']['meanPrediction'] > $c['correlation']['independent']['meanPrediction']);

// ------------------------------------------------------------------------------- database
$requireDb = getenv('PP_REQUIRE_DB_TESTS') === '1';
$db = null;
$skip = null;
try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
    $skip = $db === null ? 'PP_DB_NAME is not set' : null;
} catch (Throwable $e) {
    $skip = 'database unreachable: ' . $e->getMessage();
}
$dbChecks = 0;
if ($skip !== null) {
    echo "\nSKIPPED database tests (closing-line archive, end-to-end backtest): {$skip}\n";
    if ($requireDb) {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        $fails++;
    }
} else {
    $inner = $check;
    $check = function (string $name, bool $ok) use ($inner, &$dbChecks): void {
        $dbChecks++;
        $inner($name, $ok);
    };
    $tag = 'bt' . bin2hex(random_bytes(3));
    $pid = $tag . '-p';
    $evPast = $tag . 'past';
    $evSoon = $tag . 'soon';
    $evLive = $tag . 'live';
    try {
        $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position) VALUES (?, 'NBA', 'Test', 'Player', 'Test Player', 'SAS', 'C')")->execute([$pid]);
        $ins = $db->prepare('INSERT INTO prop_odds_current (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at, source) VALUES (?,?,?,?,?,?,?,?,?,\'test\')');
        $now = time();
        $ts = fn (int $off) => gmdate('Y-m-d H:i:s', $now + $off);
        // A finished game: pre-game quotes from two books.
        $ins->execute([$pid, 'reb', 'pinnacle', $evPast, $ts(-86400), 10.5, -120, 100, $ts(-86400 - 600)]);
        $ins->execute([$pid, 'reb', 'fanduel', $evPast, $ts(-86400), 10.5, -105, -115, $ts(-86400 - 900)]);
        // A game starting in 20 minutes.
        $ins->execute([$pid, 'pts', 'fanduel', $evSoon, $ts(1200), 22.5, -110, -110, $ts(-60)]);
        // A game whose only quote was captured after it started (in-play): must not be archived.
        $ins->execute([$pid, 'ast', 'fanduel', $evLive, $ts(-3600), 4.5, -110, -110, $ts(-1800)]);

        $n = (new ClosingLineArchive($db))->run();
        $get = $db->prepare('SELECT * FROM prop_closing_lines WHERE player_id = ? AND event_id = ?');
        $get->execute([$pid, $evPast]);
        $past = $get->fetch(PDO::FETCH_ASSOC);
        $check('archive: a finished game\'s pre-game quotes become one closing row', $n >= 2 && $past && (float) $past['line'] === 10.5 && (int) $past['sharp_over'] === -120 && (int) $past['best_under'] === 100 && (int) $past['books'] === 2);
        $get->execute([$pid, $evLive]);
        $check('archive: an in-play capture (after the start) is never archived', $get->fetch() === false);
        $get->execute([$pid, $evSoon]);
        $check('archive: a game about to start is archived pre-game', $get->fetch() !== false);

        // A later pre-game capture replaces the archived prices; an older one does not.
        $db->prepare('UPDATE prop_odds_current SET over_odds = 105, captured_at = ? WHERE player_id = ? AND event_id = ? AND book = ?')->execute([$ts(0), $pid, $evSoon, 'fanduel']);
        (new ClosingLineArchive($db))->run();
        $get->execute([$pid, $evSoon]);
        $check('archive: the latest pre-game capture wins', (int) $get->fetch(PDO::FETCH_ASSOC)['best_over'] === 105);
        $db->prepare('UPDATE prop_odds_current SET over_odds = -300, captured_at = ? WHERE player_id = ? AND event_id = ? AND book = ?')->execute([$ts(-7200), $pid, $evSoon, 'fanduel']);
        (new ClosingLineArchive($db))->run();
        $get->execute([$pid, $evSoon]);
        $check('archive: an older capture never overwrites a newer one', (int) $get->fetch(PDO::FETCH_ASSOC)['best_over'] === 105);

        // End to end: box scores for the finished game and 20 before it.
        $logIns = $db->prepare("INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, reb) VALUES (?, 'NBA', 2026, ?, 'SAS', 'CLE', 'C', ?)");
        $gameDate = gmdate('Y-m-d', $now - 86400 - 10 * 3600);
        $logIns->execute([$pid, $gameDate, 12]);
        for ($i = 1; $i <= 20; $i++) {
            $logIns->execute([$pid, gmdate('Y-m-d', strtotime($gameDate) - $i * 2 * 86400), $i % 2 ? 12 : 9]);
        }
        $rep = (new Backtest($db))->run(gmdate('Y-m-d', $now - 3 * 86400), gmdate('Y-m-d', $now), 'NBA');
        $check('end to end: the archived prop is matched to its box score and scored', $rep['counts']['scored'] >= 1 && $rep['models']['pinnacle']['n'] >= 1);
        $check('end to end: games not yet over (or never archived) are left out', $rep['counts']['props'] === 1);
    } finally {
        $db->prepare('DELETE FROM prop_closing_lines WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM prop_odds_current WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM player_game_logs WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pid]);
    }
}

echo $db !== null ? "\ndatabase tests: {$dbChecks} ran\n" : "\ndatabase tests: 0 ran (skipped)\n";
echo $fails ? "\n$fails FAILED\n" : ($db !== null ? "\nall passed\n" : "\nall pure tests passed (database tests skipped)\n");
exit($fails ? 1 : 0);
