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

// --------------------------------------------------------------- closing quotes (what may close)
$cqq = fn ($book, $o, $u, $at, $start = '2026-12-02 00:30:00', $game = null) => ['book' => $book, 'line' => 20.5, 'over_odds' => $o, 'under_odds' => $u, 'captured_at' => $at, 'commence_time' => $start, 'game_commence' => $game];
$kept = array_column(pp_bt_closing_quotes([
    $cqq('fanduel', -110, -110, '2026-12-02 00:20:00'),
    $cqq('pinnacle', -105, -115, '2026-12-02 00:30:00'),   // captured exactly at the start: in-play risk
    $cqq('draftkings', 150, -190, '2026-12-01 21:00:00'),  // stopped updating 3 h 20 min earlier: pulled
    $cqq('betmgm', -50, -110, '2026-12-02 00:15:00'),      // impossible price
    $cqq('caesars', -115, -105, '2026-12-02 00:25:00'),
], 90), 'book');
$check('closing quotes: a quote captured at (or after) the start is never used', !in_array('pinnacle', $kept, true));
$check('closing quotes: a pulled book (far behind the freshest quote) is dropped', !in_array('draftkings', $kept, true));
$check('closing quotes: an invalid price is dropped', !in_array('betmgm', $kept, true));
$check('closing quotes: live pre-game quotes are kept', $kept === ['fanduel', 'caesars']);
$moved = pp_bt_closing_quotes([$cqq('fanduel', -110, -110, '2026-12-02 00:10:00', '2026-12-02 00:30:00', '2026-12-02 00:00:00')], 90);
$check('closing quotes: the earlier of the quote\'s and the games table\'s start is the cut-off', $moved === []);
$best = pp_bt_closing_row(pp_bt_closing_quotes([$cqq('fanduel', -110, -110, '2026-12-02 00:20:00'), $cqq('draftkings', 150, -190, '2026-12-01 21:00:00')], 90));
$check('closing quotes: a pulled book\'s stale +150 never becomes the best over', $best['best_over'] === -110 && $best['best_over_book'] === 'fanduel' && $best['books'] === 1);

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
    'position' => 'C', 'player_team' => 'SAS', 'home_abbr' => 'SAS', 'away_abbr' => 'CLE', 'captured_at' => $date . ' 00:20:00',
];
// The 2026-11-30 game (value 12, local date = start in US Eastern time) and 2026-11-28 (value 8), and 11-26 (10, line 10 → push).
$rows = [$prop('2026-12-01', 10.5, -110, -110, [-120, 100]), $prop('2026-11-29', 9.5), $prop('2026-11-27', 10)];
$bt = new Backtest();
$r = $bt->evaluate($rows, ['p' => $logs]);
$check('evaluation: every prop matched to its box score; whole-number landing counted as a push', $r['counts']['props'] === 3 && $r['counts']['pushes'] === 1 && $r['counts']['scored'] === 2 && $r['counts']['noOutcome'] === 0);
$check('evaluation: outcomes are over = 1 (12 > 10.5) and 0 (8 < 9.5)', $r['bySide']['over']['models']['market']['n'] === 2 && $near($r['bySide']['over']['models']['market']['baseRate'], 0.5));
$check('evaluation: both sides pooled → two observations per decided prop', $r['models']['market']['n'] === 4 && $r['counts']['verified'] === 3);
// No lookahead: the 2026-12-01 prop's L20 must be the 20 games BEFORE 11-30 (indexes 1..20).
$prior = array_slice($logs, 1, 20);
$exp = pp_summarize($prior, 'reb', 10.5, 'over');
$pin = pp_devig(-120, 100, 'over');
$expected = pp_bt_leg_probability($exp['hits'], $exp['total'], $pin);
$single = $bt->evaluate([$rows[0]], ['p' => $logs]);
$over1 = $single['bySide']['over']['models'];
$check('evaluation: L20 uses only games before the game (no lookahead)', $near($over1['l20']['meanPrediction'], round($exp['rate'], 4)));
$check('evaluation: app probability = blend of prior L20 and Pinnacle no-vig', $near($over1['app']['meanPrediction'], round($expected, 4)) && $over1['pinnacle']['n'] === 1);
$check('evaluation: no Pinnacle → market anchor is the best price\'s implied probability', $near($bt->evaluate([$rows[1]], ['p' => $logs])['bySide']['over']['models']['market']['meanPrediction'], round(pp_american_to_prob(-110), 4)));
// UNDER side: its own Pinnacle no-vig, its own hit history, its own outcome.
$under1 = $single['bySide']['under']['models'];
$expU = pp_summarize($prior, 'reb', 10.5, 'under');
$pinU = pp_devig(-120, 100, 'under');
$check('under: Pinnacle no-vig for the under side', $near($under1['pinnacle']['meanPrediction'], round($pinU, 4)));
$check('under: L20 under hit rate from prior games', $near($under1['l20']['meanPrediction'], round($expU['rate'], 4)));
$check('under: app = blend of the under history and the under anchor', $near($under1['app']['meanPrediction'], round(pp_bt_leg_probability($expU['hits'], $expU['total'], $pinU), 4)));
$check('under: outcome is "went under" (12 > 10.5 → under lost)', $under1['market']['baseRate'] === 0.0 && $over1['market']['baseRate'] === 1.0);
// Asymmetric prices without Pinnacle: the under's anchor is the under price, not 1 − P(over).
$asym = $bt->evaluate([$prop('2026-11-29', 9.5, -150, 120)], ['p' => $logs]);
$check('under: no Pinnacle → under anchor is the best under price\'s implied probability', $near($asym['bySide']['under']['models']['market']['meanPrediction'], round(pp_american_to_prob(120), 4)) && $near($asym['bySide']['over']['models']['market']['meanPrediction'], round(pp_american_to_prob(-150), 4)));
$check('under: 8 < 9.5 → the under won, the over lost', $asym['bySide']['under']['models']['market']['baseRate'] === 1.0 && $asym['bySide']['over']['models']['market']['baseRate'] === 0.0);
$check('under: Brier of each side uses that side\'s probability and outcome', $near($asym['bySide']['under']['models']['market']['brier'], round((1 - pp_american_to_prob(120)) ** 2, 5)) && $near($asym['bySide']['over']['models']['market']['brier'], round(pp_american_to_prob(-150) ** 2, 5)));
$check('under: log loss per side', $near($asym['bySide']['under']['models']['market']['logLoss'], round(-log(pp_american_to_prob(120)), 5)));
$check('evaluation: a game whose box score is missing is counted, not scored', $bt->evaluate([$prop('2026-12-09', 10.5)], ['p' => $logs])['counts']['noOutcome'] === 1);
$wrongOpp = $prop('2026-12-01', 10.5);
$wrongOpp['home_abbr'] = 'BOS';
$wrongOpp['away_abbr'] = 'LAL';
$wo = $bt->evaluate([$wrongOpp], ['p' => $logs]);
$check('evaluation: a box score against another team is not this game (flagged, not scored)', $wo['counts']['scored'] === 0 && $wo['counts']['uncertain']['ambiguous'] === 1);

