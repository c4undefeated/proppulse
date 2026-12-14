<?php
/**
 * GET /api/get-player-logs.php
 *
 * Single player:  ?player_id=chase[&market=rec_yds][&limit=20][&split=wo-higgins][&line=86.5][&side=over]
 *   200 → { ok, source, player, logs[], splits[], defense[], summary? }
 *   `summary` (hit rate / avg / median / streak) is included when market is given; it uses
 *   `line` (default: current consensus line) and `side` (over|under, default over).
 *
 * Everything:     ?player_id=all[&sport=NBA][&limit=20]
 *   200 → { ok, source, count, logs[], defense[] }      (used by the SPA on load)
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $repo = pp_repo();
    $playerId = pp_player_id_param(true);
    $limit = pp_int_param('limit', (int) LOGS_PER_PLAYER, 1, 100);

    if ($playerId === 'all') {
        $sport = pp_sport_param();
        $logs = $repo->logs(null, $sport, $limit);
        return [
            'ok' => true,
            'source' => $repo->source(),
            'count' => count($logs),
            'logs' => $logs,
            'defense' => $repo->defense($sport),
        ];
    }

    $player = $repo->players(null, $playerId)[0] ?? null;
    if ($player === null) {
        throw new ApiError('Player not found', 404);
    }

    $logs = $repo->logs($playerId, null, $limit);
    $split = pp_param('split');
    if ($split !== null && $split !== 'all') {
        $valid = array_column($player['splits'], 'id');
        if (!in_array($split, $valid, true)) {
            throw new ApiError('Unknown split for this player. Valid: all, ' . implode(', ', $valid));
        }
        $logs = array_values(array_filter($logs, fn ($l) => in_array($split, $l['absences'], true)));
    }

    $response = [
        'ok' => true,
        'source' => $repo->source(),
        'player' => $player,
        'splits' => $player['splits'],
        'count' => count($logs),
        'logs' => $logs,
        'defense' => $repo->defense($player['sport'], $player['nextGame']['opponent']),
    ];

    $market = pp_market_param();
    if ($market !== null) {
        if (!in_array($market, $player['markets'], true)) {
            throw new ApiError("{$player['name']} has no $market market");
        }
        $side = pp_param('side', 'over');
        if (!in_array($side, ['over', 'under'], true)) {
            throw new ApiError('side must be over or under');
        }
        $prop = $repo->props(null, $market, $playerId)[0] ?? null;
        $lineParam = pp_param('line');
        if ($lineParam !== null && !is_numeric($lineParam)) {
            throw new ApiError('line must be numeric');
        }
        $line = $lineParam !== null ? (float) $lineParam : ($prop ? (float) $prop['line'] : null);
        if ($line !== null) {
            $response['summary'] = ['market' => $market, 'line' => $line, 'side' => $side] + pp_summarize($logs, $market, $line, $side);
        }
    }

    return $response;
});
