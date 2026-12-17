<?php
/**
 * Offline test of the PropLine response mapping (no network, no database).
 *   php tests/propline-parse.php
 * The fixture follows the event shape in PropLine's API reference and exercises the edge cases
 * the adapter must handle: alternate lines, milestone rungs, suspended outcomes, untracked books
 * and markets, live events, and YES-only / Yes-No anytime-TD outcomes.
 */
declare(strict_types=1);

require __DIR__ . '/../api/lib/bootstrap.php';
require __DIR__ . '/../api/lib/sync.php';
require_once __DIR__ . '/../api/lib/providers/propline-stats.php';
require_once __DIR__ . '/../api/lib/live.php';
require_once __DIR__ . '/../api/lib/analytics.php';

$fails = 0;
$check = function (string $label, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $label . "\n";
    $fails += $ok ? 0 : 1;
};
$find = fn (array $q, string $player, string $market, string $book) => array_values(array_filter(
    $q,
    fn ($r) => $r['player'] === $player && $r['market'] === $market && $r['book'] === $book
));

$json = json_decode((string) file_get_contents(__DIR__ . '/fixtures/propline/odds-nfl.json'), true, 512, JSON_THROW_ON_ERROR);
$q = PropLineProvider::parse('NFL', $json);

$chase = $find($q, "Ja'Marr Chase", 'rec_yds', 'fanduel');
$check('main line kept, alternate market ignored', count($chase) === 1 && $chase[0]['line'] === 86.5 && $chase[0]['over'] === -115 && $chase[0]['under'] === -105);
$check('event id + UTC commence', ($chase[0]['eventId'] ?? '') === '150791' && ($chase[0]['commence'] ?? '') === '2026-12-18 01:15:00');
$check('suspended side drops the pair', $find($q, 'Tee Higgins', 'rec_yds', 'fanduel') === []);
$burrow = $find($q, 'Joe Burrow', 'rush_yds', 'draftkings');
$check('most balanced point chosen when no line_type', count($burrow) === 1 && $burrow[0]['line'] === 8.5);
$check('unmapped market ignored', count(array_filter($q, fn ($r) => $r['player'] === 'Joe Burrow')) === 1);
$check('untracked book ignored', $find($q, "Ja'Marr Chase", 'rec_yds', 'bovada') === []);
$check('live event skipped', $find($q, 'Christian McCaffrey', 'rush_yds', 'pinnacle') === []);
$td = $find($q, "Ja'Marr Chase", 'tds', 'fanduel');
$check('YES-only anytime TD: line 0.5, No derived', count($td) === 1 && $td[0]['line'] === 0.5 && $td[0]['over'] === 110 && $td[0]['under'] < 0);
$td2 = $find($q, 'Tee Higgins', 'tds', 'fanduel');
$check('Yes/No anytime TD uses both quoted prices', count($td2) === 1 && $td2[0]['over'] === 190 && $td2[0]['under'] === -260);
$check('total quotes = 4', count($q) === 4);

$up = PropLineProvider::upcoming($json);
$check('upcoming events exclude live games', count($up) === 1 && $up[0]['home_team'] === 'Detroit Lions');

foreach ([['data' => $json], $json[0]] as $i => $wrapped) {
    $check("envelope variant $i accepted", count(PropLineProvider::parse('NFL', $wrapped)) > 0);
}
try {
    PropLineProvider::parse('NFL', ['detail' => ['error' => 'invalid_api_key']]);
    $check('unexpected shape throws', false);
} catch (RuntimeException $e) {
    $check('unexpected shape throws', str_contains($e->getMessage(), 'unexpected'));
}

// ---------------------------------------------------------------- player id + team (auto-tracking)
$ev = [[
    'id' => '9001', 'commence_time' => '2026-12-15T00:00:00Z', 'home_team' => 'Colorado Avalanche', 'away_team' => 'Utah Mammoth',
    'bookmakers' => [['key' => 'fanduel', 'markets' => [['key' => 'player_shots_on_goal', 'outcomes' => [
        ['name' => 'Over', 'description' => 'Cale Makar', 'price' => -120, 'point' => 2.5, 'player_id' => 'nhl:8480069', 'player_team' => 'Colorado'],
        ['name' => 'Under', 'description' => 'Cale Makar', 'price' => -110, 'point' => 2.5, 'player_id' => 'nhl:8480069', 'player_team' => 'Colorado'],
        ['name' => 'Over', 'description' => 'Clayton Keller', 'price' => 100, 'point' => 3.5, 'player_id' => null, 'player_team' => null],
        ['name' => 'Under', 'description' => 'Clayton Keller', 'price' => -130, 'point' => 3.5],
    ]]]]],
]];
$q2 = PropLineProvider::parse('NHL', $ev);
$makar = array_values(array_filter($q2, fn ($r) => $r['player'] === 'Cale Makar'))[0] ?? [];
$keller = array_values(array_filter($q2, fn ($r) => $r['player'] === 'Clayton Keller'))[0] ?? [];
$check('player id carried from the outcome', ($makar['plId'] ?? null) === 'nhl:8480069');
$check('city-only team resolved against the event', ($makar['plTeam'] ?? null) === 'Colorado Avalanche' && pp_team_abbr('NHL', $makar['plTeam']) === 'COL');
$check('missing id / team stay null', array_key_exists('plId', $keller) && $keller['plId'] === null && $keller['plTeam'] === null);

