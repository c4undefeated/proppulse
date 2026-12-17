<?php
/**
 * PropLine player identity resolution against a disposable MySQL database.
 *
 *   PP_DB_DISPOSABLE=1 PP_DB_HOST=127.0.0.1 PP_DB_NAME=proppulse_test ... php tests/propline-players.php
 *
 * Refuses non-local / non-disposable databases. The transaction is always rolled back.
 */
declare(strict_types=1);

require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/sync.php';

$fails = 0;
$check = static function (string $label, bool $ok) use (&$fails): void {
    echo ($ok ? 'ok   ' : 'FAIL ') . $label . "\n";
    $fails += $ok ? 0 : 1;
};

$host = (string) (getenv('PP_DB_HOST') ?: DB_HOST);
$safe = getenv('PP_DB_DISPOSABLE') === '1'
    && in_array($host, ['127.0.0.1', 'localhost', '::1'], true)
    && (string) DB_NAME !== '';
if (!$safe) {
    echo "SKIPPED database tests (requires PP_DB_DISPOSABLE=1 and a local throwaway MySQL database)\n";
    if (getenv('PP_REQUIRE_DB_TESTS') === '1') {
        echo "FAIL PP_REQUIRE_DB_TESTS=1 but the database is not marked disposable\n";
        exit(1);
    }
    exit(0);
}

$db = pp_db();
$tag = 'plr-' . bin2hex(random_bytes(4));
$tradeId = $tag . '-trade';
$alexBos = $tag . '-alex-bos';
$alexTor = $tag . '-alex-tor';
$tradePropLineId = 'nhl:pp' . bin2hex(random_bytes(4));
$alexName = $tag . ' Alex Smith';

$db->beginTransaction();
try {
    $insert = $db->prepare(
        'INSERT INTO players (id, sport, first_name, last_name, full_name, team, team_name, position, markets,
                              is_tracked, auto_tracked, propline_id)
         VALUES (?, \'NHL\', ?, ?, ?, ?, ?, \'C\', \'sog\', 1, 0, ?)'
    );
    $insert->execute([$tradeId, 'Trade', 'Target', 'Trade Target', 'TOR', 'Toronto Maple Leafs', $tradePropLineId]);
    $insert->execute([$alexBos, $tag, 'Alex', $alexName, 'BOS', 'Boston Bruins', null]);
    $insert->execute([$alexTor, $tag, 'Alex', $alexName, 'TOR', 'Toronto Maple Leafs', null]);

    $resolver = new PropLinePlayers($db, new SyncLogger(true));
    $trade = $resolver->resolve('NHL', [[
        'player' => 'Trade Target', 'market' => 'sog', 'plId' => $tradePropLineId, 'plTeam' => 'Colorado Avalanche',
    ]], true);
    $team = $db->prepare('SELECT team, team_name FROM players WHERE id = ?');
    $team->execute([$tradeId]);
    $tradeTeam = $team->fetch(PDO::FETCH_ASSOC) ?: [];
    $check('stable PropLine ID refreshes a curated player team after a trade',
        ($trade['rows'][0]['playerId'] ?? null) === $tradeId
        && ($tradeTeam['team'] ?? null) === 'COL'
        && ($tradeTeam['team_name'] ?? null) === 'Colorado Avalanche');

    $ambiguous = $resolver->resolve('NHL', [[
        'player' => $alexName, 'market' => 'sog', 'plId' => null, 'plTeam' => null,
    ]], true);
    $count = $db->prepare('SELECT COUNT(*) FROM players WHERE sport = \'NHL\' AND full_name = ?');
    $count->execute([$alexName]);
    $check('same-name players with no provider ID or team are left unresolved',
        ($ambiguous['rows'][0]['playerId'] ?? null) === null
        && $ambiguous['added'] === 0
        && (int) $count->fetchColumn() === 2);

    $teamMatched = $resolver->resolve('NHL', [[
        'player' => $alexName, 'market' => 'sog', 'plId' => null, 'plTeam' => 'Toronto Maple Leafs',
    ]], true);
    $check('a known team disambiguates players with the same display name',
        ($teamMatched['rows'][0]['playerId'] ?? null) === $alexTor);

} catch (Throwable $e) {
    $fails++;
    echo 'FAIL unexpected exception: ' . $e->getMessage() . "\n";
} finally {
    if ($db->inTransaction()) {
        $db->rollBack();
    }
}

echo $fails ? "\n$fails FAILED\n" : "\nall PropLine player identity tests passed\n";
exit($fails ? 1 : 0);
