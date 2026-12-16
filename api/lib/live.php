<?php
/**
 * Live leg tracking: PropLine's box score for the games of the legs in a user's slip / picks.
 *
 * From PropLine's official reference (https://prop-line.com/llms-full.txt, Dec 2026):
 *   GET /v1/sports/{sport_key}/events/{event_id}/stats   ("Player stats (free, book-agnostic)")
 *   → event header fields + a flat `stats` array, one row per (player, stat):
 *     {player_name, player_id, team_abbr, stat_type, stat_value}
 *   While `status` is `in_progress` the values are cumulative and refresh about every 90 s
 *   (NBA every 5 s); at `final` they are the official box score. Status is one of upcoming,
 *   in_progress, final, postponed, cancelled, … (same as /results).
 *
 * The browser never talks to PropLine: it asks api/live-stats.php, which serves this cache.
 * Guards, so a public endpoint cannot spend the daily quota:
 *   - only games this server already knows (a current price or a player's next game);
 *   - only from LIVE_STATS_LEAD_MINUTES before the start to LIVE_STATS_HOURS after it;
 *   - a game in progress is re-read at most every LIVE_STATS_SECONDS, a final one never;
 *   - no reads once PropLine reports LIVE_STATS_RESERVE (+ the sync's reserve) or fewer
 *     requests left today.
 */
declare(strict_types=1);

require_once __DIR__ . '/sync.php';
require_once __DIR__ . '/providers/propline.php';
require_once __DIR__ . '/providers/propline-stats.php';

final class LiveStats
{
    /** Statuses after which a box score no longer changes. */
    private const DONE = ['final', 'cancelled', 'postponed', 'retired', 'walkover', 'expired'];

    public function __construct(private PDO $db, private HttpClient $http)
    {
    }

    /**
     * @param array<int, array{sport:string, eventId:string}> $wanted
     * @return array<int, array<string, mixed>>
     */
    public function get(array $wanted): array
    {
        $out = [];
        foreach ($wanted as $w) {
            $out[] = $this->one($w['sport'], $w['eventId']);
        }
        return $out;
    }

    private function one(string $sport, string $eventId): array
    {
        $base = ['sport' => $sport, 'eventId' => $eventId];
        $start = $this->startOf($sport, $eventId);
        if ($start === null) {
            return $base + ['status' => 'unknown', 'players' => (object) []];
        }
        $row = $this->cached($sport, $eventId);
        $now = time();
        $done = $row !== null && in_array($row['status'], self::DONE, true);
        $fresh = $row !== null && $now - strtotime($row['fetched_at'] . ' UTC') < (int) LIVE_STATS_SECONDS;
        $inWindow = $now >= $start - 60 * (int) LIVE_STATS_LEAD_MINUTES && $now <= $start + 3600 * (int) LIVE_STATS_HOURS;
        if (!$done && !$fresh && $inWindow && PROPLINE_API_KEY !== '' && $this->quotaOk()) {
            $row = $this->fetch($sport, $eventId) ?? $row;
        }
        if ($row === null) {
            return $base + ['status' => $now < $start ? 'upcoming' : 'unknown', 'startsAt' => gmdate(DATE_ATOM, $start), 'players' => (object) []];
        }
        return $base + [
            'status' => $row['status'] !== '' ? $row['status'] : 'unknown',
            'startsAt' => gmdate(DATE_ATOM, $start),
            'homeTeam' => $row['home_team'],
            'awayTeam' => $row['away_team'],
            'homeScore' => $row['home_score'] !== null ? (int) $row['home_score'] : null,
            'awayScore' => $row['away_score'] !== null ? (int) $row['away_score'] : null,
            'fetchedAt' => gmdate(DATE_ATOM, strtotime($row['fetched_at'] . ' UTC')),
            'players' => (object) (json_decode((string) $row['players'], true) ?: []),
        ];
    }

    /** Start time (unix) of a game this server knows, else null. */
    private function startOf(string $sport, string $eventId): ?int
    {
        $q = $this->db->prepare(
            'SELECT MIN(c.commence_time) FROM prop_odds_current c JOIN players p ON p.id = c.player_id
              WHERE c.event_id = ? AND p.sport = ?'
        );
        $q->execute([$eventId, $sport]);
        $at = $q->fetchColumn();
        if (!$at) {
            $q = $this->db->prepare('SELECT MIN(next_game_at) FROM players WHERE sport = ? AND next_event_id = ?');
            $q->execute([$sport, $eventId]);
            $at = $q->fetchColumn();
        }
        if (!$at) {
            $q = $this->db->prepare('SELECT fetched_at FROM live_event_stats WHERE sport = ? AND event_id = ?');
            $q->execute([$sport, $eventId]);
            $at = $q->fetchColumn(); // a game we tracked before (its prices may have been pruned)
        }
        if (!$at) {
            $q = $this->db->prepare('SELECT commence_time FROM games WHERE sport = ? AND event_id = ?');
            $q->execute([$sport, $eventId]);
            $at = $q->fetchColumn(); // the schedule the odds sync stored (kept after the prices go)
        }
        return $at ? (int) strtotime($at . ' UTC') : null;
    }

    private function cached(string $sport, string $eventId): ?array
    {
        $q = $this->db->prepare('SELECT * FROM live_event_stats WHERE sport = ? AND event_id = ?');
        $q->execute([$sport, $eventId]);
        return $q->fetch() ?: null;
    }

