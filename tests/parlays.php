<?php
/**
 * Parlay groups: leg verdicts, parlay-level settlement, and (with a database) ownership,
 * persistence, transactions and the parlay record.
 *
 *   php tests/parlays.php                          rules only
 *   PP_DB_HOST=… PP_DB_NAME=… PP_DB_USER=… PP_DB_PASS=… php tests/parlays.php
 *                                                  + database tests in throwaway owners (cleaned up)
 *
 * Without a database the database tests are SKIPPED, and the output says so. CI sets
 * PP_REQUIRE_DB_TESTS=1 (against a disposable MySQL service, see tests/setup-db.php): then a
 * missing or unreachable database fails the run instead of skipping.
 */
declare(strict_types=1);

if (getenv('PP_USE_MOCK_DATA') === false) {
    putenv('PP_USE_MOCK_DATA=false');
}
require __DIR__ . '/../api/lib/bootstrap.php';
require __DIR__ . '/../api/lib/parlays.php';

$fails = 0;
$check = function (string $name, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};

// ------------------------------------------------------------------------------- leg verdicts
$leg = fn (string $side, float $line, bool $custom = false) => ['player_id' => 'p1', 'market' => 'reb', 'side' => $side, 'line' => $line, 'custom' => $custom ? 1 : 0];
$ev = fn (string $status, ?float $v) => ['status' => $status, 'players' => $v === null ? [] : ['p1' => ['reb' => $v]]];
$r = fn (array $l, array $e) => Parlays::legVerdict($l, $e)['result'];

$check('over 6.5: 7 at the final wins', $r($leg('over', 6.5), $ev('final', 7)) === 'won');
$check('over 6.5: 6 at the final loses', $r($leg('over', 6.5), $ev('final', 6)) === 'lost');
$check('under 6.5: 4 at the final wins', $r($leg('under', 6.5), $ev('final', 4)) === 'won');
$check('under 6.5: 7 at the final loses', $r($leg('under', 6.5), $ev('final', 7)) === 'lost');
$check('over 6.5: 7 mid-game already wins', $r($leg('over', 6.5), $ev('in_progress', 7)) === 'won');
$check('under 6.5: 7 mid-game already loses', $r($leg('under', 6.5), $ev('in_progress', 7)) === 'lost');
$check('under 6.5: 4 mid-game still undecided', $r($leg('under', 6.5), $ev('in_progress', 4)) === null);
$check('over 6.5: 3 mid-game still undecided', $r($leg('over', 6.5), $ev('in_progress', 3)) === null);
$check('whole-number book line: exactly 6 at the final is a push (over)', $r($leg('over', 6), $ev('final', 6)) === 'push');
$check('whole-number book line: exactly 6 at the final is a push (under)', $r($leg('under', 6), $ev('final', 6)) === 'push');
$check('whole-number book line: 6 mid-game does not win the over yet', $r($leg('over', 6), $ev('in_progress', 6)) === null);
$check('whole-number book line: 6 mid-game does not lose the under yet', $r($leg('under', 6), $ev('in_progress', 6)) === null);
$check('custom ≥ 3: exactly 3 wins (no push on your own threshold)', $r($leg('over', 3, true), $ev('final', 3)) === 'won');
$check('custom ≥ 3: 3 mid-game already wins', $r($leg('over', 3, true), $ev('in_progress', 3)) === 'won');
$check('custom < 3: exactly 3 loses', $r($leg('under', 3, true), $ev('final', 3)) === 'lost');
$check('did not play (no box score row at the final): void', $r($leg('over', 6.5), $ev('final', null)) === 'void');
$check('in the box score without this stat: counts as 0', $r($leg('under', 0.5), ['status' => 'final', 'players' => ['p1' => ['pts' => 4]]]) === 'won');
$check('postponed game: void', $r($leg('over', 6.5), $ev('postponed', null)) === 'void');
$check('cancelled game: void', $r($leg('under', 6.5), $ev('cancelled', 2)) === 'void');
$check('upcoming game: undecided', $r($leg('over', 6.5), $ev('upcoming', null)) === null);

// ------------------------------------------------------------------------------- parlay status
$s = fn (array $res, bool $started = true) => Parlays::parlayStatus($res, $started);
$check('all legs won → won', $s(['won', 'won', 'won']) === 'won');
$check('one leg lost → lost', $s(['won', 'lost', 'won']) === 'lost');
$check('a loss decides it even with legs still pending', $s(['pending', 'lost', 'pending']) === 'lost');
$check('a leg unresolved → pending', $s(['won', 'won', 'pending']) === 'pending');
$check('nothing started or resolved → open', $s(['pending', 'pending'], false) === 'open');
$check('a game started → pending', $s(['pending', 'pending'], true) === 'pending');
$check('won + void → won (the void leg drops out)', $s(['won', 'void', 'won']) === 'won');
$check('won + push → won (the push leg drops out)', $s(['won', 'push']) === 'won');
$check('void + lost → lost (a void never saves a loss)', $s(['void', 'lost']) === 'lost');
$check('void + pending → pending', $s(['void', 'pending']) === 'pending');
$check('only void legs → void, never a win', $s(['void', 'void']) === 'void');
$check('only push legs → push, never a win', $s(['push', 'push']) === 'push');
$check('push + void → push (refunded, not a win)', $s(['push', 'void']) === 'push');
$check('no legs → open', $s([]) === 'open');