// Two players can share a display name. Their stable PropLine ids must keep the quote pairs apart.
$duplicateNames = PropLineProvider::parse('NHL', [[
    'id' => '9002', 'commence_time' => '2026-12-16T00:00:00Z', 'home_team' => 'Toronto Maple Leafs', 'away_team' => 'Utah Mammoth',
    'bookmakers' => [['key' => 'fanduel', 'markets' => [['key' => 'player_shots_on_goal', 'outcomes' => [
        ['name' => 'Over', 'description' => 'Alex Smith', 'price' => -120, 'point' => 2.5, 'player_id' => 'nhl:1001', 'player_team' => 'Toronto Maple Leafs'],
        ['name' => 'Under', 'description' => 'Alex Smith', 'price' => -110, 'point' => 2.5, 'player_id' => 'nhl:1001', 'player_team' => 'Toronto Maple Leafs'],
        ['name' => 'Over', 'description' => 'Alex Smith', 'price' => 105, 'point' => 3.5, 'player_id' => 'nhl:2002', 'player_team' => 'Utah Mammoth'],
        ['name' => 'Under', 'description' => 'Alex Smith', 'price' => -125, 'point' => 3.5, 'player_id' => 'nhl:2002', 'player_team' => 'Utah Mammoth'],
    ]]]]],
]]);
$check('same-name players remain separate by PropLine id', count($duplicateNames) === 2
    && array_column($duplicateNames, 'plId') === ['nhl:1001', 'nhl:2002']
    && array_column($duplicateNames, 'line') === [2.5, 3.5]);

$duplicateNamesNoId = PropLineProvider::parse('NHL', [[
    'id' => '9003', 'commence_time' => '2026-12-16T00:00:00Z', 'home_team' => 'Toronto Maple Leafs', 'away_team' => 'Utah Mammoth',
    'bookmakers' => [['key' => 'draftkings', 'markets' => [['key' => 'player_shots_on_goal', 'outcomes' => [
        ['name' => 'Over', 'description' => 'Alex Smith', 'price' => -115, 'point' => 1.5, 'player_team' => 'Toronto Maple Leafs'],
        ['name' => 'Under', 'description' => 'Alex Smith', 'price' => -105, 'point' => 1.5, 'player_team' => 'Toronto Maple Leafs'],
        ['name' => 'Over', 'description' => 'Alex Smith', 'price' => 110, 'point' => 3.5, 'player_team' => 'Utah Mammoth'],
        ['name' => 'Under', 'description' => 'Alex Smith', 'price' => -130, 'point' => 3.5, 'player_team' => 'Utah Mammoth'],
    ]]]]],
]]);
$check('same-name players without ids remain separate by team', count($duplicateNamesNoId) === 2
    && array_column($duplicateNamesNoId, 'line') === [1.5, 3.5]
    && array_column($duplicateNamesNoId, 'plTeam') === ['Toronto Maple Leafs', 'Utah Mammoth']);

$cz = PropLineProvider::parse('NHL', [array_merge($ev[0], ['bookmakers' => [['key' => 'caesars', 'markets' => [['key' => 'player_shots_on_goal', 'outcomes' => [
    ['name' => 'Over', 'description' => 'Cale Makar', 'price' => -125, 'point' => 2.5], ['name' => 'Under', 'description' => 'Cale Makar', 'price' => -105, 'point' => 2.5]]]]]]])]);
$check('props: Caesars quote kept as caesars', count($cz) === 1 && ($cz[0]['book'] ?? null) === 'caesars' && ($cz[0]['over'] ?? null) === -125);

