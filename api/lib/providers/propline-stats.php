<?php
/**
 * PropLine player game logs → player_game_logs (real past box scores for the tracked players).
 *
 * From PropLine's official reference (https://prop-line.com/llms-full.txt, Dec 2026):
 *   GET /v1/sports/{sport_key}/players/{player_name}/games?limit=N        (free tier)
 *   → {player_id, games: [{event_id, commence_time, status, home_team, away_team, home_score,
 *      away_score, team_abbr, player_team, opponent, opponent_abbr, is_home, season, season_type,
 *      stats: {<stat_type>: <value>, …}}]}
 *   A name two players share → 409 `ambiguous_player`; then GET /v1/sports/{key}/players?search=
 *   → {players: [{player_id, name, team, team_abbr}]} picks the one on the tracked player's team.
 *   Stat vocabulary per sport: see STATS below (verbatim stat_type names from the reference).
 *
 * One request per tracked player. Only final, non-preseason, non-All-Star games are stored. A
 * stat the box score does not carry is stored as NULL ("missing is not zero"), never as 0.
 */
declare(strict_types=1);

/** A shared name we cannot resolve to one PropLine player (no team to tell them apart). */
final class AmbiguousPlayer extends RuntimeException
{
}

final class PropLineGameLogs
{
    /** PropPulse log column → PropLine stat_type(s), per sport. Several names are summed. */
    public const STATS = [
        'NFL' => [
            'pass_yds' => ['passing_yards'],
            'pass_tds' => ['passing_tds'],
            'rush_yds' => ['rushing_yards'],
            'rec_yds' => ['receiving_yards'],
            'receptions' => ['receptions'],
            'tds' => ['rushing_tds', 'receiving_tds'], // same meaning as the anytime-TD market
        ],
        'NBA' => [
            'pts' => ['points'],
            'reb' => ['rebounds'],
            'ast' => ['assists'],
            'threes' => ['threes'],
            'stl' => ['steals'],
            'blk' => ['blocks'],
            'tov' => ['turnovers'],
            'minutes' => ['minutes'],
        ],
        'MLB' => [
            'total_bases' => ['total_bases'],
            'hits' => ['hits'],
            'rbis' => ['rbis'],
            'strikeouts' => ['strikeouts'],      // pitching strikeouts (batters' own are batter_strikeouts)
            'outs' => ['outs'],
            'hits_allowed' => ['hits_allowed'],
        ],
        'NHL' => [
            'sog' => ['shots_on_goal'],
            'points' => ['points_nhl'],
            'goals' => ['goals'],               // kept so assists can be derived below
        ],
        'EPL' => [
            'sot' => ['shots_on_target'],
            'shots' => ['shots'],
            'goals' => ['goals'],
            'minutes' => [],                     // not in PropLine's soccer vocabulary
        ],
        'UFC' => [
            'sig_strikes' => ['significant_strikes'],
            'takedowns' => ['takedowns'],
        ],
    ];

    /** Columns written for every row (stat columns not used by a sport stay NULL). */
    private const COLUMNS = ['season', 'week', 'game_date', 'team', 'opponent', 'position', 'is_home', 'result', 'minutes',
        'pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'pts', 'reb', 'ast', 'threes', 'stl', 'blk', 'tov',
        'total_bases', 'hits', 'rbis', 'strikeouts', 'outs', 'hits_allowed', 'sog', 'points', 'nhl_ast',
        'sot', 'shots', 'goals', 'sig_strikes', 'takedowns'];

    private const SKIP_SEASON_TYPES = ['preseason', 'all_star'];

