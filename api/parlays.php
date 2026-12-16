<?php
/**
 * GET /api/parlays.php — the signed-in member's named parlays, newest first, with the parlay record.
 *
 * Before answering, pending legs whose game is final (or decided early: an over already past its
 * line, an under already past it) are settled from the cached box score, and their parlays'
 * statuses recomputed, in one transaction per parlay (see lib/parlays.php). Demo mode never
 * settles anything.
 *
 * 200 → { ok, demo, parlays: [{ id, name, status: open|pending|won|lost|push|void, legsTotal,
 *          legsResolved, demo, createdAt, settledAt, legs: [{ id, playerId, playerName, sport, team,
 *          opponent, market, side, line, odds, book, custom, eventId, startsAt, demo,
 *          result: pending|won|lost|push|void, resultSource: auto|manual|null, value, settledAt,
 *          game: { status, homeTeam, awayTeam, homeScore, awayScore } | null }] }],
 *        stats: { total, open, pending, won, lost, push, void, winRate,
 *                 legs: { total, won, lost, push, void, pending, hitRate }, demoExcluded } }
 * 401 when not signed in with an active membership; 403 for the operator token (no account).
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/parlays.php';

pp_run(function (): array {
    $owner = Parlays::ownerKey(pp_current_member());
    if ($owner === null) {
        throw new ApiError('Parlays belong to a signed-in account', 403);
    }
    try {
        $live = USE_MOCK_DATA ? null : new LiveStats(pp_db(), new HttpClient());
        $data = (new Parlays(pp_db(), $owner))->list(!USE_MOCK_DATA, $live);
    } catch (PDOException $e) {
        error_log('[PropPulse] parlays: ' . $e->getMessage());
        throw new ApiError('Database unavailable', 503);
    }
    return ['ok' => true, 'demo' => USE_MOCK_DATA] + $data;
}, 'GET', false);