// ---------------------------------------------------------------- outcome matching
$mlog = fn (string $date, string $team, string $opp, float $v) => ['date' => $date, 'team' => $team, 'opponent' => $opp, 'stats' => ['reb' => $v]];
$at = function (string $commence, array $over = []) use ($prop): array {
    $r = array_merge($prop('2026-12-01', 10.5), $over);
    $r['commence_time'] = $commence;
    $r['captured_at'] = gmdate('Y-m-d H:i:s', strtotime($commence . ' UTC') - 600);
    $r['event_id'] = 'm' . md5($commence . json_encode($over));
    return $r;
};
// Late West-coast start: 03:30 UTC on 12-02 is 22:30 ET on 12-01 → the 12-01 box score.
$late = $bt->matchOutcome($at('2026-12-02 03:30:00'), [$mlog('2026-12-02', 'SAS', 'CLE', 3), $mlog('2026-12-01', 'SAS', 'CLE', 14)]);
$check('matching: a late start is matched to its US Eastern date, not the UTC date (back-to-back safe)', $late['index'] === 1 && $late['status'] === 'verified');
// The game's own box score is missing, the next night's (same opponent) exists: never taken as the result.
$b2b = $bt->matchOutcome($at('2026-12-02 00:30:00'), [$mlog('2026-12-02', 'SAS', 'CLE', 3)]);
$check('matching: only a neighbouring day\'s box score → uncertain (adjacentDate), not verified', $b2b['status'] === 'uncertain' && $b2b['reason'] === 'adjacentDate');
$b2bEval = $bt->evaluate([$at('2026-12-02 00:30:00')], ['p' => [$mlog('2026-12-02', 'SAS', 'CLE', 3)] + []]);
$check('matching: … and it is counted as uncertain and left out of every score', $b2bEval['counts']['scored'] === 0 && $b2bEval['counts']['uncertain']['adjacentDate'] === 1 && $b2bEval['models']['market']['n'] === 0);
// Teams unknown: the date alone is not proof.
$tu = $bt->matchOutcome($at('2026-12-02 00:30:00', ['home_abbr' => null, 'away_abbr' => '']), [$mlog('2026-12-01', 'SAS', 'CLE', 14)]);
$check('matching: a game with unknown teams → uncertain (teamsUnknown)', $tu['status'] === 'uncertain' && $tu['reason'] === 'teamsUnknown');
// Home/away either way round, and a log with a blank team but a matching opponent.
$check('matching: the player on the away side is verified too', $bt->matchOutcome($at('2026-12-02 00:30:00', ['home_abbr' => 'CLE', 'away_abbr' => 'SAS']), [$mlog('2026-12-01', 'SAS', 'CLE', 14)])['status'] === 'verified');
$check('matching: a log whose team and opponent are the same game but another opponent → not verified', $bt->matchOutcome($at('2026-12-02 00:30:00'), [$mlog('2026-12-01', 'SAS', 'DEN', 14)])['status'] === 'uncertain');
// MLB doubleheader: two events for the team on one date; logs keep one row per date.
$dh1 = array_merge($at('2026-07-04 17:05:00'), ['sport' => 'MLB', 'market' => 'hits', 'home_abbr' => 'NYY', 'away_abbr' => 'BOS', 'event_id' => 'dh1']);
$dh2 = array_merge($at('2026-07-04 23:05:00'), ['sport' => 'MLB', 'market' => 'hits', 'home_abbr' => 'NYY', 'away_abbr' => 'BOS', 'event_id' => 'dh2']);
$dhLogs = ['p' => [['date' => '2026-07-04', 'team' => 'NYY', 'opponent' => 'BOS', 'stats' => ['hits' => 2]]]];
$dh = $bt->evaluate([$dh1, $dh2], $dhLogs);
$check('matching: doubleheader → both games uncertain (doubleheader), neither scored', $dh['counts']['uncertain']['doubleheader'] === 2 && $dh['counts']['scored'] === 0);
$dhSched = $bt->evaluate([$dh1], $dhLogs, [], [['sport' => 'MLB', 'event_id' => 'dh2', 'home_abbr' => 'NYY', 'away_abbr' => 'BOS', 'commence_time' => '2026-07-04 23:05:00']]);
$check('matching: the other game of a doubleheader is found in the schedule even without props', $dhSched['counts']['uncertain']['doubleheader'] === 1);
// EPL is dated in London: a 20:00 UTC kick-off in December is the same date.
$epl = array_merge($at('2026-12-01 20:00:00'), ['sport' => 'EPL', 'home_abbr' => 'ARS', 'away_abbr' => 'CHE']);
$check('matching: EPL box scores are matched on the London date', $bt->matchOutcome($epl, [['date' => '2026-12-01', 'team' => 'ARS', 'opponent' => 'CHE', 'stats' => []]])['status'] === 'verified');
// UFC: one bout per card date, no team abbreviations.
$ufc = array_merge($at('2026-12-06 03:00:00'), ['sport' => 'UFC', 'home_abbr' => null, 'away_abbr' => null]);
$check('matching: UFC is verified by the card date alone', $bt->matchOutcome($ufc, [['date' => '2026-12-05', 'team' => '', 'opponent' => '', 'stats' => []]])['status'] === 'verified');
// A closing price captured long before the start (pulled prop) is not a closing line.
$staleRow = $prop('2026-12-01', 10.5);
$staleRow['captured_at'] = '2026-11-30 20:00:00';
$check('evaluation: a "closing" price captured hours before the start is left out (staleClose)', $bt->evaluate([$staleRow], ['p' => $logs])['counts']['staleClose'] === 1);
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
$oo = $c['correlation']['bySides']['over+over'];
$check('correlation: a same-game pair with ≥ 5 prior decided shared games is scored', $c['correlation']['pairs'] === 1 && $oo['pairs'] === 1 && $oo['independent']['n'] === 1);
$check('correlation: the lift raises the joint probability for co-moving overs', $oo['withLift']['meanPrediction'] > $oo['independent']['meanPrediction']);
$uu = $c['correlation']['bySides']['under+under'];
$ou = $c['correlation']['bySides']['over+under'];
$check('correlation: unders are scored too, with each leg\'s under probability', $uu['pairs'] === 1 && $uu['withLift']['meanPrediction'] > $uu['independent']['meanPrediction']);
$check('correlation: mixed over/under pairs (both orders) are scored with each leg\'s own side', $ou['pairs'] === 2 && $ou['independent']['n'] === 2);
// These co-moving legs never hit "A over + B under" together: lift 0. The app treats a lift of 0 as
// "no adjustment" (shrinkLift: lift || 1), and the backtest mirrors the app rather than correcting it.
$check('correlation: a measured lift of 0 is mirrored as the app applies it (no adjustment)', $near($ou['withLift']['meanPrediction'], $ou['independent']['meanPrediction']));
$check('correlation: pooled metrics cover every side combination', $c['correlation']['independent']['n'] === 4);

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
        // The finished game is in the games table (teams are archived for outcome matching).
        $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, 'San Antonio Spurs', 'Cleveland Cavaliers', 'SAS', 'CLE', ?, 'final')")
            ->execute([$evPast, $ts(-86400)]);
        // Captured exactly at the start: could already be in-play.
        $evEdge = $tag . 'edge';
        $ins->execute([$pid, 'threes', 'fanduel', $evEdge, $ts(-7200), 2.5, -110, -110, $ts(-7200)]);
        // A pulled book on the soon game: stale +250 over, 3 h behind the live quote.
        $ins->execute([$pid, 'pts', 'draftkings', $evSoon, $ts(1200), 22.5, 250, -400, $ts(-3 * 3600)]);

        $n = (new ClosingLineArchive($db))->run();
        $get = $db->prepare('SELECT * FROM prop_closing_lines WHERE player_id = ? AND event_id = ?');
        $get->execute([$pid, $evPast]);
        $past = $get->fetch(PDO::FETCH_ASSOC);
        $check('archive: a finished game\'s pre-game quotes become one closing row', $n >= 2 && $past && (float) $past['line'] === 10.5 && (int) $past['sharp_over'] === -120 && (int) $past['best_under'] === 100 && (int) $past['books'] === 2);
        $get->execute([$pid, $evLive]);
        $check('archive: an in-play capture (after the start) is never archived', $get->fetch() === false);
        $get->execute([$pid, $evSoon]);
        $soon = $get->fetch(PDO::FETCH_ASSOC);
        $check('archive: a game about to start is archived pre-game', $soon !== false);
        $check('archive: a pulled book\'s stale price is never the archived best price', (int) $soon['best_over'] === -110 && $soon['best_over_book'] === 'fanduel' && (int) $soon['books'] === 1);
        $get->execute([$pid, $evEdge]);
        $check('archive: a quote captured exactly at the start is not archived', $get->fetch() === false);
        $check('archive: the game\'s teams are stored with the closing line', $past['home_abbr'] === 'SAS' && $past['away_abbr'] === 'CLE');

        // A later pre-game capture replaces the archived prices; an older one does not.
        $db->prepare('UPDATE prop_odds_current SET over_odds = 105, captured_at = ? WHERE player_id = ? AND event_id = ? AND book = ?')->execute([$ts(0), $pid, $evSoon, 'fanduel']);
        (new ClosingLineArchive($db))->run();
        $get->execute([$pid, $evSoon]);
        $check('archive: the latest pre-game capture wins', (int) $get->fetch(PDO::FETCH_ASSOC)['best_over'] === 105);
        $db->prepare('UPDATE prop_odds_current SET over_odds = -300, captured_at = ? WHERE player_id = ? AND event_id = ? AND book = ?')->execute([$ts(-7200), $pid, $evSoon, 'fanduel']);
        (new ClosingLineArchive($db))->run();
        $get->execute([$pid, $evSoon]);
        $check('archive: an older capture never overwrites a newer one', (int) $get->fetch(PDO::FETCH_ASSOC)['best_over'] === 105);
        // After the start, books that went in-play drop out; a run that sees fewer books at the same
        // capture time must not replace the fuller closing line.
        $db->prepare('UPDATE prop_odds_current SET captured_at = ? WHERE player_id = ? AND event_id = ? AND book = ?')->execute([$ts(-86400 + 1800), $pid, $evPast, 'pinnacle']);
        (new ClosingLineArchive($db))->run();
        $get->execute([$pid, $evPast]);
        $again = $get->fetch(PDO::FETCH_ASSOC);
        $check('archive: a later run with fewer pre-game books does not replace the closing line', (int) $again['books'] === 2 && (int) $again['sharp_over'] === -120);

        // End to end: box scores for the finished game and 20 before it.
        $logIns = $db->prepare("INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, reb) VALUES (?, 'NBA', 2026, ?, 'SAS', 'CLE', 'C', ?)");
        $gameDate = Backtest::localDate('NBA', $ts(-86400));
        $logIns->execute([$pid, $gameDate, 12]);
        for ($i = 1; $i <= 20; $i++) {
            $logIns->execute([$pid, gmdate('Y-m-d', strtotime($gameDate) - $i * 2 * 86400), $i % 2 ? 12 : 9]);
        }
        $rep = (new Backtest($db))->run(gmdate('Y-m-d', $now - 3 * 86400), gmdate('Y-m-d', $now), 'NBA');
        $check('end to end: the archived prop is matched to its box score and scored', $rep['counts']['scored'] >= 1 && $rep['counts']['verified'] === 1 && $rep['bySide']['over']['models']['pinnacle']['n'] === 1 && $rep['bySide']['under']['models']['pinnacle']['n'] === 1);
        // The games row is pruned later: the archived teams still verify the match.
        $db->prepare("DELETE FROM games WHERE sport = 'NBA' AND event_id = ?")->execute([$evPast]);
        $rep2 = (new Backtest($db))->run(gmdate('Y-m-d', $now - 3 * 86400), gmdate('Y-m-d', $now), 'NBA');
        $check('end to end: archived teams still verify the match after the games row is gone', $rep2['counts']['verified'] === 1);
        $check('end to end: games not yet over (or never archived) are left out', $rep['counts']['props'] === 1);
    } finally {
        $db->prepare('DELETE FROM prop_closing_lines WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM prop_odds_current WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM player_game_logs WHERE player_id = ?')->execute([$pid]);
        $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pid]);
        $db->prepare("DELETE FROM games WHERE sport = 'NBA' AND event_id LIKE ?")->execute([$tag . '%']);
    }
}

echo $db !== null ? "\ndatabase tests: {$dbChecks} ran\n" : "\ndatabase tests: 0 ran (skipped)\n";
echo $fails ? "\n$fails FAILED\n" : ($db !== null ? "\nall passed\n" : "\nall pure tests passed (database tests skipped)\n");
exit($fails ? 1 : 0);
