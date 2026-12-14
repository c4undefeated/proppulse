<?php
/**
 * GET /api/get-props.php
 *
 * Current prop lines with multi-book odds and line movement, plus the players and correlation
 * pairs needed to render them.
 *
 *   ?sport=all|NFL|NBA|MLB|NHL|EPL|UFC     (default all)
 *   ?market=rec_yds        (optional)
 *   ?player_id=chase       (optional)
 *
 * 200 → { ok, source, generatedAt, count, players[], props[], correlations[] }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $sport = pp_sport_param();
    $market = pp_market_param();
    $playerId = pp_player_id_param();
    if ($playerId === 'all') {
        $playerId = null;
    }

    $repo = pp_repo();
    $players = $repo->players($sport, $playerId);
    $props = $repo->props($sport, $market, $playerId);

    // Correlation pairs, enriched with server-computed co-hit stats at current lines.
    $pairs = $repo->correlations($playerId);
    $lines = [];
    $logsByPlayer = [];
    if ($pairs) {
        // Lines for every prop in the sport (the pair's legs may be outside a market/player filter);
        // reuse the list already loaded when nothing narrowed it.
        foreach (($market === null && $playerId === null ? $props : $repo->props($sport)) as $p) {
            $lines[$p['playerId'] . ':' . $p['market']] = (float) $p['line'];
        }
        foreach ($repo->logs(null, $sport, (int) LOGS_PER_PLAYER) as $l) {
            $logsByPlayer[$l['playerId']][] = $l;
        }
    }
    $correlations = [];
    foreach ($pairs as $pair) {
        // When filtered by sport, skip pairs whose legs belong to the other sport.
        if (!isset($logsByPlayer[$pair['legs'][0]['playerId']]) || !isset($logsByPlayer[$pair['legs'][1]['playerId']])) {
            continue;
        }
        $pair['stats'] = pp_co_hit($pair, $logsByPlayer, $lines);
        $correlations[] = $pair;
    }

    return [
        'ok' => true,
        'source' => $repo->source(),
        'generatedAt' => $repo->generatedAt(),
        'count' => count($props),
        'players' => $players,
        'props' => $props,
        'correlations' => $correlations,
    ];
});
