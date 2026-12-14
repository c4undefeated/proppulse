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

echo $fails ? "\n$fails failing\n" : "\nall passed\n";
exit($fails ? 1 : 0);