// ------------------------------------------------------------------------------- leg validation
$good = ['playerId' => 'harris-t', 'playerName' => 'Tobias Harris', 'sport' => 'NBA', 'market' => 'reb', 'side' => 'over', 'line' => 3, 'odds' => -110, 'book' => 'fanduel', 'eventId' => '9101', 'startsAt' => '2026-12-16T00:30:00Z'];
$refused = function (array $in) {
    try {
        Parlays::leg($in);
        return false;
    } catch (ApiError) {
        return true;
    }
};
$check('valid leg accepted', Parlays::leg($good)['market'] === 'reb');
$check('a player without a prop (no market) is refused', $refused(array_diff_key($good, ['market' => 1])));
$check('a market of another league is refused', $refused(['market' => 'pass_yds'] + $good));
$check('no side is refused', $refused(array_diff_key($good, ['side' => 1])));
$check('no line is refused', $refused(array_diff_key($good, ['line' => 1])));
$check('a line given as text is refused', $refused(['line' => '3'] + $good));
$check('no game (event id or start) is refused', $refused(array_diff_key($good, ['eventId' => 1, 'startsAt' => 1])));
$check('odds between -100 and +100 refused', $refused(['odds' => 50] + $good));
$check('bad player id refused', $refused(['playerId' => '../x'] + $good));

// ------------------------------------------------------------------------------- owner keys
$check('owner key: a member is keyed by their Whop user id', Parlays::ownerKey(['isAdmin' => false, 'uid' => 'user_abc']) === 'whop:user_abc');
$check('owner key: the site owner', Parlays::ownerKey(['isAdmin' => true, 'uid' => null]) === 'owner');
$check('owner key: nobody signed in (operator token) has none', Parlays::ownerKey(null) === null && Parlays::ownerKey(['isAdmin' => false, 'uid' => '']) === null);

// Demo-mode directory (the mock dataset's players): canonical name/team, league-scoped.
$dir = Parlays::directoryOf([['id' => 'chase', 'sport' => 'NFL', 'name' => "Ja'Marr Chase", 'team' => 'CIN'], ['id' => 'wemby', 'sport' => 'NBA', 'name' => 'Victor Wembanyama', 'team' => 'SAS']]);
$check('demo directory: known player resolves to canonical name and team', $dir('wemby', 'NBA') === ['name' => 'Victor Wembanyama', 'team' => 'SAS']);
$check('demo directory: same id under another league is unknown', $dir('wemby', 'NFL') === null && $dir('ghost', 'NBA') === null);