// ---------------------------------------------------------------- game logs (/players/{name}/games)
$g = fn (string $f) => json_decode((string) file_get_contents(__DIR__ . "/fixtures/propline/$f"), true, 512, JSON_THROW_ON_ERROR);
$nba = PropLineGameLogs::parse('NBA', $g('games-nba.json'), 'SF');
$check('logs: only final non-preseason games', count($nba) === 2);
$check('logs: NBA stats mapped', ($nba[0]['pts'] ?? null) === 27 && $nba[0]['reb'] === 8 && $nba[0]['ast'] === 9 && $nba[0]['threes'] === 2 && $nba[0]['minutes'] === 35.4);
$check('logs: date in US Eastern, season start year, home win', $nba[0]['game_date'] === '2026-12-12' && $nba[0]['season'] === 2026 && $nba[0]['is_home'] === 1 && $nba[0]['result'] === 'W 118-112' && $nba[0]['opponent'] === 'PHX');
$check('logs: missing stat is NULL, not 0', $nba[1]['ast'] === null && $nba[1]['threes'] === null && $nba[1]['result'] === 'L 109-121');
$nhl = PropLineGameLogs::parse('NHL', $g('games-nhl.json'), 'C');
$check('logs: NHL assists = points - goals; goals column left for EPL', $nhl[0]['points'] === 3 && $nhl[0]['nhl_ast'] === 2 && $nhl[0]['sog'] === 5 && $nhl[0]['goals'] === null);
$nfl = PropLineGameLogs::parse('NFL', $g('games-nfl.json'), 'WR');
$check('logs: NFL TDs = rushing + receiving; tie result', $nfl[0]['tds'] === 2 && $nfl[0]['rec_yds'] === 112 && $nfl[0]['result'] === 'T 24-24' && $nfl[0]['game_date'] === '2026-12-07');
$threw = false;
try { PropLineGameLogs::parse('NBA', ['data' => []], 'SF'); } catch (RuntimeException $e) { $threw = true; }
$check('logs: unknown response shape throws', $threw);

// Team names: soccer events carry the first book's spelling, NFL defenses carry no team.
$epl = ['Manchester United FC' => 'MUN', 'Man Utd' => 'MUN', 'Man City' => 'MCI', 'Brighton & Hove Albion' => 'BHA', 'AFC Bournemouth' => 'BOU',
    "Nott'm Forest" => 'NFO', 'Wolverhampton' => 'WOL', 'Tottenham Hotspur' => 'TOT', 'Liverpool FC' => 'LIV', 'MNC' => 'MCI',
    // seen in the 2026-12-14 deploy report
    'Man.United' => 'MUN', 'Coventry City' => 'COV', 'Ipswich Town' => 'IPS'];
$check('teams: EPL book spellings map', array_map(fn ($n) => pp_team_abbr('EPL', $n), array_keys($epl)) === array_values($epl));
$check('teams: ambiguous / unknown names stay unmapped', pp_team_abbr('EPL', 'Manchester') === null && pp_team_abbr('EPL', 'Real Madrid') === null && pp_team_abbr('NFL', 'New York') === null);
$check('teams: D/ST defenses by nickname', pp_dst_team('LA Chargers D/ST') === 'LAC' && pp_dst_team('LA Rams D/ST') === 'LAR' && pp_dst_team('SF 49ers D/ST') === 'SF' && pp_dst_team('Justin Jefferson') === null);

// ---------------------------------------------------------------- combined / Yes-No NBA markets
$nba = PropLineProvider::parse('NBA', [[
    'id' => '9101', 'commence_time' => '2026-12-16T00:30:00Z', 'home_team' => 'Denver Nuggets', 'away_team' => 'Boston Celtics',
    'bookmakers' => [['key' => 'draftkings', 'markets' => [
        ['key' => 'player_points_rebounds', 'outcomes' => [
            ['name' => 'Over', 'description' => 'Nikola Jokic', 'price' => -115, 'point' => 41.5],
            ['name' => 'Under', 'description' => 'Nikola Jokic', 'price' => -105, 'point' => 41.5]]],
        ['key' => 'player_blocks_steals', 'outcomes' => [
            ['name' => 'Over', 'description' => 'Nikola Jokic', 'price' => 120, 'point' => 2.5],
            ['name' => 'Under', 'description' => 'Nikola Jokic', 'price' => -150, 'point' => 2.5]]],
        ['key' => 'player_double_double', 'outcomes' => [
            ['name' => 'Yes', 'description' => 'Nikola Jokic', 'price' => -900],
            ['name' => 'No', 'description' => 'Nikola Jokic', 'price' => 550]]],
    ]]],
]]);
$check('NBA combos: Pts+Reb and Stl+Blk priced', count($find($nba, 'Nikola Jokic', 'pts_reb', 'draftkings')) === 1
    && ($find($nba, 'Nikola Jokic', 'stocks', 'draftkings')[0]['line'] ?? null) === 2.5);
