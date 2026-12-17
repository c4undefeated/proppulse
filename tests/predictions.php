<?php
/**
 * P1 prediction record: the numbers match the app's existing formulas, captures are insert-only
 * (a later run, a moved price, new box scores or a new model version never rewrite a stored
 * prediction), started games are never captured, and parlay legs link to the prediction frozen
 * before they were saved.
 *
 *   php tests/predictions.php   (pure checks always; capture / immutability need PP_DB_*)
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/predictions.php';
require_once __DIR__ . '/../api/lib/parlays.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};
$near = fn (?float $a, ?float $b) => $a !== null && $b !== null && abs($a - $b) < 1e-6;

// ------------------------------------------------------------------ pure: same formulas as the app
$now = time();
$values = [8, 3, 7, 6, 9, 2, 7, 7, 5, 10, 4, 6, 8, 7, 3, 6, 9, 5, 7, 6, 1, 1];   // newest first; only 20 used
$logs = array_map(fn ($v, $i) => ['date' => gmdate('Y-m-d', $now - ($i + 1) * 2 * 86400), 'opponent' => 'CLE', 'stats' => ['reb' => $v]], $values, array_keys($values));
$prop = ['playerId' => 'px', 'market' => 'reb', 'line' => 6.5, 'eventId' => 'evx', 'startsAt' => gmdate(DATE_ATOM, $now + 7200), 'updatedAt' => gmdate(DATE_ATOM, $now - 60), 'warnings' => [],
    'books' => [['book' => 'pinnacle', 'line' => 6.5, 'over' => -125, 'under' => 105], ['book' => 'fanduel', 'line' => 6.5, 'over' => -110, 'under' => -110], ['book' => 'draftkings', 'line' => 7.5, 'over' => 120, 'under' => -150]]];
$player = ['id' => 'px', 'sport' => 'NBA', 'position' => 'C', 'nextGame' => ['opponent' => 'CLE']];
$ranks = ['NBA:CLE:C' => ['reb' => 25]];
$r = Predictions::compute($prop, $player, $logs, $ranks, $now);
$l20o = pp_summarize(array_slice($logs, 0, 20), 'reb', 6.5, 'over');
$l20u = pp_summarize(array_slice($logs, 0, 20), 'reb', 6.5, 'under');
$fairO = pp_devig(-125, 105, 'over');
$fairU = pp_devig(-125, 105, 'under');
$check('compute: over probability = app legProbability(L20, Pinnacle no-vig)', $near($r['prob_over'], round(pp_bt_leg_probability($l20o['hits'], $l20o['total'], $fairO), 6)));
$check('compute: under probability from the under side\'s own record and anchor', $near($r['prob_under'], round(pp_bt_leg_probability($l20u['hits'], $l20u['total'], $fairU), 6)));
$check('compute: anchor is Pinnacle at the consensus line', $r['anchor_source'] === 'pinnacle' && $near($r['anchor_over'], round($fairO, 6)) && $r['sharp_over_odds'] === -125);
$check('compute: best prices at the consensus line only (alt line ignored)', $r['best_over_odds'] === -110 && $r['best_over_book'] === 'fanduel' && $r['best_under_odds'] === 105);
$l10o = pp_summarize(array_slice($logs, 0, 10), 'reb', 6.5, 'over');
$check('compute: Edge Score = pp_edge_score(L10, rank, best price)', $r['edge_over'] === pp_edge_score($l10o['rate'], 25, 30, 'over', -110)['score']);
$check('compute: only the last 20 games are inputs', count(json_decode($r['inputs'], true)['games']) === 20);
$check('compute: inputs hash matches the stored JSON', $r['inputs_sha256'] === hash('sha256', $r['inputs']));
$check('compute: model version recorded', $r['model_version'] === PP_MODEL_VERSION);
$noSharp = $prop;
$noSharp['books'] = [['book' => 'fanduel', 'line' => 6.5, 'over' => -110, 'under' => -110]];
$r2 = Predictions::compute($noSharp, $player, $logs, $ranks, $now);
$check('compute: without Pinnacle the anchor is the best price\'s implied probability', $r2['anchor_source'] === 'best_price' && $near($r2['anchor_over'], round(pp_american_to_prob(-110), 6)));

try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
} catch (Throwable $e) {
    $db = null;
}
if ($db === null) {
    echo "\nSKIPPED prediction database tests: no database\n";
    if (getenv('PP_REQUIRE_DB_TESTS') === '1') {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        exit(1);
    }
    exit($fails ? 1 : 0);
}
$pure = $ran;

// ------------------------------------------------------------------ database: capture + immutability
$tag = 'pr' . bin2hex(random_bytes(3));
$pid = "$tag-c";
$ev = "{$tag}ev";
$evStarted = "{$tag}st";
$at = fn (int $t) => gmdate('Y-m-d H:i:s', $t);
$fetch = function (string $ev, float $line, ?string $version = null) use ($db, $pid): ?array {
    $q = $db->prepare('SELECT * FROM predictions WHERE player_id = ? AND event_id = ? AND line = ? AND model_version = ?');
    $q->execute([$pid, $ev, $line, $version ?? PP_MODEL_VERSION]);
    return $q->fetch(PDO::FETCH_ASSOC) ?: null;
};
try {
    $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position, is_tracked, next_opponent, next_game_at, next_event_id) VALUES (?, 'NBA', 'T', 'C', 'T C', 'SAS', 'C', 1, 'CLE', ?, ?)")
        ->execute([$pid, $at($now + 7200), $ev]);
    $g = $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, 'San Antonio Spurs', 'Cleveland Cavaliers', 'SAS', 'CLE', ?, 'upcoming')");
    $g->execute([$ev, $at($now + 7200)]);
    $g->execute([$evStarted, $at($now - 1800)]);
    $lg = $db->prepare("INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, reb, source) VALUES (?, 'NBA', 2026, ?, 'SAS', 'CLE', 'C', ?, 'propline')");
    foreach (array_slice($values, 0, 20) as $i => $v) {
        $lg->execute([$pid, gmdate('Y-m-d', $now - ($i + 1) * 2 * 86400), $v]);
    }
    $quote = $db->prepare("INSERT INTO prop_odds_current (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at) VALUES (?, 'reb', ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE line = VALUES(line), over_odds = VALUES(over_odds), under_odds = VALUES(under_odds), captured_at = VALUES(captured_at)");
    $quote->execute([$pid, 'pinnacle', $ev, $at($now + 7200), 6.5, -125, 105, $at($now - 60)]);
    $quote->execute([$pid, 'fanduel', $ev, $at($now + 7200), 6.5, -110, -110, $at($now - 60)]);

    $repo = new MysqlRepository($db);
    $P = new Predictions($db);
    $c1 = $P->capture($repo, $now);
    $first = $fetch($ev, 6.5);
    $check('db: capture stores a prediction for the upcoming prop', $first !== null && $c1['inserted'] >= 1);
    $check('db: stored probability matches the pure computation', $near((float) $first['prob_over'], $r['prob_over']));

    // Price moves and a new box score arrives: the stored prediction must not change.
    $quote->execute([$pid, 'pinnacle', $ev, $at($now + 7200), 6.5, -160, 135, $at($now + 30)]);
    $lg->execute([$pid, gmdate('Y-m-d', $now - 86400), 15]);
    $c2 = $P->capture($repo, $now + 900);
    $again = $fetch($ev, 6.5);
    $check('db: a later capture keeps the first prediction (insert-only)', $again == $first && $c2['kept'] >= 1);
    $check('db: inputs still hash to the stored digest (unaltered)', hash('sha256', $again['inputs']) === $again['inputs_sha256']);

    // The line moves: a new row for the new line; the old one stays.
    $quote->execute([$pid, 'pinnacle', $ev, $at($now + 7200), 7.5, 110, -130, $at($now + 60)]);
    $quote->execute([$pid, 'fanduel', $ev, $at($now + 7200), 7.5, 115, -140, $at($now + 60)]);
    $P->capture($repo, $now + 1800);
    $check('db: a new line is a new prediction; the old line\'s is unchanged', $fetch($ev, 7.5) !== null && $fetch($ev, 6.5) == $first);

    // A different model version never overwrites: it is a separate row.
    $other = $first;
    unset($other['id']);
    $other['model_version'] = 'pp-test-v0';
    $other['prob_over'] = '0.123456';
    Predictions::insert($db, $other);
    $check('db: another model version is stored alongside, never replacing', $fetch($ev, 6.5) == $first && (float) $fetch($ev, 6.5, 'pp-test-v0')['prob_over'] === 0.123456);
    $check('db: re-inserting the same key is ignored', Predictions::insert($db, $other) === false);

    // A started game is never captured.
    $db->prepare("INSERT INTO prop_odds_current (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at) VALUES (?, 'pts', 'fanduel', ?, ?, 20.5, -110, -110, ?)")
        ->execute([$pid, $evStarted, $at($now - 1800), $at($now - 1900)]);
    $P->capture($repo, $now);
    $q = $db->prepare('SELECT COUNT(*) FROM predictions WHERE event_id = ?');
    $q->execute([$evStarted]);
    $check('db: no prediction is captured for a started game', (int) $q->fetchColumn() === 0);

    // Parlay legs link to the prediction frozen before they were saved.
    $A = new Parlays($db, "$tag:owner", null, false, fn () => $now + 2000);
    $leg = ['playerId' => $pid, 'playerName' => 'x', 'sport' => 'NBA', 'team' => 'SAS', 'market' => 'reb', 'side' => 'under', 'line' => 6.5, 'odds' => -110, 'book' => 'fanduel', 'eventId' => $ev, 'startsAt' => gmdate(DATE_ATOM, $now + 7200)];
    $id = $A->apply(['action' => 'create', 'name' => 'P', 'legs' => [$leg]])['id'];
    $shown = null;
    foreach ($A->list(false)['parlays'] as $p) {
        if ($p['id'] === $id) {
            $shown = $p['legs'][0];
        }
    }
    $check('db: a parlay leg links to its original prediction', $shown !== null && $shown['predictionId'] === (int) $first['id']);
    $check('db: the leg shows the frozen probability for its own side', $near($shown['prediction']['probability'] ?? null, (float) $first['prob_under']) && $shown['prediction']['modelVersion'] === PP_MODEL_VERSION);
    $custom = $leg + ['custom' => true];
    $custom['market'] = 'reb';
    $custom['line'] = 9;
    $custom['side'] = 'over';
    $cid = $A->apply(['action' => 'create', 'name' => 'C', 'legs' => [$custom]])['id'];
    $cl = null;
    foreach ($A->list(false)['parlays'] as $p) {
        if ($p['id'] === $cid) {
            $cl = $p['legs'][0];
        }
    }
    $check('db: a custom threshold has no prediction (never made up afterwards)', $cl !== null && $cl['predictionId'] === null);
    $B = new Parlays($db, "$tag:early", null, false, fn () => $now - 600);
    $bid = $B->apply(['action' => 'create', 'name' => 'E', 'legs' => [$leg]])['id'];
    $bl = $B->list(false)['parlays'][0]['legs'][0];
    $check('db: a leg saved before any capture is not linked to a later prediction', $bl['predictionId'] === null);
} finally {
    $db->prepare('DELETE l FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id WHERE p.owner LIKE ?')->execute(["$tag:%"]);
    $db->prepare('DELETE FROM parlays WHERE owner LIKE ?')->execute(["$tag:%"]);
    // Test-only cleanup of throwaway rows (the application itself never deletes predictions).
    $db->prepare('DELETE FROM predictions WHERE player_id = ?')->execute([$pid]);
    $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pid]);
    $db->prepare("DELETE FROM games WHERE sport = 'NBA' AND event_id IN (?, ?)")->execute([$ev, $evStarted]);
}

echo "\nprediction database tests: " . ($ran - $pure) . " ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
