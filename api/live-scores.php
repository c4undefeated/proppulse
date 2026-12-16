<?php
/**
 * GET /api/live-scores.php?sport=NBA — members only. Live score, period and clock of a league's
 * games under way, for the Games tab (read from PropLine at most once a minute per league; see
 * lib/live-scores.php for the quota guards).
 *
 * 200 → { ok, sport, fetchedAt, games: [{ eventId, status, homeScore, awayScore, period, clock, scoresAt }] }
 *   period / clock: only while a game is in progress (e.g. "Q3" and "6:02"); null otherwise or
 *   when PropLine sends none (MLB has no clock).
 * Live mode only; demo mode answers 200 with an empty list.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/live-scores.php';

pp_run(function (): array {
    $sport = pp_sport_param();
    if ($sport === null) {
        throw new ApiError('sport must be one of: ' . implode(', ', PP_SPORTS));
    }
    if (USE_MOCK_DATA) {
        pp_json(['ok' => true, 'sport' => $sport, 'fetchedAt' => null, 'games' => []], 200, false);
    }
    try {
        $r = (new LiveScores(pp_db(), new HttpClient()))->get($sport);
    } catch (PDOException $e) {
        error_log('[PropPulse] live-scores: ' . $e->getMessage());
        throw new ApiError('Database unavailable', 503);
    }
    pp_json(['ok' => true, 'sport' => $sport] + $r, 200, false);
    return [];
});