    private function quotaOk(): bool
    {
        $left = $this->db->query('SELECT quota_left FROM live_event_stats WHERE quota_left IS NOT NULL ORDER BY fetched_at DESC LIMIT 1')->fetchColumn();
        return $left === false || $left === null || (int) $left > (int) PROPLINE_DAILY_RESERVE + (int) LIVE_STATS_RESERVE;
    }

    private function fetch(string $sport, string $eventId): ?array
    {
        $key = PropLineProvider::SPORTS[$sport] ?? null;
        if ($key === null) {
            return null;
        }
        $url = rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/events/" . rawurlencode($eventId) . '/stats';
        $error = null;
        $parsed = null;
        try {
            $parsed = self::parse($sport, $this->http->getJson($url, ['X-API-Key: ' . PROPLINE_API_KEY], 12), $this->playerMap($sport));
        } catch (Throwable $e) {
            $error = substr(HttpClient::redact($e->getMessage()), 0, 255);
            error_log('[PropPulse] live-stats ' . $sport . ' ' . $eventId . ': ' . $error);
        }
        $left = $this->http->lastHeaders['x-daily-remaining'] ?? null;
        $prev = $this->cached($sport, $eventId);
        $row = [
            'sport' => $sport,
            'event_id' => $eventId,
            // On an error keep the last good box score and only move fetched_at (no retry storm).
            'status' => $parsed['status'] ?? ($prev['status'] ?? ''),
            'home_team' => mb_substr($parsed['homeTeam'] ?? ($prev['home_team'] ?? ''), 0, 64),
            'away_team' => mb_substr($parsed['awayTeam'] ?? ($prev['away_team'] ?? ''), 0, 64),
            'home_score' => $parsed !== null ? $parsed['homeScore'] : ($prev['home_score'] ?? null),
            'away_score' => $parsed !== null ? $parsed['awayScore'] : ($prev['away_score'] ?? null),
            'players' => $parsed !== null ? json_encode($parsed['players'], JSON_THROW_ON_ERROR) : ($prev['players'] ?? null),
            'error' => $error,
            'quota_left' => is_numeric($left) ? (int) $left : ($prev['quota_left'] ?? null),
            'fetched_at' => gmdate('Y-m-d H:i:s'),
        ];
        $cols = array_keys($row);
        $this->db->prepare(
            'INSERT INTO live_event_stats (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')
             ON DUPLICATE KEY UPDATE ' . implode(', ', array_map(fn ($c) => "$c = VALUES($c)", array_slice($cols, 2)))
        )->execute(array_values($row));
        return $row;
    }

    /** @return array{byPl: array<string,string>, byName: array<string,string>} tracked players of a league */
    private function playerMap(string $sport): array
    {
        $q = $this->db->prepare('SELECT id, full_name, propline_id FROM players WHERE sport = ? AND is_tracked = 1');
        $q->execute([$sport]);
        $byPl = [];
        $byName = [];
        $dupes = [];
        foreach ($q->fetchAll() as $p) {
            if ($p['propline_id']) {
                $byPl[$p['propline_id']] = $p['id'];
            }
            $n = pp_normalize_name($p['full_name']);
            if (isset($byName[$n]) && $byName[$n] !== $p['id']) {
                $dupes[$n] = true;
            }
            $byName[$n] = $p['id'];
        }
        return ['byPl' => $byPl, 'byName' => array_diff_key($byName, $dupes)];
    }

    /**
     * Turn a decoded /events/{id}/stats response into {status, teams, scores, players}, with each
     * tracked player's stats in PropPulse keys (combined markets included). Public and static so
     * it can be tested without network access.
     *
     * @param array{byPl: array<string,string>, byName: array<string,string>} $map
     */
    public static function parse(string $sport, mixed $json, array $map): array
    {
        if (!is_array($json) || !is_array($json['stats'] ?? null)) {
            throw new RuntimeException('PropLine: /stats response without a stats list — response shape changed?');
        }
        $raw = [];
        foreach ($json['stats'] as $r) {
            if (!is_array($r) || trim((string) ($r['player_name'] ?? '')) === '' || !is_numeric($r['stat_value'] ?? null)) {
                continue; // team rows have no player
            }
            $pl = is_string($r['player_id'] ?? null) && $r['player_id'] !== '' ? $r['player_id'] : null;
            $id = ($pl !== null ? ($map['byPl'][$pl] ?? null) : null) ?? ($map['byName'][pp_normalize_name((string) $r['player_name'])] ?? null);
            if ($id === null) {
                continue;
            }
            $raw[$id][(string) $r['stat_type']] = $r['stat_value'] + 0;
        }
        $players = [];
        foreach ($raw as $id => $stats) {
            $mapped = PropLineGameLogs::mapStats($sport, $stats);
            unset($mapped['minutes']);
            if ($mapped) {
                $players[$id] = pp_add_combo_stats($sport, $mapped);
            }
        }
        $status = is_string($json['status'] ?? null) ? strtolower($json['status']) : (($json['completed'] ?? false) === true ? 'final' : '');
        return [
            'status' => substr($status, 0, 16),
            'homeTeam' => is_string($json['home_team'] ?? null) ? $json['home_team'] : '',
            'awayTeam' => is_string($json['away_team'] ?? null) ? $json['away_team'] : '',
            'homeScore' => is_numeric($json['home_score'] ?? null) ? (int) $json['home_score'] : null,
            'awayScore' => is_numeric($json['away_score'] ?? null) ? (int) $json['away_score'] : null,
            'players' => $players,
        ];
    }
}
