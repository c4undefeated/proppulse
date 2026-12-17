<?php
/**
 * GET /api/get-leaders.php — server-ranked Prop Leaders / Edge Feed (cheat sheet).
 *
 *   ?sport=all|NFL|NBA|MLB|NHL|EPL|UFC   ?market=pts   ?side=best|over|under (default best)
 *   ?sort=edge|l10|l20|streak|move (default edge)   ?limit=1..100 (default 25)
 *
 * 200 → { ok, source, generatedAt, count, leaders: [{ propId, playerId, name, team, position,
 *          market, line, openLine, side, l5, l10, l20, rank, best, edge, recent[] }] }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $repo = pp_repo();
    $sport = pp_sport_param();
    $market = pp_market_param();
    $limit = pp_int_param('limit', 25, 1, 100);
    $sideParam = pp_param('side', 'best');
    $sort = pp_param('sort', 'edge');
    if (!in_array($sideParam, ['best', 'over', 'under'], true)) {
        throw new ApiError('side must be best, over or under');
    }
    if (!in_array($sort, ['edge', 'l10', 'l20', 'streak', 'move'], true)) {
        throw new ApiError('sort must be edge, l10, l20, streak or move');
    }

    $players = [];
    foreach ($repo->players($sport) as $p) {
        $players[$p['id']] = $p;
    }
    $logsByPlayer = [];
    foreach ($repo->logs(null, $sport, 20) as $l) {
        $logsByPlayer[$l['playerId']][] = $l;
    }
    $ranks = [];
    foreach ($repo->defense($sport) as $d) {
        $ranks[$d['sport'] . ':' . $d['team'] . ':' . $d['position']] = $d['ranks'];
    }

    $rows = [];
    foreach ($repo->props($sport, $market) as $prop) {
        $player = $players[$prop['playerId']] ?? null;
        if ($player === null) {
            continue;
        }
        // Started games (lines closed) and unreliable props never rank (api/lib/repository.php warnings).
        if (array_intersect($prop['warnings'] ?? [], ['started', 'team-mismatch', 'history-incomplete'])) {
            continue;
        }
        $logs = $logsByPlayer[$player['id']] ?? [];
        $line = (float) $prop['line'];
        $pick = function (string $side) use ($logs, $prop, $line): array {
            return [
                'side' => $side,
                'l5' => pp_summarize(array_slice($logs, 0, 5), $prop['market'], $line, $side),
                'l10' => pp_summarize(array_slice($logs, 0, 10), $prop['market'], $line, $side),
                'l20' => pp_summarize(array_slice($logs, 0, 20), $prop['market'], $line, $side),
            ];
        };
        if ($sideParam === 'best') {
            $o = $pick('over');
            $u = $pick('under');
            $chosen = ($o['l10']['rate'] + $o['l20']['rate'] * 0.5) >= ($u['l10']['rate'] + $u['l20']['rate'] * 0.5) ? $o : $u;
        } else {
            $chosen = $pick($sideParam);
        }
        $rank = $ranks[$player['sport'] . ':' . $player['nextGame']['opponent'] . ':' . $player['position']][$prop['market']] ?? null;
        $best = pp_best_price($prop, $chosen['side']);
        if ($best === null) {
            continue;
        }
        $rows[] = [
            'propId' => $prop['id'],
            'playerId' => $player['id'],
            'name' => $player['name'],
            'team' => $player['team'],
            'position' => $player['position'],
            'sport' => $player['sport'],
            'opponent' => $player['nextGame']['opponent'],
            'market' => $prop['market'],
            'line' => $line,
            'openLine' => (float) $prop['openLine'],
            'move' => round($line - (float) $prop['openLine'], 1),
            'side' => $chosen['side'],
            'l5' => $chosen['l5'],
            'l10' => $chosen['l10'],
            'l20' => $chosen['l20'],
            'rank' => $rank,
            'best' => $best,
            'edge' => $chosen['l10']['total'] === 0 ? null : pp_edge_score($chosen['l10']['rate'], $rank, PP_TEAM_COUNT[$player['sport']], $chosen['side'], (float) $best['odds']),
            'recent' => array_map(fn ($l) => $l['stats'][$prop['market']] ?? 0, array_slice($logs, 0, 10)),
        ];
    }

    $cmp = [
        'edge' => fn ($a, $b) => ($b['edge']['score'] ?? -1) <=> ($a['edge']['score'] ?? -1),
        'l10' => fn ($a, $b) => [$b['l10']['rate'], $b['l20']['rate']] <=> [$a['l10']['rate'], $a['l20']['rate']],
        'l20' => fn ($a, $b) => [$b['l20']['rate'], $b['l10']['rate']] <=> [$a['l20']['rate'], $a['l10']['rate']],
        'streak' => fn ($a, $b) => [$b['l20']['streak'], $b['edge']['score'] ?? -1] <=> [$a['l20']['streak'], $a['edge']['score'] ?? -1],
        'move' => fn ($a, $b) => abs($b['move'] / max($b['openLine'], 0.5)) <=> abs($a['move'] / max($a['openLine'], 0.5)),
    ][$sort];
    usort($rows, $cmp);

    $rows = array_slice($rows, 0, $limit);
    return [
        'ok' => true,
        'source' => $repo->source(),
        'generatedAt' => $repo->generatedAt(),
        'count' => count($rows),
        'leaders' => $rows,
    ];
});