    public ?int $quotaRemaining = null;
    /** Dry-run sample for the report: raw stat names seen and the first mapped row. */
    public array $sample = [];

    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    /**
     * Refresh the game logs of up to $max tracked players whose logs are older than
     * PROPLINE_STATS_HOURS: players with a game in the next 36 hours first, then never-fetched,
     * then the stalest. One request per player (two for an ambiguous name without a PropLine id).
     *
     * @return array{players:int, games:int, failed:int, due:int}
     */
    public function run(string $sport, bool $dryRun, int $max, array $postGame = []): array
    {
        $key = PropLineProvider::SPORTS[$sport] ?? null;
        $done = ['players' => 0, 'games' => 0, 'failed' => 0, 'due' => 0, 'skipped' => 0, 'notFound' => 0, 'reasons' => []];
        if ($key === null) {
            return $done;
        }
        $hours = (int) PROPLINE_STATS_HOURS;
        // Players whose team just finished a game (team => UTC time we saw it final) and whose logs
        // were last read before that: their new box score goes in now, not at the next 12 h refresh.
        $just = [];
        $justArgs = [];
        foreach ($postGame as $team => $finalAt) {
            $just[] = '(p.team = ? AND (p.logs_synced_at IS NULL OR p.logs_synced_at < ?))';
            array_push($justArgs, (string) $team, (string) $finalAt);
        }
        $justSql = $just ? '(' . implode(' OR ', $just) . ')' : 'FALSE';
        $stale = "p.sport = ? AND p.is_tracked = 1 AND (p.logs_synced_at IS NULL OR p.logs_synced_at < UTC_TIMESTAMP() - INTERVAL $hours HOUR OR $justSql)";
        $args = array_merge([$sport], $justArgs);
        $count = $this->db->prepare("SELECT COUNT(*) FROM players p WHERE $stale");
        $count->execute($args);
        $done['due'] = (int) $count->fetchColumn();
        $players = $this->db->prepare(
            "SELECT p.id, p.full_name, p.team, p.position, p.propline_id,
                    (SELECT COUNT(*) FROM player_game_logs l WHERE l.player_id = p.id AND l.source = 'propline'
                        AND (l.sport <> 'NBA' OR l.tov IS NOT NULL)) AS n
               FROM players p
              WHERE $stale
              ORDER BY " . ($just ? "$justSql DESC, " : '') . "
                       (p.next_game_at BETWEEN UTC_TIMESTAMP() AND UTC_TIMESTAMP() + INTERVAL 36 HOUR) DESC,
                       p.logs_synced_at IS NULL DESC, p.logs_synced_at, p.sort_order, p.full_name
              LIMIT " . max(1, $max)
        );
        $players->execute(array_merge($args, $justArgs)); // the ORDER BY repeats the post-game terms
        $mark = $this->db->prepare('UPDATE players SET logs_synced_at = UTC_TIMESTAMP(), propline_id = COALESCE(propline_id, ?), logs_error = NULL WHERE id = ?');
        // Why a player's logs could not be read, kept on the player so the data-quality audit can
        // say which players have no box scores and why (no secrets: the reason is a short code).
        $markError = $this->db->prepare('UPDATE players SET logs_synced_at = UTC_TIMESTAMP(), logs_error = ? WHERE id = ?');
        $noteError = $this->db->prepare('UPDATE players SET logs_error = ? WHERE id = ?');
        foreach ($players->fetchAll() as $p) {
            if ($this->quotaRemaining !== null && $this->quotaRemaining <= (int) PROPLINE_DAILY_RESERVE) {
                $this->log->warn("  game logs: stopped ({$this->quotaRemaining} requests left today)");
                break;
            }
            // First import backfills 50 games; later runs only need the latest few. (NBA logs saved before
            // steals/blocks/turnovers were kept don't count, so those players backfill once more.)
            $limit = (int) $p['n'] < 10 ? 50 : 10;
            try {
                $json = $this->games($key, $sport, $p, $limit);
                $rows = self::parse($sport, $json, (string) $p['position']);
                if ($dryRun && !$this->sample) {
                    $raw = [];
                    foreach (($json['games'] ?? []) as $g) {
                        $raw += array_fill_keys(array_keys((array) ($g['stats'] ?? [])), true);
                    }
                    $this->sample = ['player' => $p['full_name'], 'stat_types' => array_keys($raw), 'first_row' => $rows[0] ?? null];
                }
                if (!$dryRun) {
                    foreach ($rows as $r) {
                        $this->upsert((string) $p['id'], $sport, $r);
                    }
                    $plId = is_string($json['player_id'] ?? null) && $json['player_id'] !== '' ? $json['player_id'] : null;
                    if ($p['team'] === '' && ($rows[0]['team'] ?? '') !== '' && isset(PP_TEAMS[$sport][$rows[0]['team']])) {
                        // Team unknown from the odds feed: take it from his latest game.
                        $this->db->prepare("UPDATE players SET team = ?, team_name = ? WHERE id = ? AND team = ''")
                            ->execute([$rows[0]['team'], PP_TEAMS[$sport][$rows[0]['team']], $p['id']]);
                    }
                    $mark->execute([$this->plIdFree($sport, $plId, (string) $p['id']), $p['id']]);
                }
                $done['players']++;
                $done['games'] += count($rows);
            } catch (AmbiguousPlayer $e) {
                // Two PropLine players share the name and we cannot tell which is ours: try again at
                // the next refresh instead of failing every run.
                $done['skipped']++;
                $this->log->info("  game logs: {$p['full_name']} skipped: " . $e->getMessage());
                $dryRun || $markError->execute(['ambiguous name on PropLine', $p['id']]);
            } catch (Throwable $e) {
                $reason = self::failureReason($e->getMessage());
                if ($reason === 'HTTP 404') {
                    // PropLine has no player by this name / id: a roster-matching gap, not a failed
                    // sync. Not retried every run, recorded on the player for the audit.
                    $done['notFound']++;
                    $this->log->info("  game logs: {$p['full_name']} not found on PropLine");
                    $dryRun || $markError->execute(['not found on PropLine (HTTP 404)', $p['id']]);
                    continue;
                }
                $done['failed']++;
                $done['reasons'][$reason] = ($done['reasons'][$reason] ?? 0) + 1;
                $this->log->warn("  game logs: {$p['full_name']} failed: " . $e->getMessage());
                if (!$dryRun) {
                    // Another 4xx is not retried every run either; 5xx / network errors are.
                    preg_match('/^HTTP 4\d\d/', $reason) ? $markError->execute([$reason, $p['id']]) : $noteError->execute([$reason, $p['id']]);
                }
            }
        }
        return $done;
    }

