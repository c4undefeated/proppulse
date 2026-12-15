<?php
/**
 * GET /api/coverage.php — public, counts only: what PropPulse has from PropLine right now, per league.
 * Used by the landing page so its league claims match the live data. No prices, players or lines.
 *
 * 200 → { ok, source: "mysql"|"mock", latestAt, leagues: [{ sport, props, sharpProps, books, games }] }
 *   props       player × market with at least one current sportsbook price, game not started
 *   sharpProps  of those, how many Pinnacle prices (needed for no-vig fair odds)
 *   books       sportsbooks quoting at least one of those props
 *   games       upcoming games / fights with moneyline, spread or total quotes (next 8 days)
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $out = [];
    foreach (PP_SPORTS as $s) {
        $out[$s] = ['sport' => $s, 'props' => 0, 'sharpProps' => 0, 'books' => 0, 'games' => 0];
    }
    if (USE_MOCK_DATA) {
        return ['ok' => true, 'source' => 'mock', 'latestAt' => null, 'leagues' => array_values($out)];
    }
    $db = pp_db();
    $rows = $db->query(
        "SELECT p.sport, COUNT(DISTINCT c.player_id, c.market) AS props,
                COUNT(DISTINCT CASE WHEN c.book = 'pinnacle' THEN CONCAT(c.player_id, '|', c.market) END) AS sharp,
                COUNT(DISTINCT c.book) AS books
           FROM prop_odds_current c JOIN players p ON p.id = c.player_id
          WHERE c.commence_time > UTC_TIMESTAMP()
          GROUP BY p.sport"
    )->fetchAll();
    foreach ($rows as $r) {
        if (isset($out[$r['sport']])) {
            $out[$r['sport']]['props'] = (int) $r['props'];
            $out[$r['sport']]['sharpProps'] = (int) $r['sharp'];
            $out[$r['sport']]['books'] = (int) $r['books'];
        }
    }
    $games = $db->query(
        "SELECT g.sport, COUNT(DISTINCT g.event_id) AS n FROM games g JOIN game_lines l ON l.sport = g.sport AND l.event_id = g.event_id
          WHERE g.commence_time > UTC_TIMESTAMP() AND g.commence_time < UTC_TIMESTAMP() + INTERVAL 8 DAY GROUP BY g.sport"
    )->fetchAll();
    foreach ($games as $r) {
        if (isset($out[$r['sport']])) {
            $out[$r['sport']]['games'] = (int) $r['n'];
        }
    }
    $latest = $db->query('SELECT MAX(captured_at) FROM prop_odds_current')->fetchColumn();
    return [
        'ok' => true,
        'source' => 'mysql',
        'latestAt' => $latest ? gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($latest . ' UTC')) : null,
        'leagues' => array_values($out),
    ];
});
