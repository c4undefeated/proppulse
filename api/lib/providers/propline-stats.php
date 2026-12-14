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
        'pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'pts', 'reb', 'ast', 'threes',
        'total_bases', 'hits', 'rbis', 'strikeouts', 'outs', 'hits_allowed', 'sog', 'points', 'nhl_ast',
        'sot', 'shots', 'goals', 'sig_strikes', 'takedowns'];

    private const SKIP_SEASON_TYPES = ['preseason', 'all_star'];

    public ?int $quotaRemaining = null;
    /** Dry-run sample for the report: raw stat names seen and the first mapped row. */
    public array $sample = [];

    /** @param array<string, string> $ids cache of PropPulse player id → PropLine player_id (ambiguous names) */
    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log, private array &$ids)
    {
    }

    /** @return array{players:int, games:int, failed:int} */
    public function run(string $sport, bool $dryRun): array
    {
        $key = PropLineProvider::SPORTS[$sport] ?? null;
        if ($key === null) {
            return ['players' => 0, 'games' => 0, 'failed' => 0];
        }
        $players = $this->db->prepare(
            'SELECT p.id, p.full_name, p.team, p.position,
                    (SELECT COUNT(*) FROM player_game_logs l WHERE l.player_id = p.id AND l.source = \'propline\') AS n
               FROM players p WHERE p.sport = ? AND p.is_tracked = 1 ORDER BY p.full_name'
        );
        $players->execute([$sport]);
        $done = ['players' => 0, 'games' => 0, 'failed' => 0];
        foreach ($players->fetchAll() as $p) {
            if ($this->quotaRemaining !== null && $this->quotaRemaining <= (int) PROPLINE_DAILY_RESERVE) {
                $this->log->warn("  game logs: stopped ({$this->quotaRemaining} requests left today)");
                break;
            }
            // First import backfills 50 games; later runs only need the latest few.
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
                }
                $done['players']++;
                $done['games'] += count($rows);
            } catch (Throwable $e) {
                $done['failed']++;
                $this->log->warn("  game logs: {$p['full_name']} failed: " . $e->getMessage());
            }
        }
        return $done;
    }

    private function games(string $key, string $sport, array $p, int $limit): array
    {
        $base = rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/players/";
        $q = '/games?' . http_build_query(['limit' => $limit]);
        $who = $this->ids[$p['id']] ?? (string) $p['full_name'];
        try {
            return $this->get($base . rawurlencode($who) . $q);
        } catch (RuntimeException $e) {
            if (isset($this->ids[$p['id']]) || !str_starts_with($e->getMessage(), 'HTTP 409')) {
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
            throw new RuntimeException("PropLine has several players named {$p['full_name']} and none on {$p['team']}");
        }
        $this->ids[$p['id']] = $match;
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
            foreach (self::STATS[$sport] as $col => $names) {
                $vals = array_values(array_filter(array_map(fn ($n) => $stats[$n] ?? null, $names), 'is_numeric'));
                if ($vals) {
                    $row[$col] = $col === 'minutes' ? round((float) array_sum($vals), 1) : (int) round(array_sum($vals));
                }
            }
            if ($sport === 'NHL' && $row['points'] !== null && $row['goals'] !== null) {
                $row['nhl_ast'] = max(0, $row['points'] - $row['goals']); // points = goals + assists
            }
            if ($sport === 'NHL') {
                $row['goals'] = null; // the goals column is the EPL market
            }
            $rows[] = $row;
        }
        return $rows;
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