$dd = $find($nba, 'Nikola Jokic', 'dbl_dbl', 'draftkings');
$check('NBA double-double is Yes/No at 0.5', count($dd) === 1 && $dd[0]['line'] === 0.5 && $dd[0]['over'] === -900 && $dd[0]['under'] === 550);
$box = PropLineGameLogs::parse('NBA', ['games' => [['status' => 'final', 'season_type' => 'regular', 'commence_time' => '2026-12-10T01:00:00Z',
    'season' => '2026-27', 'team_abbr' => 'DEN', 'opponent_abbr' => 'BOS', 'is_home' => true, 'home_score' => 110, 'away_score' => 100,
    'stats' => ['points' => 24, 'rebounds' => 11, 'assists' => 10, 'threes' => 1, 'steals' => 3, 'blocks' => 0, 'turnovers' => 5]]]], 'C');
$check('NBA game log keeps steals / blocks / turnovers', [$box[0]['stl'], $box[0]['blk'], $box[0]['tov']] === [3, 0, 5]);
$st = pp_add_combo_stats('NBA', ['pts' => 24, 'reb' => 11, 'ast' => 10, 'stl' => 3, 'blk' => 0]);
$check('NBA combined stats + triple-double from the box score', $st['pts_ast'] === 34 && $st['reb_ast'] === 21 && $st['stocks'] === 3
    && $st['dbl_dbl'] === 1 && $st['trp_dbl'] === 1);
$st = pp_add_combo_stats('NFL', ['rec_yds' => 52]);
$check('NFL Rush+Rec with no carries = receiving yards', $st['rush_rec_yds'] === 52);

// ---------------------------------------------------------------- live leg tracking (/events/{id}/stats)
$live = LiveStats::parse('NFL', [
    'id' => '53195', 'status' => 'in_progress', 'home_team' => 'Pittsburgh Steelers', 'away_team' => 'Jacksonville Jaguars',
    'home_score' => 10, 'away_score' => 14,
    'stats' => [
        ['player_name' => 'Bhayshul Tuten', 'player_id' => 'nfl:4882093', 'team_abbr' => 'JAX', 'stat_type' => 'rushing_yards', 'stat_value' => 41],
        ['player_name' => 'Bhayshul Tuten', 'player_id' => 'nfl:4882093', 'team_abbr' => 'JAX', 'stat_type' => 'receiving_yards', 'stat_value' => 12],
        ['player_name' => 'Bhayshul Tuten', 'player_id' => 'nfl:4882093', 'team_abbr' => 'JAX', 'stat_type' => 'receptions', 'stat_value' => 2],
        ['player_name' => 'Trevor Lawrence', 'player_id' => null, 'team_abbr' => 'JAX', 'stat_type' => 'rushing_yards', 'stat_value' => 7],
        ['player_name' => 'Trevor Lawrence', 'player_id' => null, 'team_abbr' => 'JAX', 'stat_type' => 'passing_yards', 'stat_value' => 188],
        ['player_name' => 'Somebody Untracked', 'player_id' => 'nfl:1', 'team_abbr' => 'PIT', 'stat_type' => 'rushing_yards', 'stat_value' => 30],
        ['player_name' => '', 'player_id' => null, 'team_abbr' => 'PIT', 'stat_type' => 'team_total', 'stat_value' => 10],
    ],
], ['byPl' => ['nfl:4882093' => 'pl-tuten'], 'byName' => [pp_normalize_name('Trevor Lawrence') => 'pl-lawrence']]);
$check('live: status, teams and score', $live['status'] === 'in_progress' && $live['homeScore'] === 10 && $live['awayTeam'] === 'Jacksonville Jaguars');
$check('live: player joined by PropLine id, stats in our keys + combos', ($live['players']['pl-tuten']['rush_rec_yds'] ?? null) === 53
    && $live['players']['pl-tuten']['receptions'] === 2);
$check('live: player without an id joined by name; Pass+Rush summed', ($live['players']['pl-lawrence']['pass_rush_yds'] ?? null) === 195);
$check('live: untracked players and team rows left out', count($live['players']) === 2);
$fin = LiveStats::parse('NBA', ['completed' => true, 'stats' => [
    ['player_name' => 'Nikola Jokic', 'player_id' => 'nba:203999', 'stat_type' => 'points', 'stat_value' => 31],
    ['player_name' => 'Nikola Jokic', 'player_id' => 'nba:203999', 'stat_type' => 'rebounds', 'stat_value' => 14],
    ['player_name' => 'Nikola Jokic', 'player_id' => 'nba:203999', 'stat_type' => 'assists', 'stat_value' => 9],
    ['player_name' => 'Nikola Jokic', 'player_id' => 'nba:203999', 'stat_type' => 'minutes', 'stat_value' => 36.5],
]], ['byPl' => ['nba:203999' => 'jokic'], 'byName' => []]);
$check('live: "completed" without status reads final; dbl-dbl derived; minutes dropped', $fin['status'] === 'final'
    && $fin['players']['jokic']['dbl_dbl'] === 1 && !isset($fin['players']['jokic']['minutes']));
