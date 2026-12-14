<?php
/**
 * GET /api/search-players.php — global cross-league player search (powers the ⌘K palette).
 *
 *   ?q=judge            name, team code/name, position or league ("soccer", "mma", "LAD", "SP")
 *   ?sport=all|NFL|NBA|MLB|NHL|EPL|UFC   (default all)
 *   ?limit=1..50        (default 20)
 *
 * An empty q returns the top tracked players by primary-prop Edge Score (the palette's
 * default list). MySQL mode runs a prepared PDO LIKE query over players.full_name,
 * team_name, team, position and sport; USE_MOCK_DATA = true filters the mock dataset.
 *
 * 200 → { ok, source, generatedAt, query, sport, count, counts: {NFL: n, …},
 *         results: [{ id, name, sport, team, teamName, position, jersey, teamColor, teamColorAlt,
 *                     status, nextGame, score,
 *                     primary: { market, line, side, best: {book, odds, line}, l10, edge } | null }] }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $repo = pp_repo();
    $q = trim((string) pp_param('q', ''));
    if (mb_strlen($q) > 64) {
        throw new ApiError('q must be at most 64 characters');
    }
    $sport = pp_sport_param();
    $limit = pp_int_param('limit', 20, 1, 50);

    // Matches across every league (for the filter-pill counts), then narrowed to ?sport.
    if ($q === '') {
        $all = array_map(fn ($p) => ['player' => $p, 'score' => 0.0], $repo->players());
    } else {
        $all = $repo->searchPlayers($q, null, 200);
    }
    $counts = array_fill_keys(PP_SPORTS, 0);
    foreach ($all as $r) {
        $counts[$r['player']['sport']]++;
    }
    $matches = $sport === null ? $all : array_values(array_filter($all, fn ($r) => $r['player']['sport'] === $sport));

    // Primary prop (the player's first market) with best side, best price and Edge Score.
    $defense = [];
    $primary = function (array $p) use ($repo, &$defense): ?array {
        $market = $p['markets'][0] ?? null;
        if ($market === null) {
            return null;
        }
        $prop = $repo->props(null, $market, $p['id'])[0] ?? null;
        if ($prop === null) {
            return null;
        }
        $logs = $repo->logs($p['id'], null, 20);
        $line = (float) $prop['line'];
        $pick = fn (string $side) => [
            'side' => $side,
            'l10' => pp_summarize(array_slice($logs, 0, 10), $market, $line, $side),
            'l20' => pp_summarize(array_slice($logs, 0, 20), $market, $line, $side),
        ];
        $o = $pick('over');
        $u = $pick('under');
        $c = ($o['l10']['rate'] + $o['l20']['rate'] * 0.5) >= ($u['l10']['rate'] + $u['l20']['rate'] * 0.5) ? $o : $u;
        $best = pp_best_price($prop, $c['side']);
        if ($best === null) {
            return null;
        }
        if (!isset($defense[$p['sport']])) {
            $defense[$p['sport']] = [];
            foreach ($repo->defense($p['sport']) as $d) {
                $defense[$p['sport']][$d['team'] . ':' . $d['position']] = $d['ranks'];
            }
        }
        $rank = $defense[$p['sport']][$p['nextGame']['opponent'] . ':' . $p['position']][$market] ?? null;
        return [
            'market' => $market,
            'line' => $line,
            'side' => $c['side'],
            'best' => $best,
            'l10' => $c['l10'],
            'rank' => $rank,
            'edge' => $c['l10']['total'] === 0 ? null : pp_edge_score($c['l10']['rate'], $rank, PP_TEAM_COUNT[$p['sport']], $c['side'], (float) $best['odds']),
        ];
    };

    $rows = [];
    // Default list: rank by edge, so every candidate needs its primary prop first.
    $pool = $q === '' ? $matches : array_slice($matches, 0, $limit);
    foreach ($pool as $r) {
        $p = $r['player'];
        $rows[] = [
            'id' => $p['id'],
            'name' => $p['name'],
            'firstName' => $p['firstName'],
            'lastName' => $p['lastName'],
            'sport' => $p['sport'],
            'team' => $p['team'],
            'teamName' => $p['teamName'],
            'position' => $p['position'],
            'jersey' => $p['jersey'],
            'status' => $p['status'],
            'teamColor' => $p['teamColor'],
            'teamColorAlt' => $p['teamColorAlt'],
            'nextGame' => $p['nextGame'],
            'score' => round($r['score'], 3),
            'primary' => $primary($p),
        ];
    }
    if ($q === '') {
        usort($rows, fn ($a, $b) => ($b['primary']['edge']['score'] ?? -1) <=> ($a['primary']['edge']['score'] ?? -1));
        $rows = array_slice($rows, 0, $limit);
    }

    return [
        'ok' => true,
        'source' => $repo->source(),
        'generatedAt' => $repo->generatedAt(),
        'query' => $q,
        'sport' => $sport ?? 'all',
        'count' => count($rows),
        'counts' => ['all' => count($all)] + $counts,
        'results' => $rows,
    ];
});
