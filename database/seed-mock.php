<?php
/**
 * Load the PropPulse demo dataset into MySQL so you can flip USE_MOCK_DATA = false and see the
 * exact same app running off the database (useful to verify your 20i DB before wiring APIs).
 *
 *   php database/seed-mock.php [--file=path/to/mock-data.json] [--reset]
 *
 * --reset  deletes previously seeded demo rows first (source = 'mock'), leaving synced data alone.
 *
 * Odds/line-movement timestamps are shifted so the demo slate is always "upcoming" relative to now.
 */
declare(strict_types=1);

if (PHP_SAPI !== 'cli') {
    http_response_code(403);
    exit("CLI only\n");
}

// Works from the repo (database/) and from the deployed copy (public_html/api/database/).
foreach ([__DIR__ . '/../api/lib/bootstrap.php', __DIR__ . '/../lib/bootstrap.php'] as $candidate) {
    if (is_file($candidate)) {
        require $candidate;
        break;
    }
}
if (!function_exists('pp_db')) {
    fwrite(STDERR, "Could not locate api/lib/bootstrap.php\n");
    exit(1);
}

$opts = getopt('', ['file::', 'reset']) ?: [];
$file = $opts['file'] ?? null;
if ($file === null) {
    foreach ([__DIR__ . '/../dist/api/data/mock-data.json', __DIR__ . '/../api/data/mock-data.json', __DIR__ . '/../data/mock-data.json'] as $f) {
        if (is_file($f)) {
            $file = $f;
            break;
        }
    }
}
if (!$file || !is_file($file)) {
    fwrite(STDERR, "mock-data.json not found — run `npm run build` first or pass --file=\n");
    exit(1);
}

$data = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
$db = pp_db();
echo "Seeding from $file\n";

