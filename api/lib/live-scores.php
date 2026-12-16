<?php
/**
 * Live score, period and clock for the Games tab: one PropLine GET /v1/sports/{key}/scores per
 * league, shared by every visitor, into the `games` table (see GameLinesSync::scoreRows).
 *
 * Guards, so opening the Games tab cannot spend the daily quota:
 *   - a league is read only while one of its stored games is between LIVE_STATS_LEAD_MINUTES
 *     before its start and LIVE_STATS_HOURS after it and not over yet;
 *   - at most once every LIVE_STATS_SECONDS per league (live_scores_state.fetched_at), and one
 *     request at a time (a named lock);
 *   - no reads once PropLine reports PROPLINE_DAILY_RESERVE + LIVE_STATS_RESERVE or fewer
 *     requests left today (the same reserve live leg tracking keeps).
 */
declare(strict_types=1);

require_once __DIR__ . '/sync.php';
require_once __DIR__ . '/games.php';
require_once __DIR__ . '/providers/propline.php';

final class LiveScores
{
    private const DONE = ['final', 'cancelled', 'postponed', 'retired', 'walkover', 'expired'];

    public function __construct(private PDO $db, private HttpClient $http)
    {
    }

    /** @return array{fetchedAt:?string, games: array<int, array<string, mixed>>} */
    public function get(string $sport): array
    {
        if ($this->due($sport) && PROPLINE_API_KEY !== '' && $this->quotaOk() && $this->lock($sport)) {
            try {
                if ($this->due($sport)) { // another request may have read it while we waited
                    $this->fetch($sport);
                }
            } finally {
                $this->db->query('SELECT RELEASE_LOCK(' . $this->db->quote('pp_live_scores_' . $sport) . ')');
            }
        }
        $q = $this->db->prepare(
            'SELECT event_id, status, home_score, away_score, period, clock, scores_at FROM games
              WHERE sport = ? AND commence_time BETWEEN UTC_TIMESTAMP() - INTERVAL ' . (int) LIVE_STATS_HOURS . ' HOUR
                                                    AND UTC_TIMESTAMP() + INTERVAL ' . (int) LIVE_STATS_LEAD_MINUTES . ' MINUTE
              ORDER BY commence_time'
        );
        $q->execute([$sport]);
        $iso = fn (?string $utc) => $utc === null ? null : gmdate('c', strtotime($utc . ' UTC'));
        $games = array_map(fn ($g) => [
            'eventId' => (string) $g['event_id'],
            'status' => $g['status'],
            'homeScore' => $g['home_score'] === null ? null : (int) $g['home_score'],
            'awayScore' => $g['away_score'] === null ? null : (int) $g['away_score'],
            'period' => $g['period'],
            'clock' => $g['clock'],
            'scoresAt' => $iso($g['scores_at']),
        ], $q->fetchAll());
        $at = $this->db->prepare('SELECT fetched_at FROM live_scores_state WHERE sport = ?');
        $at->execute([$sport]);
        return ['fetchedAt' => $iso($at->fetchColumn() ?: null), 'games' => $games];
    }

    /** A game of this league is under way (by the clock) and the last read is older than the interval. */
    private function due(string $sport): bool
    {
        $q = $this->db->prepare(
            'SELECT 1 FROM games WHERE sport = ? AND status NOT IN (' . implode(',', array_fill(0, count(self::DONE), '?')) . ')
                AND commence_time BETWEEN UTC_TIMESTAMP() - INTERVAL ' . (int) LIVE_STATS_HOURS . ' HOUR
                                      AND UTC_TIMESTAMP() + INTERVAL ' . (int) LIVE_STATS_LEAD_MINUTES . ' MINUTE LIMIT 1'
        );
        $q->execute(array_merge([$sport], self::DONE));
        if (!$q->fetchColumn()) {
            return false;
        }
        $s = $this->db->prepare('SELECT fetched_at FROM live_scores_state WHERE sport = ?');
        $s->execute([$sport]);
        $at = $s->fetchColumn();
        return !$at || time() - (int) strtotime($at . ' UTC') >= (int) LIVE_STATS_SECONDS;
    }

    private function lock(string $sport): bool
    {
        return (int) $this->db->query('SELECT GET_LOCK(' . $this->db->quote('pp_live_scores_' . $sport) . ', 5)')->fetchColumn() === 1;
    }

    private function quotaOk(): bool
    {
        $left = $this->db->query(
            '(SELECT quota_left, fetched_at FROM live_event_stats WHERE quota_left IS NOT NULL)
             UNION ALL (SELECT quota_left, fetched_at FROM live_scores_state WHERE quota_left IS NOT NULL)
             ORDER BY fetched_at DESC LIMIT 1'
        )->fetchColumn();
        return $left === false || $left === null || (int) $left > (int) PROPLINE_DAILY_RESERVE + (int) LIVE_STATS_RESERVE;
    }

    private function fetch(string $sport): void
    {
        $key = PropLineProvider::SPORTS[$sport] ?? null;
        if ($key === null) {
            return;
        }
        $error = null;
        try {
            $json = $this->http->getJson(rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/scores?days_from=1", ['X-API-Key: ' . PROPLINE_API_KEY], 12);
            GameLinesSync::applyScores($this->db, $sport, GameLinesSync::scoreRows($json, $sport));
        } catch (Throwable $e) {
            $error = substr(HttpClient::redact($e->getMessage()), 0, 255);
            error_log('[PropPulse] live-scores ' . $sport . ': ' . $error);
        }
        $left = $this->http->lastHeaders['x-daily-remaining'] ?? null;
        // On an error fetched_at still moves, so a failing feed is retried once a minute, not per visitor.
        $this->db->prepare(
            'INSERT INTO live_scores_state (sport, fetched_at, quota_left, error) VALUES (?, UTC_TIMESTAMP(), ?, ?)
             ON DUPLICATE KEY UPDATE fetched_at = VALUES(fetched_at), quota_left = COALESCE(VALUES(quota_left), quota_left), error = VALUES(error)'
        )->execute([$sport, is_numeric($left) ? (int) $left : null, $error]);
    }
}