try {
    LiveStats::parse('NFL', ['detail' => 'not found'], ['byPl' => [], 'byName' => []]);
    $check('live: unexpected shape throws', false);
} catch (RuntimeException $e) {
    $check('live: unexpected shape throws', true);
}

// ---------------------------------------------------------------- same-game pairs
$g = fn (string $team, string $opp, string $date = '2026-12-07') => ['date' => $date, 'team' => $team, 'opponent' => $opp];
$check('same game: teammates', pp_same_game($g('JAX', 'HOU'), $g('JAX', 'HOU')));
$check('same game: opponents', pp_same_game($g('JAX', 'PIT'), $g('PIT', 'JAX')));
$check('same game: two games on one date are not', !pp_same_game($g('JAX', 'HOU'), $g('PIT', 'CLE')));
$check('same game: other dates are not', !pp_same_game($g('JAX', 'HOU'), $g('JAX', 'HOU', '2026-11-30')));

// ---------------------------------------------------------------- post-game catch-up (/scores)
$waiting = ['53210' => [strtotime('2026-12-15T01:15:00Z'), 'Jacksonville Jaguars', 'Pittsburgh Steelers'],
    '53211' => [strtotime('2026-12-14T18:00:00Z'), 'Houston Texans', 'Tennessee Titans'],
    '53212' => [strtotime('2026-12-14T18:00:00Z'), 'Chicago Bears', 'Detroit Lions']];
$fg = PropLineGameLogs::finishedGames('NFL', [
    ['id' => '53210', 'home_team' => 'Jacksonville Jaguars', 'away_team' => 'Pittsburgh Steelers', 'home_score' => 20, 'away_score' => 17, 'completed' => true, 'commence_time' => '2026-12-15T01:15:00Z'],
    ['id' => '53211', 'status' => 'in_progress', 'home_team' => 'Houston Texans', 'away_team' => 'Tennessee Titans', 'completed' => false],
    ['id' => '53212', 'status' => 'postponed', 'home_team' => 'Chicago Bears', 'away_team' => 'Detroit Lions'],
    ['id' => '99999', 'status' => 'final', 'home_team' => 'Dallas Cowboys', 'away_team' => 'New York Giants'],
], $waiting);
$check('scores: a final game gives both teams', ($fg['final']['53210'] ?? null) === ['JAX', 'PIT']);
$check('scores: a game still on is not final', !isset($fg['final']['53211']) && !in_array('53211', $fg['closed'], true));
$check('scores: a postponed game is closed', $fg['closed'] === ['53212']);
$check('scores: games we are not waiting on are ignored', count($fg['final']) === 1);
$check('scores: object envelope accepted', isset(PropLineGameLogs::finishedGames('NFL', ['data' => [['id' => '53210', 'status' => 'final']]], $waiting)['final']['53210']));

