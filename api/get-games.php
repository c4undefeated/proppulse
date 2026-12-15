<?php
/**
 * GET /api/get-games.php
 *
 * The Games tab: games from 18 hours ago to 8 days ahead with their status / score and the
 * moneyline, spread and total each book quotes (with the line's open). Live data only: in demo
 * mode the list is empty and `source` says so, never simulated game lines.
 *
 *   ?sport=all|NFL|NBA|MLB|NHL|EPL|UFC     (default all)
 *
 * 200 → { ok, source, generatedAt, games: [{ sport, eventId, home, away, homeAbbr, awayAbbr, startsAt,
 *         status, homeScore, awayScore, linesAt, lines: [{ book, market, side, point, price, openPoint, openPrice }] }] }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $sport = pp_sport_param();
    if (USE_MOCK_DATA) {
        return ['ok' => true, 'source' => 'mock', 'generatedAt' => null, 'games' => []];
    }
    $db = pp_db();
    $iso = fn (?string $utc) => $utc === null ? null : gmdate('c', strtotime($utc . ' UTC'));
    $args = [];
    $where = 'commence_time BETWEEN UTC_TIMESTAMP() - INTERVAL 18 HOUR AND UTC_TIMESTAMP() + INTERVAL 8 DAY';
    if ($sport !== null) {
        $where .= ' AND sport = ?';
        $args[] = $sport;
    }
    $q = $db->prepare("SELECT * FROM games WHERE $where ORDER BY commence_time, sport, event_id LIMIT 400");
    $q->execute($args);
    $games = [];
    foreach ($q->fetchAll() as $g) {
        $games[$g['sport'] . ':' . $g['event_id']] = [
            'sport' => $g['sport'],
            'eventId' => (string) $g['event_id'],
            'home' => $g['home_team'],
            'away' => $g['away_team'],
            'homeAbbr' => $g['home_abbr'],
            'awayAbbr' => $g['away_abbr'],
            'startsAt' => $iso($g['commence_time']),
            'status' => $g['status'],
            'homeScore' => $g['home_score'] === null ? null : (int) $g['home_score'],
            'awayScore' => $g['away_score'] === null ? null : (int) $g['away_score'],
            'linesAt' => $iso($g['lines_at']),
            'lines' => [],
        ];
    }
    if ($games) {
        $l = $db->prepare("SELECT l.* FROM game_lines l JOIN games g ON g.sport = l.sport AND g.event_id = l.event_id WHERE " . str_replace('commence_time', 'g.commence_time', str_replace('sport = ?', 'g.sport = ?', $where)));
        $l->execute($args);
        foreach ($l->fetchAll() as $r) {
            $k = $r['sport'] . ':' . $r['event_id'];
            if (!isset($games[$k])) {
                continue;
            }
            $games[$k]['lines'][] = [
                'book' => $r['book'],
                'market' => $r['market'],
                'side' => $r['side'],
                'point' => $r['point'] === null ? null : (float) $r['point'],
                'price' => (int) $r['price'],
                'openPoint' => $r['open_point'] === null ? null : (float) $r['open_point'],
                'openPrice' => (int) $r['open_price'],
            ];
        }
    }
    $latest = $db->query('SELECT MAX(lines_at) FROM games')->fetchColumn();
    return ['ok' => true, 'source' => 'mysql', 'generatedAt' => $iso($latest ?: null), 'games' => array_values($games)];
});
