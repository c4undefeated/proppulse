<?php
/**
 * GET /api/live-stats.php?events=NFL:53195,NBA:9101 — live / final box scores for the games of
 * the legs in a slip or in My Picks (see lib/live.php for the source and its quota guards).
 *
 * 200 → { ok, events: [{ sport, eventId, status, startsAt?, homeTeam?, awayTeam?, homeScore?,
 *          awayScore?, fetchedAt?, players: { <playerId>: { <statKey>: value } } }] }
 *   status: upcoming | in_progress | final | postponed | cancelled | … | unknown
 *   players: only tracked players, stats in PropPulse keys (combined markets included).
 * Live mode only; demo mode answers 200 with an empty list.
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/live.php';

pp_run(function (): array {
    $raw = (string) pp_param('events', '');
    $wanted = [];
    foreach (array_slice(array_unique(array_filter(array_map('trim', explode(',', $raw)))), 0, 16) as $item) {
        [$sport, $id] = array_pad(explode(':', $item, 2), 2, '');
        $sport = strtoupper($sport);
        if (!in_array($sport, PP_SPORTS, true) || !preg_match('/^[A-Za-z0-9_-]{1,32}$/', $id)) {
            throw new ApiError('events must be a comma-separated list of SPORT:eventId (e.g. NFL:53195)');
        }
        $wanted[] = ['sport' => $sport, 'eventId' => $id];
    }
    if (USE_MOCK_DATA || !$wanted) {
        pp_json(['ok' => true, 'events' => []], 200, false);
    }
    try {
        $events = (new LiveStats(pp_db(), new HttpClient()))->get($wanted);
    } catch (PDOException $e) {
        error_log('[PropPulse] live-stats: ' . $e->getMessage());
        throw new ApiError('Database unavailable', 503);
    }
    pp_json(['ok' => true, 'events' => $events], 200, false);
    return [];
});