    /** A short, secret-free failure category: "HTTP 503", "network", "response shape", "error". */
    public static function failureReason(string $message): string
    {
        if (preg_match('/^HTTP (\d{3})\b/', $message, $m)) {
            return 'HTTP ' . $m[1];
        }
        if (str_starts_with($message, 'HTTP error')) {
            return 'network';
        }
        if (str_contains($message, 'response shape') || str_contains($message, 'unexpected response')) {
            return 'response shape';
        }
        return 'error';
    }

    /** "3 player(s) failed: HTTP 503 ×2, network ×1" for sync_runs.message (null when none failed). */
    public static function failureSummary(array $done): ?string
    {
        $parts = [];
        if ($done['failed'] ?? 0) {
            arsort($done['reasons']);
            $parts[] = "{$done['failed']} player(s) failed: " . implode(', ', array_map(fn ($r, $n) => "$r ×$n", array_keys($done['reasons']), $done['reasons']));
        }
        if ($done['notFound'] ?? 0) {
            $parts[] = "{$done['notFound']} not found on PropLine";
        }
        if ($done['skipped'] ?? 0) {
            $parts[] = "{$done['skipped']} ambiguous name(s)";
        }
        return $parts ? implode(' · ', $parts) : null;
    }

    /**
     * Read PropLine /v1/sports/{key}/scores: which of the games we are waiting on are over.
     * Public and static so it can be tested against fixtures.
     *
     * @param array<string, array{0:int,1:string,2:string}> $waiting event id => [start, home, away]
     * @return array{final: array<string, array{0:string,1:string}>, closed: array<int, string>}
     *         final: event id => [home abbr, away abbr]; closed: called-off games (nothing to read)
     */
    public static function finishedGames(string $sport, mixed $json, array $waiting): array
    {
        $rows = is_array($json) ? (array_is_list($json) ? $json : (array) ($json['data'] ?? $json['scores'] ?? $json['events'] ?? [])) : [];
        $out = ['final' => [], 'closed' => []];
        foreach ($rows as $g) {
            $id = is_array($g) && is_scalar($g['id'] ?? null) ? (string) $g['id'] : '';
            if ($id === '' || !isset($waiting[$id])) {
                continue;
            }
            $status = (string) ($g['status'] ?? (($g['completed'] ?? false) === true ? 'final' : ''));
            if ($status === 'final') {
                $out['final'][$id] = [
                    pp_team_abbr($sport, (string) ($g['home_team'] ?? $waiting[$id][1])) ?? '',
                    pp_team_abbr($sport, (string) ($g['away_team'] ?? $waiting[$id][2])) ?? '',
                ];
            } elseif (in_array($status, ['cancelled', 'postponed', 'expired', 'retired', 'walkover'], true)) {
                $out['closed'][] = $id;
            }
        }
        return $out;
    }

