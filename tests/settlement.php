<?php
/**
 * U1 scheduled settlement (Parlays::settleAll, the cron job) against a database:
 * delayed settlement without anyone opening the app, the verified game-log fallback, missing box
 * scores, doubleheaders, manual results, and PropLine quota exhaustion.
 *
 *   php tests/settlement.php    (needs PP_DB_*; CI sets PP_REQUIRE_DB_TESTS=1)
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
putenv('PP_PROPLINE_API_KEY=');   // never call PropLine from a test
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/parlays.php';
require_once __DIR__ . '/../api/lib/live.php';
require_once __DIR__ . '/../api/lib/jobs.php';
require_once __DIR__ . '/../api/lib/backtest.php';

$fails = 0;
$ran = 0;
$check = function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};
try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
} catch (Throwable $e) {
    $db = null;
}
if ($db === null) {
    echo "SKIPPED settlement database tests: no database\n";
    exit(getenv('PP_REQUIRE_DB_TESTS') === '1' ? 1 : 0);
}

$tag = 'st' . bin2hex(random_bytes(3));
$owner = $tag . ':owner';
$now = time();
$at = fn (int $t) => gmdate('Y-m-d H:i:s', $t);
$events = [];
$players = [];

$player = function (string $k, string $sport, string $team) use ($db, $tag, &$players): string {
    $id = "$tag-$k";
    $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position) VALUES (?, ?, 'T', ?, ?, ?, 'F')")
        ->execute([$id, $sport, $k, "T $k", $team]);
    $players[] = $id;
    return $id;
};
$game = function (string $sport, string $ev, string $home, string $away, int $start, string $status = 'final') use ($db, $at, &$events): void {
    $db->prepare('INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        ->execute([$sport, $ev, $home, $away, $home, $away, $at($start), $status]);
    $events[] = [$sport, $ev];
};
$box = function (string $sport, string $ev, string $status, array $playersStats) use ($db, $at, $now): void {
    $db->prepare('INSERT INTO live_event_stats (sport, event_id, status, players, fetched_at) VALUES (?, ?, ?, ?, ?)')
        ->execute([$sport, $ev, $status, json_encode($playersStats), $at($now - 3600)]);
};
$log = function (string $pid, string $sport, string $date, string $team, string $opp, array $stats) use ($db): void {
    $cols = array_keys($stats);
    $db->prepare('INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, source, ' . implode(', ', $cols) . ')
        VALUES (?, ?, 2026, ?, ?, ?, \'F\', \'propline\'' . str_repeat(', ?', count($cols)) . ')')
        ->execute([$pid, $sport, $date, $team, $opp, ...array_values($stats)]);
};
$parlay = function (array $legs) use ($db, $owner, $at, $now): int {
    $db->prepare("INSERT INTO parlays (owner, name, status, legs_total, created_at, updated_at) VALUES (?, 'T', 'pending', ?, ?, ?)")
        ->execute([$owner, count($legs), $at($now - 5 * 86400), $at($now - 5 * 86400)]);
    $id = (int) $db->lastInsertId();
    foreach ($legs as $l) {
        $db->prepare('INSERT INTO parlay_legs (parlay_id, player_id, player_name, sport, market, side, line, event_id, starts_at, result, result_source, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$id, $l['pid'], 'T', $l['sport'], $l['market'], $l['side'], $l['line'], $l['ev'], $at($l['start']), $l['result'] ?? 'pending', $l['source'] ?? null, $at($now - 5 * 86400)]);
    }
    return $id;
};
$legs = function (int $pid) use ($db): array {
    $q = $db->prepare('SELECT * FROM parlay_legs WHERE parlay_id = ? ORDER BY id');
    $q->execute([$pid]);
    return $q->fetchAll(PDO::FETCH_ASSOC);
};
$status = function (int $pid) use ($db): string {
    $q = $db->prepare('SELECT status FROM parlays WHERE id = ?');
    $q->execute([$pid]);
    return (string) $q->fetchColumn();
};

try {
    $live = new LiveStats($db, $http = new HttpClient());

    // 1. Delayed settlement: game ended two days ago, box score cached, nobody opened the app.
    $a1 = $player('a1', 'NBA', 'SAS');
    $a2 = $player('a2', 'NBA', 'SAS');
    $ev1 = "{$tag}e1";
    $game('NBA', $ev1, 'SAS', 'CLE', $now - 2 * 86400);
    $box('NBA', $ev1, 'final', [$a1 => ['pts' => 31], $a2 => ['reb' => 4]]);
    $p1 = $parlay([
        ['pid' => $a1, 'sport' => 'NBA', 'market' => 'pts', 'side' => 'over', 'line' => 24.5, 'ev' => $ev1, 'start' => $now - 2 * 86400],
        ['pid' => $a2, 'sport' => 'NBA', 'market' => 'reb', 'side' => 'under', 'line' => 6.5, 'ev' => $ev1, 'start' => $now - 2 * 86400],
    ]);
    $r = Parlays::settleAll($db, $live, $now);
    $l1 = $legs($p1);
    $check('settle: cron settles a parlay two days late without the owner opening the app', $status($p1) === 'won' && $l1[0]['result'] === 'won' && $l1[1]['result'] === 'won');
    $check('settle: results marked auto from the box score', $l1[0]['result_source'] === 'auto' && $l1[0]['settle_basis'] === 'box_score' && (float) $l1[0]['result_value'] === 31.0);
    $check('settle: no PropLine request made (API key absent)', $http->requests === 0);
    $again = Parlays::settleAll($db, $live, $now + 900);
    $check('settle: running again changes nothing (idempotent)', $legs($p1)[0]['settled_at'] === $l1[0]['settled_at']);

    // 2. Box score never arrived; verified game log (date + both teams) settles it after 6 h.
    $b1 = $player('b1', 'NHL', 'BOS');
    $ev2 = "{$tag}e2";
    $start2 = strtotime('-3 days 23:30 UTC', $now);   // 18:30 ET: the game log is dated the ET day
    $game('NHL', $ev2, 'BOS', 'TOR', $start2);
    $log($b1, 'NHL', Backtest::localDate('NHL', $at($start2)), 'BOS', 'TOR', ['sog' => 5]);
    $p2 = $parlay([['pid' => $b1, 'sport' => 'NHL', 'market' => 'sog', 'side' => 'over', 'line' => 3.5, 'ev' => $ev2, 'start' => $start2]]);
    Parlays::settleAll($db, $live, $now);
    $l2 = $legs($p2)[0];
    $check('settle: missing box score → verified game log settles the leg', $l2['result'] === 'won' && $l2['settle_basis'] === 'game_log' && $status($p2) === 'won');

    // 3. Game log from the wrong game (different opponent that day) never settles.
    $c1 = $player('c1', 'NHL', 'NYR');
    $ev3 = "{$tag}e3";
    $game('NHL', $ev3, 'NYR', 'PHI', $start2);
    $log($c1, 'NHL', Backtest::localDate('NHL', $at($start2)), 'NYR', 'NJD', ['sog' => 1]);
    $p3 = $parlay([['pid' => $c1, 'sport' => 'NHL', 'market' => 'sog', 'side' => 'under', 'line' => 2.5, 'ev' => $ev3, 'start' => $start2]]);
    Parlays::settleAll($db, $live, $now);
    $check('settle: a game log that does not match both teams is not used', $legs($p3)[0]['result'] === 'pending');

    // 4. Doubleheader: two games that day for the team → the single dated log is ambiguous.
    $d1 = $player('d1', 'MLB', 'NYY');
    $ev4 = "{$tag}e4";
    $ev4b = "{$tag}e4b";
    $start4 = strtotime('-2 days 17:10 UTC', $now);
    $game('MLB', $ev4, 'NYY', 'BOS', $start4);
    $game('MLB', $ev4b, 'NYY', 'BOS', $start4 + 4 * 3600);
    $log($d1, 'MLB', Backtest::localDate('MLB', $at($start4)), 'NYY', 'BOS', ['hits' => 2]);
    $p4 = $parlay([['pid' => $d1, 'sport' => 'MLB', 'market' => 'hits', 'side' => 'over', 'line' => 0.5, 'ev' => $ev4, 'start' => $start4]]);
    Parlays::settleAll($db, $live, $now);
    $check('settle: doubleheader game log is not used to settle', $legs($p4)[0]['result'] === 'pending');

    // 5. No box score, no log, 3 days later: stays pending, flagged awaiting_box_score, never voided.
    $check('settle: no evidence after 24 h → pending + awaiting_box_score (not void)', $legs($p3)[0]['settle_note'] === 'awaiting_box_score' && $legs($p3)[0]['result'] === 'pending');
    $r = Parlays::settleAll($db, $live, $now);
    $check('settle: the run reports legs awaiting a box score', $r['missing'] >= 2);

    // 6. Under 6 h after the start a game log is not trusted yet (box score may still come).
    $e1 = $player('e1', 'NBA', 'LAL');
    $ev6 = "{$tag}e6";
    $start6 = $now - 3 * 3600;
    $game('NBA', $ev6, 'LAL', 'GSW', $start6, 'in_progress');
    $log($e1, 'NBA', Backtest::localDate('NBA', $at($start6)), 'LAL', 'GSW', ['ast' => 9]);
    $p6 = $parlay([['pid' => $e1, 'sport' => 'NBA', 'market' => 'ast', 'side' => 'over', 'line' => 7.5, 'ev' => $ev6, 'start' => $start6]]);
    Parlays::settleAll($db, $live, $now);
    $check('settle: game log not used within 6 h of the start', $legs($p6)[0]['result'] === 'pending' && $legs($p6)[0]['settle_note'] === null);

    // 7. A manual result is never overwritten; upcoming legs untouched.
    $f1 = $player('f1', 'NBA', 'SAS');
    $p7 = $parlay([
        ['pid' => $f1, 'sport' => 'NBA', 'market' => 'pts', 'side' => 'over', 'line' => 40.5, 'ev' => $ev1, 'start' => $now - 2 * 86400, 'result' => 'won', 'source' => 'manual'],
        ['pid' => $a1, 'sport' => 'NBA', 'market' => 'ast', 'side' => 'over', 'line' => 4.5, 'ev' => "{$tag}future", 'start' => $now + 86400],
    ]);
    Parlays::settleAll($db, $live, $now);
    $l7 = $legs($p7);
    $check('settle: manual result kept', $l7[0]['result'] === 'won' && $l7[0]['result_source'] === 'manual');
    $check('settle: a future game is not touched', $l7[1]['result'] === 'pending' && $l7[1]['settle_note'] === null);

    // 8. Quota exhaustion: PropLine reports too few requests left → no live reads, legs wait,
    //    the job records a quota event for the alerts; the game-log fallback still works.
    $db->prepare('INSERT INTO live_event_stats (sport, event_id, status, quota_left, fetched_at) VALUES (\'NBA\', ?, \'\', 10, ?)')
        ->execute(["{$tag}quota", $at(time() + 60)]);
    $events[] = ['NBA', "{$tag}quota"];
    $check('settle: quota guard reports exhaustion', !$live->quotaOk());
    $g1 = $player('g1', 'NBA', 'MIA');
    $ev8 = "{$tag}e8";
    $game('NBA', $ev8, 'MIA', 'ORL', $now - 2 * 3600, 'in_progress');
    $p8 = $parlay([['pid' => $g1, 'sport' => 'NBA', 'market' => 'pts', 'side' => 'over', 'line' => 19.5, 'ev' => $ev8, 'start' => $now - 2 * 3600]]);
    $before = pp_ops_count($db, 'settle_quota', 3600);
    $jobs = pp_run_jobs($db, new SyncLogger(true), ['settle-parlays' => pp_default_jobs()['settle-parlays']]);
    $check('settle: job reports the quota reserve', $jobs['settle-parlays']['ok'] && str_contains($jobs['settle-parlays']['summary'], 'quota'));
    $check('settle: quota exhaustion recorded for the alerts', pp_ops_count($db, 'settle_quota', 3600) === $before + 1);
    $check('settle: leg stays pending under quota exhaustion (not voided)', $legs($p8)[0]['result'] === 'pending');

    // 9. The parlay API shows why a leg waits.
    $list = (new Parlays($db, $owner))->list(false);
    $shown = null;
    foreach ($list['parlays'] as $p) {
        if ($p['id'] === $p3) {
            $shown = $p['legs'][0];
        }
    }
    $check('settle: API exposes settleNote for the app', ($shown['settleNote'] ?? null) === 'awaiting_box_score');
} finally {
    $db->prepare('DELETE l FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id WHERE p.owner = ?')->execute([$owner]);
    $db->prepare('DELETE FROM parlays WHERE owner = ?')->execute([$owner]);
    foreach ($events as [$sp, $ev]) {
        $db->prepare('DELETE FROM games WHERE sport = ? AND event_id = ?')->execute([$sp, $ev]);
        $db->prepare('DELETE FROM live_event_stats WHERE sport = ? AND event_id = ?')->execute([$sp, $ev]);
    }
    foreach ($players as $id) {
        $db->prepare('DELETE FROM players WHERE id = ?')->execute([$id]);
    }
    $db->prepare("DELETE FROM ops_events WHERE kind = 'settle_quota'")->execute();
    $db->prepare("DELETE FROM ops_state WHERE k = 'settle:last'")->execute();
}

echo "\nsettlement database tests: $ran ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