// ---------------------------------------------------------------- injury report
$inj = PropLineInjuries::parse('NBA', ['sport' => 'basketball_nba', 'count' => 5, 'players' => [
    ['player_name' => 'Nikola Jokic', 'player_id' => 'nba:203999', 'team_abbr' => 'DEN', 'status' => 'Day-To-Day', 'status_code' => 'day_to_day',
     'injury_type' => 'Ankle', 'body_part' => 'Ankle', 'side' => 'Left', 'expected_return' => '2026-12-18', 'status_since' => '2026-12-12T15:00:00Z', 'status_source' => 'espn',
     'official_status' => 'Doubtful', 'official_reason' => 'Left ankle sprain'],
    ['player_name' => 'Jamal Murray', 'player_id' => null, 'espn_athlete_id' => '3936299', 'team_abbr' => 'DEN', 'status' => 'Out', 'status_code' => 'out', 'injury_type' => 'Hamstring'],
    ['player_name' => 'Aaron Gordon', 'player_id' => null, 'team' => 'Denver Nuggets', 'status' => 'Questionable', 'status_code' => 'questionable'],
    ['player_name' => 'Michael Porter Jr.', 'team_abbr' => 'BKN', 'status' => 'Probable', 'status_code' => 'probable', 'body_part' => 'Back'],
    ['player_name' => 'Russell Westbrook', 'team_abbr' => 'DEN', 'status' => 'Questionable', 'status_code' => 'questionable', 'official_status' => 'Available'],
    ['player_name' => '', 'status' => 'Out'],
]]);
$check('injuries: NBA official designation wins over ESPN', $inj[0]['status'] === 'Doubtful' && $inj[0]['label'] === 'Doubtful');
$check('injuries: note de-duplicated, return date and since kept', $inj[0]['note'] === 'Ankle · Left' && $inj[0]['returns'] === '2026-12-18' && $inj[0]['since'] === '2026-12-12 15:00:00');
$check('injuries: out / questionable / probable mapped', $inj[1]['status'] === 'Out' && $inj[2]['status'] === 'Questionable' && $inj[3]['status'] === 'Active' && $inj[3]['label'] === 'Probable');
$check('injuries: officially Available and nameless rows left out', count($inj) === 4);
$check('injuries: team from the full name', $inj[2]['team'] === 'DEN');
$ids = PropLineInjuries::match($inj, [
    ['id' => 'jokic', 'full_name' => 'Nikola Jokić', 'team' => 'DEN', 'propline_id' => 'nba:203999'],
    ['id' => 'pl-nba-espn-3936299', 'full_name' => 'Jamal Murray', 'team' => 'DEN', 'propline_id' => null],
    ['id' => 'gordon', 'full_name' => 'Aaron Gordon', 'team' => 'DEN', 'propline_id' => null],
    ['id' => 'mpj', 'full_name' => 'Michael Porter Jr', 'team' => 'BKN', 'propline_id' => null],
]);
$check('injuries: joined by PropLine id, ESPN id, name + team', $ids === [0 => 'jokic', 1 => 'pl-nba-espn-3936299', 2 => 'gordon', 3 => 'mpj']);
$check('injuries: a name two of our players share is not guessed', PropLineInjuries::match([['name' => 'Josh Allen', 'plId' => null, 'espnId' => null, 'team' => '']],
    [['id' => 'a', 'full_name' => 'Josh Allen', 'team' => 'BUF', 'propline_id' => null], ['id' => 'b', 'full_name' => 'Josh Allen', 'team' => 'JAX', 'propline_id' => null]]) === []);
try {
    PropLineInjuries::parse('NFL', ['detail' => 'nope']);
    $check('injuries: unexpected shape throws', false);
} catch (RuntimeException $e) {
    $check('injuries: unexpected shape throws', true);
}

// ---------------------------------------------------------------- game lines (Games tab)
$ev = fn (array $o) => array_merge(['id' => '53300', 'commence_time' => '2026-12-20T18:00:00Z', 'home_team' => 'Houston Texans', 'away_team' => 'Jacksonville Jaguars', 'live' => false], $o);
$glj = [
    $ev(['bookmakers' => [
        ['key' => 'draftkings', 'markets' => [
            ['key' => 'h2h', 'outcomes' => [['name' => 'Houston Texans', 'price' => -180, 'side' => 'home'], ['name' => 'Jacksonville Jaguars', 'price' => 150, 'side' => 'away']]],
            ['key' => 'spreads', 'outcomes' => [
                ['name' => 'Houston Texans', 'price' => -110, 'point' => -3.5], ['name' => 'Jacksonville Jaguars', 'price' => -110, 'point' => 3.5],
                ['name' => 'Houston Texans', 'price' => 140, 'point' => -7.5], ['name' => 'Jacksonville Jaguars', 'price' => -170, 'point' => 7.5]]],
            ['key' => 'totals', 'outcomes' => [['name' => 'Over', 'price' => -105, 'point' => 44.5], ['name' => 'Under', 'price' => -115, 'point' => 44.5]]],
            ['key' => 'alternate_spreads', 'outcomes' => [['name' => 'Houston Texans', 'price' => 300, 'point' => -14.5]]],
            ['key' => 'player_receptions', 'outcomes' => [['name' => 'Over', 'description' => 'Brenton Strange', 'price' => -120, 'point' => 2.5]]],
        ]],
        ['key' => 'unknownbook', 'markets' => [['key' => 'h2h', 'outcomes' => [['name' => 'Houston Texans', 'price' => -500]]]]],
        ['key' => 'fanduel', 'markets' => [['key' => 'spreads', 'outcomes' => [['name' => 'Houston Texans', 'price' => -110, 'point' => 0], ['name' => 'Jacksonville Jaguars', 'price' => -110, 'point' => 0]]]]],
    ]]),
    $ev(['id' => '53301', 'live' => true, 'bookmakers' => [['key' => 'draftkings', 'markets' => [['key' => 'h2h', 'outcomes' => [['name' => 'Houston Texans', 'price' => -900]]]]]]]),
];
$gl = PropLineProvider::gameLines('NFL', $glj);
$find = fn ($book, $m, $side) => array_values(array_filter($gl['lines'], fn ($l) => $l['book'] === $book && $l['market'] === $m && $l['side'] === $side))[0] ?? null;
$check('game lines: one upcoming game (live game skipped)', count($gl['events']) === 1 && $gl['events'][0]['id'] === '53300');
$check('game lines: moneyline home / away', ($find('draftkings', 'h2h', 'home')['price'] ?? null) === -180 && ($find('draftkings', 'h2h', 'away')['price'] ?? null) === 150);
$check('game lines: main spread is the balanced pair (-3.5 / +3.5)', ($find('draftkings', 'spreads', 'home')['point'] ?? null) === -3.5 && ($find('draftkings', 'spreads', 'away')['point'] ?? null) === 3.5);
$check('game lines: side from the team name when not given', $find('draftkings', 'spreads', 'away') !== null);
$check('game lines: total over / under', ($find('draftkings', 'totals', 'over')['point'] ?? null) === 44.5 && ($find('draftkings', 'totals', 'under')['price'] ?? null) === -115);
$check('game lines: pick\'em spread (0) pairs', ($find('fanduel', 'spreads', 'home')['point'] ?? null) === 0.0);
$check('game lines: alternate markets, props and unknown books left out', count($gl['lines']) === 8);
$check('game lines: soccer draw side', ($tmp = PropLineProvider::gameLines('EPL', [array_merge($ev([]), ['home_team' => 'Arsenal', 'away_team' => 'Chelsea', 'bookmakers' => [['key' => 'bet365', 'markets' => [['key' => 'h2h', 'outcomes' => [
    ['name' => 'Arsenal', 'price' => 120], ['name' => 'Chelsea', 'price' => 220], ['name' => 'Draw', 'price' => 240]]]]]]])])) && count($tmp['lines']) === 3);