$db->beginTransaction();
try {
    if (isset($opts['reset'])) {
        $ids = array_column($data['players'], 'id');
        $in = implode(',', array_fill(0, count($ids), '?'));
        foreach (['correlated_pairs' => "a_player_id IN ($in)", 'prop_odds_snapshots' => "source = 'mock' AND player_id IN ($in)",
                  'line_movements' => "event_id LIKE 'mock-%' AND player_id IN ($in)", 'player_game_logs' => "source = 'mock' AND player_id IN ($in)",
                  'player_splits' => "player_id IN ($in)"] as $table => $where) {
            $db->prepare("DELETE FROM $table WHERE $where")->execute($ids);
        }
        $db->exec("DELETE FROM team_defense_rankings WHERE allowed_per_game IS NULL");
        echo "  reset previous demo rows\n";
    }

    // ------------------------------------------------------------------ players + splits
    $playerStmt = $db->prepare(
        'INSERT INTO players (id, sport, first_name, last_name, full_name, team, team_name, position, jersey, height, weight, status,
                              team_color, team_color_alt, markets, is_tracked, sort_order, odds_api_name, next_opponent, next_home, next_game_at,
                              next_opponent_name, next_event)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE first_name = VALUES(first_name), last_name = VALUES(last_name), full_name = VALUES(full_name),
           team = VALUES(team), team_name = VALUES(team_name), position = VALUES(position), jersey = VALUES(jersey), height = VALUES(height),
           weight = VALUES(weight), status = VALUES(status), team_color = VALUES(team_color), team_color_alt = VALUES(team_color_alt),
           markets = VALUES(markets), is_tracked = 1, sort_order = VALUES(sort_order), next_opponent = VALUES(next_opponent),
           next_home = VALUES(next_home), next_game_at = VALUES(next_game_at), next_opponent_name = VALUES(next_opponent_name),
           next_event = VALUES(next_event)'
    );
    $splitStmt = $db->prepare(
        'INSERT INTO player_splits (player_id, split_id, label, kind, teammate_player_id, sort_order) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), kind = VALUES(kind), teammate_player_id = VALUES(teammate_player_id), sort_order = VALUES(sort_order)'
    );

    // Shift every demo timestamp by whole days so the slate stays upcoming relative to today
    // while kickoff times keep their real-world clock values (7:00 PM stays 7:00 PM).
    $shift = max(0, (int) floor((time() - strtotime($data['generatedAt'])) / 86400) * 86400);
    $utc = fn (string $iso) => gmdate('Y-m-d H:i:s', strtotime($iso) + $shift);
    // Capture timestamps (odds snapshots, line movement) must never be in the future.
    $capShift = min(0, time() - (strtotime($data['generatedAt']) + $shift));
    $cap = fn (string $iso) => gmdate('Y-m-d H:i:s', strtotime($iso) + $shift + $capShift);

    $sportOf = [];
    $posOf = [];
    $teamOf = [];
    foreach ($data['players'] as $i => $p) {
        $sportOf[$p['id']] = $p['sport'];
        $posOf[$p['id']] = $p['position'];
        $teamOf[$p['id']] = $p['team'];
        $playerStmt->execute([
            $p['id'], $p['sport'], $p['firstName'], $p['lastName'], $p['name'], $p['team'], $p['teamName'], $p['position'], $p['jersey'],
            $p['height'], $p['weight'], $p['status'], $p['teamColor'], $p['teamColorAlt'], implode(',', $p['markets']), $i,
            $p['name'], $p['nextGame']['opponent'], $p['nextGame']['home'] ? 1 : 0, $utc($p['nextGame']['startsAt']),
            $p['nextGame']['opponentName'] ?? null, $p['nextGame']['event'] ?? null,
        ]);
    }
    // Splits after all players exist (teammate FK-free but keeps order tidy)
    foreach ($data['players'] as $p) {
        foreach ($p['splits'] as $j => $s) {
            $splitStmt->execute([$p['id'], $s['id'], $s['label'], $s['kind'], $s['teammateId'] ?? null, $j]);
        }
    }
    echo '  players: ' . count($data['players']) . "\n";

    // ------------------------------------------------------------------ game logs
    $cols = PP_STAT_COLUMNS;
    $logStmt = $db->prepare(
        'INSERT INTO player_game_logs (player_id, sport, season, game_date, team, opponent, position, is_home, result, minutes, snaps, snap_pct, '
        . implode(', ', $cols) . ', opp_key_def_out, absences, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ' . implode(', ', array_fill(0, count($cols), '?')) . ", ?, ?, 'mock')
         ON DUPLICATE KEY UPDATE result = VALUES(result), absences = VALUES(absences), opp_key_def_out = VALUES(opp_key_def_out)"
    );
    foreach ($data['logs'] as $l) {
        $vals = array_map(fn ($c) => $l['stats'][$c] ?? null, $cols);
        $logStmt->execute(array_merge(
            [$l['playerId'], $sportOf[$l['playerId']], $l['season'], $l['date'], $teamOf[$l['playerId']], $l['opponent'], $posOf[$l['playerId']],
             $l['home'] ? 1 : 0, $l['result'], $l['minutes'], $l['snaps'], $l['snapPct']],
            $vals,
            [in_array('wo-keydef', $l['absences'], true) ? 1 : 0, implode(',', $l['absences'])]
        ));
    }
    echo '  game logs: ' . count($data['logs']) . "\n";

    // ------------------------------------------------------------------ defense rankings
    $seasons = [];
    foreach ($data['logs'] as $l) {
        $s = $sportOf[$l['playerId']];
        $seasons[$s] = max($seasons[$s] ?? 0, (int) $l['season']);
    }
    $defStmt = $db->prepare(
        'INSERT INTO team_defense_rankings (sport, season, team, position, stat, rank_value) VALUES (?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE rank_value = VALUES(rank_value)'
    );
    $n = 0;
    foreach ($data['defense'] as $d) {
        foreach ($d['ranks'] as $stat => $rank) {
            $defStmt->execute([$d['sport'], $seasons[$d['sport']] ?? (int) date('Y'), $d['team'], $d['position'], $stat, $rank]);
            $n++;
        }
    }
    echo "  defense rankings: $n\n";

    // ------------------------------------------------------------------ odds + movement
    $snapStmt = $db->prepare(
        "INSERT INTO prop_odds_snapshots (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at, source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'mock')
         ON DUPLICATE KEY UPDATE line = VALUES(line), over_odds = VALUES(over_odds), under_odds = VALUES(under_odds)"
    );
    $moveStmt = $db->prepare(
        'INSERT INTO line_movements (player_id, market, event_id, captured_at, line, over_odds, under_odds, book_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE line = VALUES(line), over_odds = VALUES(over_odds), under_odds = VALUES(under_odds)'
    );
    $playersById = array_column($data['players'], null, 'id');
    $snaps = 0;
    foreach ($data['props'] as $prop) {
        $p = $playersById[$prop['playerId']];
        $commence = $utc($p['nextGame']['startsAt']);
        $teams = [$p['team'], $p['nextGame']['opponent']];
        sort($teams);
        $eventId = 'mock-' . strtolower($p['sport'] . '-' . implode('-', $teams) . '-' . substr($p['nextGame']['startsAt'], 0, 10));
        $captured = $cap($prop['updatedAt']);
        foreach ($prop['books'] as $b) {
            $snapStmt->execute([$prop['playerId'], $prop['market'], $b['book'], $eventId, $commence, $b['line'], $b['over'], $b['under'], $captured]);
            $snaps++;
        }
        foreach ($prop['movement'] as $m) {
            $moveStmt->execute([$prop['playerId'], $prop['market'], $eventId, $cap($m['t']), $m['line'], $m['over'], $m['under'], count($prop['books'])]);
        }
    }
    echo "  odds snapshots: $snaps\n";

    // ------------------------------------------------------------------ correlations
    $pairStmt = $db->prepare(
        'INSERT INTO correlated_pairs (id, label, note, a_player_id, a_market, a_side, b_player_id, b_market, b_side, sort_order)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE label = VALUES(label), note = VALUES(note), a_player_id = VALUES(a_player_id), a_market = VALUES(a_market),
           a_side = VALUES(a_side), b_player_id = VALUES(b_player_id), b_market = VALUES(b_market), b_side = VALUES(b_side), sort_order = VALUES(sort_order)'
    );
    foreach ($data['correlations'] as $i => $c) {
        [$a, $b] = $c['legs'];
        $pairStmt->execute([$c['id'], $c['label'], $c['note'], $a['playerId'], $a['market'], $a['side'], $b['playerId'], $b['market'], $b['side'], $i]);
    }
    echo '  correlated pairs: ' . count($data['correlations']) . "\n";

    $db->commit();
    echo "Done. Set USE_MOCK_DATA = false in api/config.local.php to serve this from MySQL.\n";
} catch (Throwable $e) {
    $db->rollBack();
    fwrite(STDERR, 'Seed failed: ' . $e->getMessage() . "\n");
    exit(1);
}