    /** A PropLine id may only be stored on one player per league. */
    private function plIdFree(string $sport, ?string $plId, string $playerId): ?string
    {
        if ($plId === null) {
            return null;
        }
        $q = $this->db->prepare('SELECT id FROM players WHERE sport = ? AND propline_id = ? AND id <> ?');
        $q->execute([$sport, $plId, $playerId]);
        return $q->fetchColumn() === false ? $plId : null;
    }

    private function games(string $key, string $sport, array $p, int $limit): array
    {
        $base = rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/players/";
        $q = '/games?' . http_build_query(['limit' => $limit]);
        if (!empty($p['propline_id'])) {
            return $this->get($base . rawurlencode((string) $p['propline_id']) . $q);
        }
        try {
            return $this->get($base . rawurlencode((string) $p['full_name']) . $q);
        } catch (RuntimeException $e) {
            if (!str_starts_with($e->getMessage(), 'HTTP 409')) {
                throw $e;
            }
        }
        // Shared name: pick the PropLine player on the tracked player's team.
        $found = $this->get(rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/players?" . http_build_query(['search' => $p['full_name'], 'limit' => 25]));
        $match = null;
        foreach (($found['players'] ?? []) as $c) {
            $abbr = pp_team_abbr($sport, (string) ($c['team_abbr'] ?? $c['team'] ?? '')) ?? '';
            if ($abbr !== '' && $abbr === $p['team'] && isset($c['player_id'])) {
                $match = (string) $c['player_id'];
                break;
            }
        }
        if ($match === null) {
            throw new AmbiguousPlayer("PropLine has several players named {$p['full_name']} and none on " . ($p['team'] !== '' ? $p['team'] : 'a known team'));
        }
        return $this->get($base . rawurlencode($match) . $q);
    }

    private function get(string $url): array
    {
        $json = $this->http->getJson($url, ['X-API-Key: ' . PROPLINE_API_KEY]);
        $remaining = $this->http->lastHeaders['x-daily-remaining'] ?? null;
        if (is_numeric($remaining)) {
            $this->quotaRemaining = (int) $remaining;
        }
        if (!is_array($json)) {
            throw new RuntimeException('PropLine: unexpected response (not an object)');
        }
        return $json;
    }

    /**
     * Turn a decoded /players/{name}/games response into player_game_logs rows. Public and static
     * so it can be tested against fixtures without network access.
     *
     * @return array<int, array<string, mixed>>
     */
    public static function parse(string $sport, mixed $json, string $position): array
    {
        if (!is_array($json) || !is_array($json['games'] ?? null)) {
            throw new RuntimeException('PropLine: game log without a games list — response shape changed?');
        }
        $tz = new DateTimeZone($sport === 'EPL' ? 'Europe/London' : 'America/New_York');
        $rows = [];
        foreach ($json['games'] as $g) {
            if (!is_array($g) || ($g['status'] ?? '') !== 'final' || in_array($g['season_type'] ?? '', self::SKIP_SEASON_TYPES, true)) {
                continue;
            }
            $ts = strtotime((string) ($g['commence_time'] ?? ''));
            $stats = is_array($g['stats'] ?? null) ? $g['stats'] : [];
            if ($ts === false || !$stats) {
                continue;
            }
            $row = array_fill_keys(self::COLUMNS, null);
            $row['game_date'] = (new DateTimeImmutable('@' . $ts))->setTimezone($tz)->format('Y-m-d');
            $row['season'] = preg_match('/^(\d{4})/', (string) ($g['season'] ?? ''), $m) ? (int) $m[1] : (int) substr($row['game_date'], 0, 4);
            $row['team'] = self::abbr($sport, $g['team_abbr'] ?? $g['player_team'] ?? null);
            $row['opponent'] = self::abbr($sport, $g['opponent_abbr'] ?? $g['opponent'] ?? null);
            $row['position'] = substr($position, 0, 4);
            $home = $g['is_home'] ?? null;
            $row['is_home'] = $home === true ? 1 : 0;
            $row['result'] = '';
            if (is_bool($home) && is_numeric($g['home_score'] ?? null) && is_numeric($g['away_score'] ?? null)) {
                [$us, $them] = $home ? [(int) $g['home_score'], (int) $g['away_score']] : [(int) $g['away_score'], (int) $g['home_score']];
                $row['result'] = ($us > $them ? 'W' : ($us < $them ? 'L' : ($sport === 'EPL' ? 'D' : 'T'))) . " $us-$them";
            }
            $row = array_merge($row, self::mapStats($sport, $stats));
            $rows[] = $row;
        }
        return $rows;
    }

    /**
     * PropLine stat_type → PropPulse columns for one player in one game (missing stays missing).
     * Shared by the game-log import and live leg tracking (api/live-stats.php).
     *
     * @param array<string, mixed> $stats stat_type => value
     * @return array<string, int|float>
     */
    public static function mapStats(string $sport, array $stats): array
    {
        $out = [];
        foreach (self::STATS[$sport] ?? [] as $col => $names) {
            $vals = array_values(array_filter(array_map(fn ($n) => $stats[$n] ?? null, $names), 'is_numeric'));
            if ($vals) {
                $out[$col] = $col === 'minutes' ? round((float) array_sum($vals), 1) : (int) round(array_sum($vals));
            }
        }
        if ($sport === 'NHL') {
            if (isset($out['points'], $out['goals'])) {
                $out['nhl_ast'] = max(0, $out['points'] - $out['goals']); // points = goals + assists
            }
            unset($out['goals']); // the goals column is the EPL market
        }
        return $out;
    }

    private static function abbr(string $sport, mixed $v): string
    {
        $s = trim((string) $v);
        if ($s === '') {
            return '';
        }
        return substr(pp_team_abbr($sport, $s) ?? strtoupper($s), 0, 4);
    }

    private function upsert(string $playerId, string $sport, array $r): void
    {
        $cols = array_merge(['player_id', 'sport'], self::COLUMNS);
        $vals = array_merge(['player_id' => $playerId, 'sport' => $sport], $r);
        $updates = implode(', ', array_map(fn ($c) => "$c = VALUES($c)", self::COLUMNS)) . ', source = VALUES(source)';
        $sql = 'INSERT INTO player_game_logs (' . implode(', ', $cols) . ', source) VALUES ('
            . implode(', ', array_fill(0, count($cols), '?')) . ", 'propline') ON DUPLICATE KEY UPDATE $updates";
        $this->db->prepare($sql)->execute(array_map(fn ($c) => $vals[$c], $cols));
    }
}