$check('game lines: Caesars stored as caesars', ($tmp = PropLineProvider::gameLines('NBA', [array_merge($ev([]), ['home_team' => 'Denver Nuggets', 'away_team' => 'Utah Jazz', 'bookmakers' => [['key' => 'caesars', 'markets' => [['key' => 'h2h', 'outcomes' => [
    ['name' => 'Denver Nuggets', 'price' => -400], ['name' => 'Utah Jazz', 'price' => 310]]]]]]])])) && count($tmp['lines']) === 2 && $tmp['lines'][0]['book'] === 'caesars');
$check('books: caesars is a PropLine book we request', (PropLineProvider::BOOKS['caesars'] ?? null) === 'caesars');
$tt = PropLineProvider::gameLines('NBA', [array_merge($ev([]), ['home_team' => 'Denver Nuggets', 'away_team' => 'Portland Trail Blazers', 'bookmakers' => [['key' => 'draftkings', 'markets' => [
    ['key' => 'totals', 'team' => null, 'outcomes' => [['name' => 'Over', 'price' => -108, 'point' => 231.5], ['name' => 'Under', 'price' => -112, 'point' => 231.5]]],
    ['key' => 'totals', 'team' => 'Denver Nuggets', 'outcomes' => [['name' => 'Over', 'price' => -108, 'point' => 116.5], ['name' => 'Under', 'price' => -112, 'point' => 116.5]]],
    ['key' => 'totals', 'period' => 'h1', 'outcomes' => [['name' => 'Over', 'price' => -110, 'point' => 115.5], ['name' => 'Under', 'price' => -110, 'point' => 115.5]]],
]]]])]);
$check('game lines: team totals and period lines are not the game total', count($tt['lines']) === 2 && $tt['lines'][0]['point'] === 231.5 && $tt['lines'][1]['point'] === 231.5);
$sr = GameLinesSync::scoreRows([['id' => '53300', 'status' => 'in_progress', 'home_score' => 7, 'away_score' => 3], ['id' => '53301', 'completed' => true, 'home_score' => 20, 'away_score' => 17]]);
$check('scores: status and scores per game', $sr['53300'] === ['in_progress', 7, 3, null, null] && $sr['53301'] === ['final', 20, 17, null, null]);
$sr = GameLinesSync::scoreRows([
    ['id' => 'a', 'status' => 'in_progress', 'home_score' => 61, 'away_score' => 58, 'period' => 'Q3', 'period_number' => 3, 'clock' => '6:02'],
    ['id' => 'b', 'status' => 'in_progress', 'home_score' => 2, 'away_score' => 1, 'period_number' => 2, 'clock' => '12:40'],
    ['id' => 'c', 'status' => 'in_progress', 'home_score' => 99, 'away_score' => 99, 'period_number' => 5, 'clock' => '1:10'],
    ['id' => 'd', 'status' => 'final', 'home_score' => 110, 'away_score' => 101, 'period' => 'Q4', 'clock' => '0:00'],
    ['id' => 'e', 'status' => 'in_progress', 'home_score' => 3, 'away_score' => 1, 'period' => 'Top 7th', 'clock' => null],
], 'NBA');
$check('scores: live period and clock as PropLine labels them', array_slice($sr['a'], 3) === ['Q3', '6:02']);
$check('scores: period built from period_number when no label', array_slice($sr['b'], 3) === ['Q2', '12:40'] && $sr['c'][3] === 'OT');
$check('scores: no period / clock once final', array_slice($sr['d'], 3) === [null, null]);
$check('scores: label kept, missing clock null', array_slice($sr['e'], 3) === ['Top 7th', null]);
$check('scores: NHL periods', GameLinesSync::periodLabel('NHL', ['period_number' => 2]) === 'P2' && GameLinesSync::periodLabel('NHL', ['period_number' => 4]) === 'OT');

