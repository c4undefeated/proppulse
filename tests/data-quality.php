<?php
/**
 * Data reliability: the per-prop quote filter, the props the API serves, and (with a database)
 * every audit check on seeded bad data.
 *
 *   php tests/data-quality.php                               pure tests
 *   PP_DB_HOST=… PP_DB_NAME=… … php tests/data-quality.php   + database tests (throwaway rows, cleaned up)
 *   PP_REQUIRE_DB_TESTS=1                                    fail instead of skipping without a database
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
require __DIR__ . '/../api/lib/bootstrap.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

// ------------------------------------------------------------------------------ quote filter
$q = fn ($book, $at, $o = -110, $u = -110) => ['book' => $book, 'captured_at' => $at, 'over' => $o, 'under' => $u, 'line' => 5.5];
$f = pp_quote_filter([$q('fanduel', '2026-12-17 12:00:00'), $q('draftkings', '2026-12-17 11:50:00'), $q('betmgm', '2026-12-17 05:00:00')], 90);
$check('quote filter: a book 7 h behind the others has pulled the prop → dropped', array_column($f['kept'], 'book') === ['fanduel', 'draftkings'] && $f['pulled'] === ['betmgm']);
$f = pp_quote_filter([$q('fanduel', '2026-12-17 12:00:00', 0, -110), $q('draftkings', '2026-12-17 12:00:00', -110, 50)], 90);
$check('quote filter: a missing side or impossible price is invalid → dropped', $f['kept'] === [] && $f['invalid'] === ['fanduel', 'draftkings']);
$f = pp_quote_filter([$q('fanduel', '2026-12-17 06:00:00')], 90);
$check('quote filter: a lone old quote is kept (the prop itself is flagged stale by its age)', count($f['kept']) === 1 && $f['pulled'] === []);
$check('valid american odds', pp_valid_american(-110) && pp_valid_american(250) && !pp_valid_american(0) && !pp_valid_american(-99) && !pp_valid_american(null));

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
    echo "\nSKIPPED database tests (audit checks, props served by the API): {$skip}\n";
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
    $tag = 'dq' . bin2hex(random_bytes(3));
    $S = 'NHL'; // seeded data lives in one league
    $now = time();
    $ts = fn (int $off) => gmdate('Y-m-d H:i:s', $now + $off);
    $pl = fn (string $id) => $tag . '-' . $id;
    $ev = fn (string $id) => $tag . $id;
    $syncIds = [];
    try {
        $ins = $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position, is_tracked) VALUES (?, ?, 'T', ?, ?, ?, 'C', 1)");
        foreach (['ok' => 'BOS', 'stale' => 'BOS', 'moved' => 'TOR', 'nolog' => 'BOS', 'gap' => 'BOS', 'hole' => 'NYR'] as $id => $team) {
            $ins->execute([$pl($id), $S, $id, "{$tag} {$id}", $team]);
        }
        $g = $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES (?, ?, 'Boston Bruins', 'Montreal Canadiens', 'BOS', 'MTL', ?, ?)");
        $g->execute([$S, $ev('up'), $ts(5 * 3600), 'upcoming']);
        $g->execute([$S, $ev('fin'), $ts(-2 * 86400), 'final']);
        // NYR played 2 days ago and nobody on NYR has a box score for it: a real sync gap.
        $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES (?, ?, 'New York Rangers', 'Philadelphia Flyers', 'NYR', 'PHI', ?, 'final')")
            ->execute([$S, $ev('nyr'), $ts(-2 * 86400)]);
        $c = $db->prepare('INSERT INTO prop_odds_current (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at, source) VALUES (?,?,?,?,?,?,?,?,?,\'test\')');
        // Healthy prop with one pulled book and one invalid quote.
        $c->execute([$pl('ok'), 'sog', 'fanduel', $ev('up'), $ts(5 * 3600), 2.5, -120, 100, $ts(-300)]);
        $c->execute([$pl('ok'), 'sog', 'pinnacle', $ev('up'), $ts(5 * 3600), 2.5, -115, -105, $ts(-300)]);
        $c->execute([$pl('ok'), 'sog', 'betmgm', $ev('up'), $ts(5 * 3600), 3.5, +200, -260, $ts(-7 * 3600)]);
        $c->execute([$pl('ok'), 'sog', 'draftkings', $ev('up'), $ts(5 * 3600), 2.5, 0, -110, $ts(-300)]);
        // Prop whose only quote is 4 h old.
        $c->execute([$pl('stale'), 'sog', 'fanduel', $ev('up'), $ts(5 * 3600), 2.5, -110, -110, $ts(-4 * 3600)]);
        // A TOR player priced for BOS vs MTL.
        $c->execute([$pl('moved'), 'sog', 'fanduel', $ev('up'), $ts(5 * 3600), 2.5, -110, -110, $ts(-300)]);
        // No game logs at all; a prop for an event not in the schedule.
        $c->execute([$pl('nolog'), 'sog', 'fanduel', $ev('ghost'), $ts(6 * 3600), 1.5, -110, -110, $ts(-300)]);
        // Team played 2 days ago; his last box score is 6 days old.
        $c->execute([$pl('gap'), 'sog', 'fanduel', $ev('up'), $ts(5 * 3600), 2.5, -110, -110, $ts(-300)]);
        $c->execute([$pl('hole'), 'sog', 'fanduel', $ev('up'), $ts(5 * 3600), 2.5, -110, -110, $ts(-300)]);
        $lg = $db->prepare("INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, sog) VALUES (?, ?, 2026, ?, ?, 'MTL', 'C', 3)");
        $lg->execute([$pl('ok'), $S, gmdate('Y-m-d', $now - 2 * 86400), 'BOS']);
        $lg->execute([$pl('stale'), $S, gmdate('Y-m-d', $now - 2 * 86400), 'BOS']);
        $lg->execute([$pl('moved'), $S, gmdate('Y-m-d', $now - 2 * 86400), 'BOS']);
        $lg->execute([$pl('gap'), $S, gmdate('Y-m-d', $now - 6 * 86400), 'BOS']);
        $lg->execute([$pl('hole'), $S, gmdate('Y-m-d', $now - 6 * 86400), 'NYR']);
        // A long-running event can have far more history than the API should hydrate per request.
        // Preserve the true first line while serving only a bounded recent movement series.
        $movementInsert = $db->prepare('INSERT INTO line_movements (player_id, market, event_id, captured_at, line, over_odds, under_odds, book_count) VALUES (?, \'sog\', ?, ?, ?, -110, -110, 2)');
        for ($i = 0; $i < 80; $i++) {
            $movementInsert->execute([$pl('ok'), $ev('up'), $ts(-7200 + $i * 60), 2.5 + ($i === 0 ? 0 : ($i % 2) * 0.5)]);
        }
        // Syncs: last odds run failed long ago; a logs run stuck; quota nearly gone today.
        $sr = $db->prepare('INSERT INTO sync_runs (started_at, finished_at, sport, provider, status, quota_remaining, message) VALUES (?,?,?,?,?,?,?)');
        $sr->execute([$ts(-5 * 3600), $ts(-5 * 3600 + 30), $S, 'propline', 'error', null, 'HTTP 503 from PropLine']);
        $syncIds[] = (int) $db->lastInsertId();
        $sr->execute([$ts(-3600), null, $S, 'propline-logs', 'running', null, null]);
        $syncIds[] = (int) $db->lastInsertId();
        $sr->execute([$ts(-60), $ts(-30), $S, 'propline-injuries', 'ok', (int) PROPLINE_DAILY_RESERVE - 1, null]);
        $syncIds[] = (int) $db->lastInsertId();

        $a = (new DataQuality($db))->audit();
        $has = function (string $code, ?string $example = null) use ($a, $S): bool {
            foreach ($a['issues'] as $i) {
                if ($i['code'] === $code && ($i['sport'] === $S || $i['sport'] === null)) {
                    if ($example === null) {
                        return true;
                    }
                    foreach ($i['examples'] as $e) {
                        if (str_contains($e, $example)) {
                            return true;
                        }
                    }
                }
            }
            return false;
        };
        $check('audit: stale prop flagged with the player', $has('props_stale', "$tag stale"));
        $check('audit: pulled book quote reported', $has('book_quotes_pulled'));
        $check('audit: invalid price reported', $has('invalid_prices'));
        $check('audit: player listed against a game his team is not in', $has('team_mismatch', "$tag moved (TOR)"));
        $check('audit: latest game log under another team (trade)', $has('log_team_differs', "$tag moved"));
        $check('audit: priced player with no game logs', $has('no_game_logs', "$tag nolog"));
        $check('audit: event priced but missing from the schedule', $has('props_without_game', $ev('ghost')));
        $check('audit: teammates have the box score but he has none → did not play (info, not a warning)', $has('did_not_play', "$tag gap") && !$has('missing_recent_logs', "$tag gap"));
        $check('audit: team game with no box score for anyone → missing box score', $has('box_scores_missing', 'NYR on '));
        $check('audit: player of that team → recent box scores missing', $has('missing_recent_logs', "$tag hole"));
        $hi = DataQuality::historyIncomplete($db, $S);
        $check('history-incomplete: sync gap flagged, did-not-play not flagged', isset($hi[$pl('hole')]) && !isset($hi[$pl('gap')]) && !isset($hi[$pl('ok')]));
        $served = [];
        foreach ((new MysqlRepository($db))->props($S) as $pr) {
            $served[$pr['playerId']] = $pr['warnings'];
        }
        $check('props: history-incomplete warning served for the gap player only', in_array('history-incomplete', $served[$pl('hole')] ?? [], true) && !in_array('history-incomplete', $served[$pl('gap')] ?? [], true));
        $check('audit: failed last sync', $has('sync_error'));
        $check('audit: a sync that never finished', $has('sync_stuck'));
        $check('audit: odds sync overdue while games are upcoming', $has('sync_overdue'));
        $check('audit: PropLine quota used up', $has('quota_exhausted'));
        $check('audit: overall level is error', $a['level'] === 'error');
        $pub = DataQuality::publicSummary($a);
        $check('public summary: codes and counts only (no player names, no sync messages, no info items)',
            !str_contains(json_encode($pub), $tag) && !str_contains(json_encode($pub), 'HTTP 503') && !in_array('info', array_column($pub['issues'], 'severity'), true) && count($pub['issues']) > 0);

        // What the API serves for these props.
        $props = [];
        foreach ((new MysqlRepository($db))->props($S) as $p) {
            $props[$p['playerId']] = $p;
        }
        $ok = $props[$pl('ok')] ?? null;
        $check('props: pulled and invalid quotes never reach the app', $ok && array_column($ok['books'], 'book') === ['fanduel', 'pinnacle'] && in_array('betmgm', $ok['pulledBooks'], true) && in_array('draftkings', $ok['pulledBooks'], true));
        $check('props: the pulled book (+200 at 3.5) cannot set the best price or the line', $ok && $ok['line'] === 2.5 && max(array_column($ok['books'], 'over')) === -115);
        $check('props: team mismatch is flagged on the prop', ($props[$pl('moved')]['warnings'] ?? []) === ['team-mismatch'] && ($ok['warnings'] ?? null) === []);
        $check('props: a stale-only prop is still served, with its old capture time (the app labels it stale)', isset($props[$pl('stale')]) && strtotime($props[$pl('stale')]['updatedAt']) < $now - 3 * 3600);
        $check('props: movement history is bounded to 32 points per prop', $ok && count($ok['movement']) === 32);
        $check('props: movement history retains the true opening line', $ok && $ok['openLine'] === 2.5);
    } finally {
        foreach (['ok', 'stale', 'moved', 'nolog', 'gap', 'hole'] as $id) {
            $db->prepare('DELETE FROM prop_odds_current WHERE player_id = ?')->execute([$pl($id)]);
            $db->prepare('DELETE FROM line_movements WHERE player_id = ?')->execute([$pl($id)]);
            $db->prepare('DELETE FROM player_game_logs WHERE player_id = ?')->execute([$pl($id)]);
            $db->prepare('DELETE FROM players WHERE id = ?')->execute([$pl($id)]);
        }
        $db->prepare('DELETE FROM games WHERE sport = ? AND event_id IN (?, ?, ?)')->execute([$S, $ev('up'), $ev('fin'), $ev('nyr')]);
        foreach ($syncIds as $id) {
            $db->prepare('DELETE FROM sync_runs WHERE id = ?')->execute([$id]);
        }
    }
}

echo $db !== null ? "\ndatabase tests: {$dbChecks} ran\n" : "\ndatabase tests: 0 ran (skipped)\n";
echo $fails ? "\n$fails FAILED\n" : ($db !== null ? "\nall passed\n" : "\nall pure tests passed (database tests skipped)\n");
exit($fails ? 1 : 0);