// ------------------------------------------------------------------------------- database
$db = null;
$requireDb = getenv('PP_REQUIRE_DB_TESTS') === '1';
$dbSkip = null;
try {
    $db = getenv('PP_DB_NAME') ? pp_db() : null;
    if ($db === null) {
        $dbSkip = 'PP_DB_NAME is not set';
    }
} catch (Throwable $e) {
    $dbSkip = 'database unreachable: ' . $e->getMessage();
}
$dbChecks = 0;
if ($dbSkip !== null) {
    echo "\nSKIPPED database tests (ownership, persistence, transactions, settlement): {$dbSkip}\n";
    if ($requireDb) {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database tests could not run\n";
        $fails++;
    }
}
if ($db !== null) {
    $inner = $check;
    $check = function (string $name, bool $ok) use ($inner, &$dbChecks): void {
        $dbChecks++;
        $inner($name, $ok);
    };
    $tag = 'test' . bin2hex(random_bytes(4));
    // The test games started 3 h ago; these legs were picked 4 h ago, before the start (the late-
    // pick rule is checked against this clock; settlement and status use the real time).
    $picked = fn () => time() - 4 * 3600;
    $A = new Parlays($db, $tag . ':a', null, false, $picked);
    $B = new Parlays($db, $tag . ':b', null, false, $picked);
    $past = gmdate('Y-m-d\TH:i:s\Z', time() - 3 * 3600);
    $future = gmdate('Y-m-d\TH:i:s\Z', time() + 3 * 3600);
    $testPlayerIds = ['p1','p2','p3','p4','p5','p6','p7','p8','p9','q1','q2','q3','r1','r2','s1','s2','u1','u2','m1','m2','d1','h1','g1','g2','c1','v1','v2','v3','v4','v5','v6','l1','l2','l3','l4'];
    $playerId = fn (string $id) => $tag . '-' . $id;
    // Every test game exists in the canonical `games` table (SAS vs CLE, started 3 h ago), as the
    // odds sync would have stored it: a leg's game must be verified before it is saved.
    $testEvents = [];
    $ensureGame = function (string $event) use ($db, &$testEvents): void {
        if ($event === '' || isset($testEvents[$event])) {
            return;
        }
        $testEvents[$event] = true;
        $db->prepare("INSERT IGNORE INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, 'San Antonio Spurs', 'Cleveland Cavaliers', 'SAS', 'CLE', ?, 'upcoming')")
            ->execute([$event, gmdate('Y-m-d H:i:s', time() - 3 * 3600)]);
    };
    $mkRaw = fn (string $id, string $market, string $side, float $line, string $event, string $at = '') => [
        'playerId' => $playerId($id), 'playerName' => 'Forged ' . ucfirst($id), 'sport' => 'NBA', 'team' => 'FAKE', 'opponent' => 'CLE', 'market' => $market,
        'side' => $side, 'line' => $line, 'odds' => -110, 'book' => 'fanduel', 'eventId' => $event, 'startsAt' => $at ?: $past,
    ];
    $mk = function (string $id, string $market, string $side, float $line, string $event, string $at = '') use ($ensureGame, $mkRaw): array {
        $ensureGame($event);
        return $mkRaw($id, $market, $side, $line, $event, $at);
    };
    $box = function (string $event, string $status, array $players) use ($db, $tag): void {
        $mapped = [];
        foreach ($players as $id => $stats) { $mapped[$tag . '-' . $id] = $stats; }
        $players = $mapped;
        $db->prepare('REPLACE INTO live_event_stats (sport, event_id, status, home_team, away_team, home_score, away_score, players, fetched_at) VALUES (?,?,?,?,?,?,?,?,?)')
            ->execute(['NBA', $event, $status, 'San Antonio Spurs', 'Cleveland Cavaliers', 117, 113, json_encode($players), gmdate('Y-m-d H:i:s')]);
    };
    $ev1 = 't' . random_int(100000, 999999);
    $ev2 = 't' . random_int(100000, 999999);
    $find = fn (array $list, int $id) => array_values(array_filter($list['parlays'], fn ($p) => $p['id'] === $id))[0] ?? null;
    $err = function (callable $fn): string {
        try {
            $fn();
            return '';
        } catch (ApiError $e) {
            return $e->status . ' ' . $e->getMessage();
        }
    };

    try {
        $insertPlayer = $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position) VALUES (?, 'NBA', ?, '', ?, 'SAS', 'G')");
        foreach ($testPlayerIds as $id) {
            $canonical = ucfirst($id);
            $insertPlayer->execute([$playerId($id), $canonical, $canonical]);
        }
        $check('db: a player id not present in the canonical player table is rejected', str_starts_with($err(fn () => $A->apply(['action' => 'create', 'name' => 'Unknown player', 'legs' => [$mk('ghost', 'pts', 'over', 9.5, $ev1)]])), '422'));
        $wrongLeague = $mk('p1', 'pts', 'over', 9.5, $ev1);
        $wrongLeague['sport'] = 'NFL';
        $wrongLeague['market'] = 'pass_yds';
        $wl = $err(fn () => $A->apply(['action' => 'create', 'name' => 'Wrong league', 'legs' => [$wrongLeague]]));
        $check('db: a real player submitted under the wrong league is rejected', str_starts_with($wl, '422') && str_contains($wl, 'listed under NBA'));
        $check('db: rejected creates leave no parlay behind', count($A->list(false)['parlays']) === 0);

        // Canonical game data: opponent and start come from `games`, and the player must be in it.
        $evG = 't' . random_int(100000, 999999);
        $evX = 't' . random_int(100000, 999999);
        $gIns = $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, ?, ?, ?, ?, ?, 'upcoming')");
        $gIns->execute([$evG, 'San Antonio Spurs', 'Cleveland Cavaliers', 'SAS', 'CLE', gmdate('Y-m-d H:i:s', time() + 7200)]);
        $gIns->execute([$evX, 'Boston Celtics', 'Los Angeles Lakers', 'BOS', 'LAL', gmdate('Y-m-d H:i:s', time() + 7200)]);
        $mis = $err(fn () => $B->apply(['action' => 'create', 'name' => 'Wrong game', 'legs' => [$mk('g1', 'pts', 'over', 9.5, $evX, $future)]]));
        $check('db: a player whose team is not in the submitted game is rejected', str_starts_with($mis, '422') && str_contains($mis, 'is not playing in'));
        $forged = $mk('g2', 'pts', 'over', 9.5, $evG, $future);
        $forged['opponent'] = 'Forged Opponent';
        $forged['demo'] = true;
        $gp = $B->apply(['action' => 'create', 'name' => 'Canonical', 'legs' => [$forged]])['id'];
        $gl = $find($B->list(false), $gp);
        $check('db: opponent and start time come from the canonical game, not the client', $gl['legs'][0]['opponent'] === 'Cleveland Cavaliers' && $gl['legs'][0]['playerName'] === 'G2' && $gl['legs'][0]['team'] === 'SAS');
        $check('db: a client "demo" flag is ignored on a live-data server', $gl['demo'] === false && $gl['legs'][0]['demo'] === false);
        $B->apply(['action' => 'delete', 'id' => $gp]);
        $Bd = new Parlays($db, $tag . ':b', Parlays::directoryOf([['id' => $playerId('c1'), 'sport' => 'NBA', 'name' => 'Demo C1', 'team' => 'DEM']]), true);
        $check('db: demo mode rejects a player outside the demo dataset', str_starts_with($err(fn () => $Bd->apply(['action' => 'create', 'name' => 'x', 'legs' => [$mk('p1', 'pts', 'over', 9.5, $ev1)]])), '422'));
        $dp = $Bd->apply(['action' => 'create', 'name' => 'Demo mode', 'legs' => [$mk('c1', 'pts', 'over', 9.5, $ev1)]])['id'];
        $dl = $find($B->list(false), $dp);
        $check('db: demo mode stores demo legs with the demo dataset\'s canonical name', $dl['demo'] === true && $dl['legs'][0]['playerName'] === 'Demo C1' && $dl['legs'][0]['team'] === 'DEM');
        $B->apply(['action' => 'delete', 'id' => $dp]);
        // Unverified games: nothing client-sent about the matchup or its time is ever stored.
        $count = fn () => count($B->list(false)['parlays']);
        $n0 = $count();
        $evU = 't' . random_int(100000, 999999);
        $unv = $err(fn () => $B->apply(['action' => 'create', 'name' => 'Unverified', 'legs' => [$mkRaw('v1', 'pts', 'over', 9.5, $evU, $future)]]));
        $check('db: a live leg whose event is in neither games nor the player\'s next game is rejected', str_starts_with($unv, '422') && str_contains($unv, 'could not be verified'));
        $check('db: … and nothing is saved', $count() === $n0);
        $addUnv = $err(fn () => $B->apply(['action' => 'addLeg', 'parlayId' => $bp ?? 0, 'leg' => $mkRaw('v1', 'pts', 'over', 9.5, $evU, $future)]));
        $check('db: addLeg with an unverified game is rejected too', str_starts_with($addUnv, '422'));
        // The player's own next game (written by the odds sync) verifies an event the games table lacks.
        $evN = 't' . random_int(100000, 999999);
        $nextAt = gmdate('Y-m-d H:i:s', time() + 5 * 3600);
        $setNext = $db->prepare('UPDATE players SET next_event_id = ?, next_game_at = ?, next_opponent = ?, next_opponent_name = NULL WHERE id = ?');
        $setNext->execute([$evN, $nextAt, 'DEN', $playerId('v2')]);
        $viaNext = $mkRaw('v2', 'pts', 'over', 9.5, $evN, gmdate('Y-m-d\TH:i:s\Z', time() + 30 * 86400));
        $viaNext['opponent'] = 'Forged Opponent';
        $np = $B->apply(['action' => 'create', 'name' => 'Via next game', 'legs' => [$viaNext]])['id'];
        $nl = $find($B->list(false), $np)['legs'][0];
        $check('db: an event matching the player\'s next game is accepted with the server\'s start and opponent', $nl['eventId'] === $evN && $nl['opponent'] === 'DEN' && $nl['startsAt'] === gmdate('Y-m-d\TH:i:s\Z', strtotime($nextAt . ' UTC')));
        $check('db: … so the parlay is open (server start in the future, not the client\'s)', $find($B->list(false), $np)['status'] === 'open');
        $B->apply(['action' => 'delete', 'id' => $np]);
        // No event id: only accepted when the player's next game on the server starts within 3 h.
        $setNext->execute([$evN, $nextAt, 'DEN', $playerId('v3')]);
        $near = $mkRaw('v3', 'pts', 'over', 9.5, '', gmdate('Y-m-d\TH:i:s\Z', time() + 6 * 3600));
        unset($near['eventId']);
        $nearId = $B->apply(['action' => 'create', 'name' => 'No event id', 'legs' => [$near]])['id'];
        $nearLeg = $find($B->list(false), $nearId)['legs'][0];
        $check('db: a leg without an event id takes the server\'s event, start and opponent', $nearLeg['eventId'] === $evN && $nearLeg['opponent'] === 'DEN' && $nearLeg['startsAt'] === gmdate('Y-m-d\TH:i:s\Z', strtotime($nextAt . ' UTC')));
        $B->apply(['action' => 'delete', 'id' => $nearId]);
        $far = $mkRaw('v3', 'pts', 'over', 9.5, '', gmdate('Y-m-d\TH:i:s\Z', time() + 3 * 86400));
        unset($far['eventId']);
        $check('db: a leg without an event id whose time does not match the server\'s next game is rejected', str_starts_with($err(fn () => $B->apply(['action' => 'create', 'name' => 'Far', 'legs' => [$far]])), '422'));
        $none = $mkRaw('v4', 'pts', 'over', 9.5, '', $future);
        unset($none['eventId']);
        $check('db: a leg without an event id for a player with no known next game is rejected', str_starts_with($err(fn () => $B->apply(['action' => 'create', 'name' => 'None', 'legs' => [$none]])), '422'));
        // A game whose team abbreviations are unknown cannot confirm the player's team.
        $evA = 't' . random_int(100000, 999999);
        $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, 'Mystery Home', 'Mystery Away', '', '', ?, 'upcoming')")
            ->execute([$evA, gmdate('Y-m-d H:i:s', time() + 7200)]);
        $testEvents[$evA] = true;
        $check('db: a game with unknown team abbreviations does not accept an unconfirmed player', str_starts_with($err(fn () => $B->apply(['action' => 'create', 'name' => 'Abbr', 'legs' => [$mkRaw('v5', 'pts', 'over', 9.5, $evA)]])), '422'));
        $setNext->execute([$evA, gmdate('Y-m-d H:i:s', time() + 7200), 'MYS', $playerId('v6')]);
        $ap = $B->apply(['action' => 'create', 'name' => 'Abbr ok', 'legs' => [$mkRaw('v6', 'pts', 'over', 9.5, $evA)]])['id'];
        $al = $find($B->list(false), $ap)['legs'][0];
        $check('db: … unless the sync recorded that game as the player\'s next one (opponent from the server)', $al['opponent'] === 'MYS' && $al['eventId'] === $evA);
        $B->apply(['action' => 'delete', 'id' => $ap]);
        // UFC: the fighter must be on the bout; the opponent is the other fighter.
        $evF = 't' . random_int(100000, 999999);
        $db->prepare("INSERT INTO players (id, sport, first_name, last_name, full_name, team, position) VALUES (?, 'UFC', 'Test', 'Fighter', 'Test Fighter', '', 'LW')")->execute([$playerId('f1')]);
        $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('UFC', ?, 'Test Fighter', 'Real Opponent', '', '', ?, 'upcoming')")
            ->execute([$evF, gmdate('Y-m-d H:i:s', time() + 7200)]);
        $ufc = ['playerId' => $playerId('f1'), 'playerName' => 'X', 'sport' => 'UFC', 'team' => '', 'opponent' => 'Forged', 'market' => 'sig_strikes', 'side' => 'over', 'line' => 40.5, 'odds' => -110, 'book' => 'fanduel', 'eventId' => $evF, 'startsAt' => $past];
        $fp = $B->apply(['action' => 'create', 'name' => 'UFC', 'legs' => [$ufc]])['id'];
        $fl = $find($B->list(false), $fp)['legs'][0];
        $check('db: UFC leg: opponent is the other fighter on the bout, start from the server', $fl['opponent'] === 'Real Opponent' && $fl['startsAt'] !== null && strtotime($fl['startsAt']) > time());
        $B->apply(['action' => 'delete', 'id' => $fp]);
        $db->prepare("UPDATE games SET home_team = 'Someone Else' WHERE sport = 'UFC' AND event_id = ?")->execute([$evF]);
        $check('db: UFC leg for a fighter not on the bout is rejected', str_starts_with($err(fn () => $B->apply(['action' => 'create', 'name' => 'UFC wrong', 'legs' => [$ufc]])), '422'));

        // 1. Two separate three-leg parlays from six players.
        $sunday = $A->apply(['action' => 'create', 'name' => 'Sunday Money', 'legs' => [
            $mk('p1', 'reb', 'over', 2.5, $ev1), $mk('p2', 'pts', 'under', 6.5, $ev1), $mk('p3', 'reb', 'under', 4.5, $ev1),
        ]])['id'];
        $evening = $A->apply(['action' => 'create', 'name' => 'Evening Picks', 'legs' => [
            $mk('p4', 'ast', 'over', 3.5, $ev2), $mk('p5', 'pts', 'over', 20.5, $ev2), $mk('p6', 'reb', 'over', 7.5, $ev2),
        ]])['id'];
        $list = $A->list(true);
        $check('db: two parlays saved, three legs each', count($list['parlays']) === 2 && count($find($list, $sunday)['legs']) === 3 && count($find($list, $evening)['legs']) === 3);
        $check('db: both pending (games started), nothing settled yet', $find($list, $sunday)['status'] === 'pending' && $list['stats']['pending'] === 2 && $list['stats']['won'] === 0);
        $check('db: saved parlays read back in a fresh instance (persist)', count((new Parlays($db, $tag . ':a'))->list(false)['parlays']) === 2);
        $check('db: saved player name and team come from canonical player data', $find($list, $sunday)['legs'][0]['playerName'] === 'P1' && $find($list, $sunday)['legs'][0]['team'] === 'SAS');

        // 7. Another account sees and touches nothing.
        $check('db: another account lists none of them', count($B->list(true)['parlays']) === 0);
        $check('db: another account cannot rename', str_starts_with($err(fn () => $B->apply(['action' => 'rename', 'id' => $sunday, 'name' => 'Mine'])), '404'));
        $check('db: another account cannot delete', str_starts_with($err(fn () => $B->apply(['action' => 'delete', 'id' => $sunday])), '404'));
        $legOfA = $find($list, $sunday)['legs'][0]['id'];
        $check('db: another account cannot settle a leg', str_starts_with($err(fn () => $B->apply(['action' => 'setLegResult', 'legId' => $legOfA, 'result' => 'won'])), '404'));
        $check('db: another account cannot add a leg', str_starts_with($err(fn () => $B->apply(['action' => 'addLeg', 'parlayId' => $sunday, 'leg' => $mk('p9', 'pts', 'over', 9.5, $ev1)])), '404'));
        $bp = $B->apply(['action' => 'create', 'name' => 'B parlay', 'legs' => [$mk('p7', 'pts', 'over', 9.5, $ev1, $future)]])['id'];
        $check('db: another account cannot move a leg into its parlay', str_starts_with($err(fn () => $B->apply(['action' => 'moveLeg', 'legId' => $legOfA, 'toParlayId' => $bp])), '404'));
        $check("db: cannot move your leg into someone else's parlay", str_starts_with($err(fn () => $A->apply(['action' => 'moveLeg', 'legId' => $legOfA, 'toParlayId' => $bp])), '404'));
        $check('db: Sunday Money unchanged after the attempts', $find($A->list(false), $sunday)['name'] === 'Sunday Money');

        // Duplicate protection and leg editing.
        $check('db: the same open prop in a second parlay needs "add anyway"', str_starts_with($err(fn () => $A->apply(['action' => 'addLeg', 'parlayId' => $evening, 'leg' => $mk('p1', 'reb', 'over', 2.5, $ev1)])), '409 DUPLICATE:'));
        $check('db: same player + market twice in one parlay refused', str_starts_with($err(fn () => $A->apply(['action' => 'addLeg', 'parlayId' => $sunday, 'leg' => $mk('p1', 'reb', 'under', 2.5, $ev1)])), '409'));
        $extra = $A->apply(['action' => 'addLeg', 'parlayId' => $evening, 'leg' => $mk('p1', 'reb', 'over', 2.5, $ev1), 'allowDuplicate' => true])['legId'];
        $check('db: … and is allowed when explicitly confirmed', count($find($A->list(false), $evening)['legs']) === 4);
        $A->apply(['action' => 'removeLeg', 'legId' => $extra]);
        $check('db: remove a leg', count($find($A->list(false), $evening)['legs']) === 3);
        $p6 = array_values(array_filter($find($A->list(false), $evening)['legs'], fn ($l) => $l['playerId'] === $playerId('p6')))[0]['id'];
        $A->apply(['action' => 'moveLeg', 'legId' => $p6, 'toParlayId' => $sunday]);
        $l = $A->list(false);
        $check('db: move a leg between parlays (4 + 2)', count($find($l, $sunday)['legs']) === 4 && count($find($l, $evening)['legs']) === 2);
        $A->apply(['action' => 'moveLeg', 'legId' => $p6, 'toParlayId' => $evening]);
        $A->apply(['action' => 'rename', 'id' => $evening, 'name' => '  Evening   Picks ']);
        $check('db: rename (spaces tidied)', $find($A->list(false), $evening)['name'] === 'Evening Picks');
        $check('db: empty name refused', str_starts_with($err(fn () => $A->apply(['action' => 'rename', 'id' => $evening, 'name' => ' '])), '400'));

        // 4. One game live, a leg still open → the parent stays pending.
        $box($ev1, 'in_progress', ['p1' => ['reb' => 6], 'p2' => ['pts' => 2], 'p3' => ['reb' => 1]]);
        $l = $A->list(true);
        $sp = $find($l, $sunday);
        $check('db: mid-game, the over already past its line settles as won', $sp['legs'][0]['result'] === 'won' && $sp['legs'][0]['resultSource'] === 'auto');
        $check('db: unders still open mid-game → parlay pending, 1/3 resolved', $sp['status'] === 'pending' && $sp['legsResolved'] === 1);
        $check('db: live value shown on open legs', $sp['legs'][1]['value'] === 2.0);

        // 2. All three legs win → ONE parlay win.
        $box($ev1, 'final', ['p1' => ['reb' => 6], 'p2' => ['pts' => 4], 'p3' => ['reb' => 2]]);
        $l = $A->list(true);
        $sp = $find($l, $sunday);
        $check('db: three winning legs → the parlay is won', $sp['status'] === 'won' && $sp['legsResolved'] === 3 && $sp['settledAt'] !== null);
        $check('db: counted as ONE parlay win, not three', $l['stats']['won'] === 1 && $l['stats']['total'] === 2);
        $check('db: final score on each leg', $sp['legs'][0]['game']['homeScore'] === 117 && $sp['legs'][0]['game']['status'] === 'final');
        $settledAt = $sp['settledAt'];
        $l2 = $A->list(true);
        $check('db: reading again does not settle twice (same record, same time)', $l2['stats']['won'] === 1 && $find($l2, $sunday)['settledAt'] === $settledAt);
        $check('db: a settled parlay cannot gain legs', str_starts_with($err(fn () => $A->apply(['action' => 'addLeg', 'parlayId' => $sunday, 'leg' => $mk('p8', 'pts', 'over', 9.5, $ev1)])), '409'));
        $check('db: a settled parlay cannot lose legs', str_starts_with($err(fn () => $A->apply(['action' => 'removeLeg', 'legId' => $sp['legs'][0]['id']])), '409'));

        // 3. One leg loses → ONE parlay loss.
        $box($ev2, 'final', ['p4' => ['ast' => 5], 'p5' => ['pts' => 12], 'p6' => ['reb' => 9]]);
        $l = $A->list(true);
        $check('db: one losing leg → the parlay is lost', $find($l, $evening)['status'] === 'lost');
        $check('db: record 1 won, 1 lost, win rate 50%', $l['stats']['won'] === 1 && $l['stats']['lost'] === 1 && $l['stats']['winRate'] === 0.5);
        $check('db: leg hit rate is separate: 5 of 6 legs hit', $l['stats']['legs']['won'] === 5 && $l['stats']['legs']['lost'] === 1 && abs($l['stats']['legs']['hitRate'] - 0.8333) < 0.001);

        // 9. Two winning parlays = TWO wins (never one per leg).
        $ev3 = 't' . random_int(100000, 999999);
        $c = $A->apply(['action' => 'create', 'name' => 'Late', 'legs' => [$mk('q1', 'pts', 'over', 9.5, $ev3), $mk('q2', 'pts', 'over', 9.5, $ev3), $mk('q3', 'pts', 'over', 9.5, $ev3)]])['id'];
        $box($ev3, 'final', ['q1' => ['pts' => 10], 'q2' => ['pts' => 22], 'q3' => ['pts' => 15]]);
        $l = $A->list(true);
        $check('db: two winning three-leg parlays = 2 parlay wins (legs: 8 hit)', $l['stats']['won'] === 2 && $l['stats']['legs']['won'] === 8);

        // 5. Push / void combinations.
        $ev4 = 't' . random_int(100000, 999999);
        $v = $A->apply(['action' => 'create', 'name' => 'Voids', 'legs' => [$mk('r1', 'pts', 'over', 9.5, $ev4), $mk('r2', 'pts', 'over', 10, $ev4)]])['id'];
        $box($ev4, 'final', ['r2' => ['pts' => 10]]); // r1 did not play, r2 lands on 10
        $vp = $find($A->list(true), $v);
        $check('db: did-not-play leg void + whole-number line landed on → push parlay (not a win)', $vp['legs'][0]['result'] === 'void' && $vp['legs'][1]['result'] === 'push' && $vp['status'] === 'push');
        $ev5 = 't' . random_int(100000, 999999);
        $w = $A->apply(['action' => 'create', 'name' => 'Void and win', 'legs' => [$mk('s1', 'pts', 'over', 9.5, $ev5), $mk('s2', 'pts', 'over', 9.5, $ev5)]])['id'];
        $db->prepare('REPLACE INTO live_event_stats (sport, event_id, status, players, fetched_at) VALUES (?,?,?,?,?)')->execute(['NBA', $ev5, 'final', json_encode([$playerId('s2') => ['pts' => 14]]), gmdate('Y-m-d H:i:s')]);
        $check('db: a void leg does not cost the parlay: void + won → won', $find($A->list(true), $w)['status'] === 'won');
        $ev6 = 't' . random_int(100000, 999999);
        $x = $A->apply(['action' => 'create', 'name' => 'Postponed', 'legs' => [$mk('u1', 'pts', 'over', 9.5, $ev6), $mk('u2', 'pts', 'under', 9.5, $ev6)]])['id'];
        $box($ev6, 'postponed', []);
        $l = $A->list(true);
        $check('db: postponed game → every leg void → parlay void', $find($l, $x)['status'] === 'void');
        $check('db: push / void parlays are not wins or losses', $l['stats']['won'] === 3 && $l['stats']['lost'] === 1 && $l['stats']['push'] === 1 && $l['stats']['void'] === 1);

        // Manual results: a hand-set result is not overwritten; correcting a settled parlay keeps one record.
        $ev7 = 't' . random_int(100000, 999999);
        $m = $A->apply(['action' => 'create', 'name' => 'Manual', 'legs' => [$mk('m1', 'pts', 'over', 9.5, $ev7), $mk('m2', 'pts', 'over', 9.5, $ev7)]])['id'];
        $ml = $find($A->list(true), $m)['legs'];
        $A->apply(['action' => 'setLegResult', 'legId' => $ml[0]['id'], 'result' => 'void']);
        $box($ev7, 'final', ['m1' => ['pts' => 30], 'm2' => ['pts' => 12]]);
        $mp = $find($A->list(true), $m);
        $check('db: a leg you set by hand is not overwritten by the box score', $mp['legs'][0]['result'] === 'void' && $mp['legs'][0]['resultSource'] === 'manual' && $mp['status'] === 'won');
        $before = $A->list(false)['stats'];
        $A->apply(['action' => 'setLegResult', 'legId' => $mp['legs'][1]['id'], 'result' => 'lost']);
        $after = $A->list(true)['stats'];
        $check('db: correcting a settled leg moves the one record from won to lost', $after['won'] === $before['won'] - 1 && $after['lost'] === $before['lost'] + 1 && $after['total'] === $before['total']);

        // Demo legs never auto-settle and stay out of the record.
        $ev8 = 't' . random_int(100000, 999999);
        $Ademo = new Parlays($db, $tag . ':a', null, true);
        $d = $Ademo->apply(['action' => 'create', 'name' => 'Demo', 'legs' => [$mk('d1', 'pts', 'over', 9.5, $ev8)]])['id'];
        $box($ev8, 'final', ['d1' => ['pts' => 30]]);
        $l = $A->list(true);
        $check('db: a demo leg is never settled from a box score', $find($l, $d)['legs'][0]['result'] === 'pending' && $find($l, $d)['demo'] === true);
        $check('db: demo parlays are left out of the record', $l['stats']['demoExcluded'] === 1 && $l['stats']['total'] === 7);

        // D5/P3 late picks: checked against the server's start time with the real clock.
        $L = new Parlays($db, $tag . ':late');
        $evL = 't' . random_int(100000, 999999);   // started 3 h ago (ensureGame)
        $late = $err(fn () => $L->apply(['action' => 'create', 'name' => 'Late', 'legs' => [$mk('l1', 'pts', 'over', 9.5, $evL)]]));
        $check('db: a live leg after the server-verified start is refused (lines closed)', str_starts_with($late, '422') && str_contains($late, 'lines are closed'));
        $spoof = $mk('l1', 'pts', 'over', 9.5, $evL, $future);
        $check('db: a client-supplied future start time cannot bypass the check', str_starts_with($err(fn () => $L->apply(['action' => 'create', 'name' => 'Spoof', 'legs' => [$spoof]])), '422'));
        $check('db: refused late creates leave nothing behind', count($L->list(false)['parlays']) === 0);
        $evOk = 't' . random_int(100000, 999999);
        $db->prepare("INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status) VALUES ('NBA', ?, 'San Antonio Spurs', 'Cleveland Cavaliers', 'SAS', 'CLE', ?, 'upcoming')")
            ->execute([$evOk, gmdate('Y-m-d H:i:s', time() + 3600)]);
        $testEvents[$evOk] = true;
        $ok = $L->apply(['action' => 'create', 'name' => 'On time', 'legs' => [$mkRaw('l2', 'reb', 'over', 5.5, $evOk, $future)]])['id'];
        $check('db: a leg before the start is accepted and not late', $find($L->list(false), $ok)['legs'][0]['late'] === false);
        $addLate = $err(fn () => $L->apply(['action' => 'addLeg', 'parlayId' => $ok, 'leg' => $mk('l3', 'ast', 'over', 3.5, $evL)]));
        $check('db: adding a leg for a started game is refused', str_starts_with($addLate, '422'));
        $hist = $L->apply(['action' => 'create', 'name' => 'Historical', 'historical' => true, 'legs' => [$mk('l4', 'pts', 'over', 9.5, $evL)]])['id'];
        $h = $find($L->list(false), $hist);
        $check('db: explicit historical logging keeps the late leg, marked late', $h !== null && $h['late'] === true && $h['legs'][0]['late'] === true);
        $box($evL, 'final', ['l4' => ['pts' => 20]]);
        $hl = $L->list(true);
        $check('db: a historical parlay still settles from the box score', $find($hl, $hist)['status'] === 'won');
        $check('db: historical (late) parlays are left out of the record', $hl['stats']['won'] === 0 && $hl['stats']['lateExcluded'] === 1 && $hl['stats']['legs']['won'] === 0);
        $check('db: the on-time parlay still counts', $hl['stats']['total'] === 1);

        // Transactions: a failing create leaves nothing behind.
        $n = count($A->list(false)['parlays']);
        $err(fn () => $A->apply(['action' => 'create', 'name' => 'Half', 'legs' => [$mk('h1', 'pts', 'over', 9.5, $ev8), ['bad' => 1]]]));
        $check('db: an invalid leg rejects the whole create', count($A->list(false)['parlays']) === $n);

        // Delete.
        $A->apply(['action' => 'delete', 'id' => $x]);
        $q = $db->prepare('SELECT COUNT(*) FROM parlay_legs WHERE parlay_id = ?');
        $q->execute([$x]);
        $check('db: delete removes the parlay and its legs', $find($A->list(false), $x) === null && (int) $q->fetchColumn() === 0);
    } finally {
        $db->prepare('DELETE l FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id WHERE p.owner LIKE ?')->execute([$tag . ':%']);
        $db->prepare('DELETE FROM parlays WHERE owner LIKE ?')->execute([$tag . ':%']);
        $db->prepare("DELETE FROM live_event_stats WHERE sport = 'NBA' AND event_id LIKE 't%' AND players IS NOT NULL AND home_team IN ('San Antonio Spurs', '')")->execute();
        $db->prepare('DELETE FROM players WHERE id LIKE ?')->execute([$tag . '-%']);
        foreach (array_merge(array_keys($testEvents), array_filter([$evG ?? null, $evX ?? null])) as $e) {
            $db->prepare("DELETE FROM games WHERE sport = 'NBA' AND event_id = ?")->execute([$e]);
        }
        if (isset($evF)) {
            $db->prepare("DELETE FROM games WHERE sport = 'UFC' AND event_id = ?")->execute([$evF]);
        }
    }
}

echo $db !== null ? "\ndatabase tests: {$dbChecks} ran\n" : "\ndatabase tests: 0 ran (skipped)\n";
echo $fails ? "\n$fails FAILED\n" : ($db !== null ? "\nall passed\n" : "\nall rule tests passed (database tests skipped)\n");
exit($fails ? 1 : 0);