$fin = GameHistory::finals('NFL', [
    ['id' => 'a1', 'home_team' => 'Houston Texans', 'away_team' => 'Jacksonville Jaguars', 'home_score' => 24, 'away_score' => 17, 'status' => 'final', 'commence_time' => '2025-11-02T18:00:00Z'],
    ['id' => 'a2', 'home_team' => 'Houston Texans', 'away_team' => 'Tennessee Titans', 'home_score' => 3, 'away_score' => 0, 'status' => 'in_progress', 'commence_time' => '2025-11-09T18:00:00Z'],
    ['id' => 'a3', 'home_team' => 'Houston Texans', 'away_team' => 'Tennessee Titans', 'home_score' => 10, 'away_score' => 13, 'completed' => true, 'commence_time' => '2025-11-16T18:00:00Z'],
    ['id' => 'a4', 'home_team' => 'Houston Texans', 'away_team' => 'Tennessee Titans', 'home_score' => null, 'away_score' => null, 'status' => 'final', 'commence_time' => '2025-11-23T18:00:00Z'],
]);
$check('results: final games only, with scores', array_column($fin, 'id') === ['a1', 'a3']);
$check('results: team codes and UTC start', $fin[0]['homeAbbr'] === 'HOU' && $fin[0]['awayAbbr'] === 'JAX' && $fin[0]['commence'] === '2025-11-02 18:00:00' && $fin[0]['homeScore'] === 24);
$check('results: wrapped response read', count(GameHistory::finals('NFL', ['data' => [['id' => 'b', 'home_team' => 'A', 'away_team' => 'B', 'home_score' => 1, 'away_score' => 0, 'status' => 'final', 'commence_time' => '2025-11-02T18:00:00Z']]])) === 1);
$rg = GameHistory::ranges('2025-09-01', '2025-11-15');
$check('results: date ranges of at most 31 days, no gaps', $rg === [['2025-09-01', '2025-10-01'], ['2025-10-02', '2025-11-01'], ['2025-11-02', '2025-11-15']]);
$check('results: single day range', GameHistory::ranges('2025-12-15', '2025-12-15') === [['2025-12-15', '2025-12-15']]);

// D2: sync failures say why (category only, no URL or key), and "not found" is not a failure.
$check('logs: failure reason from an HTTP error', PropLineGameLogs::failureReason('HTTP 503 for https://api.prop-line.com/v1/x?key=***: busy') === 'HTTP 503');
$check('logs: failure reason for a network error', PropLineGameLogs::failureReason('HTTP error for https://x: timed out') === 'network');
$check('logs: failure reason for a changed response', PropLineGameLogs::failureReason('PropLine: game log without a games list — response shape changed?') === 'response shape');
$check('logs: failure summary lists categories', PropLineGameLogs::failureSummary(['failed' => 3, 'reasons' => ['network' => 1, 'HTTP 503' => 2], 'notFound' => 2, 'skipped' => 0]) === '3 player(s) failed: HTTP 503 ×2, network ×1 · 2 not found on PropLine');
$check('logs: nothing failed → no message', PropLineGameLogs::failureSummary(['failed' => 0, 'reasons' => [], 'notFound' => 0, 'skipped' => 0]) === null);

echo $fails ? "\n$fails failing\n" : "\nall passed\n";
exit($fails ? 1 : 0);
