<?php
/**
 * Data access. Both repositories return exactly the shapes declared in src/data/types.ts.
 */
declare(strict_types=1);

interface Repository
{
    public function source(): string;

    /** Newest odds snapshot (ISO-8601), or null when nothing has been synced yet. */
    public function generatedAt(): ?string;

    /** @return array<int, array> */
    public function players(?string $sport = null, ?string $playerId = null): array;

    /** @return array<int, array> */
    public function props(?string $sport = null, ?string $market = null, ?string $playerId = null): array;

    /** Logs most-recent first. $playerId null = every tracked player. @return array<int, array> */
    public function logs(?string $playerId = null, ?string $sport = null, int $limit = 20): array;

    /** @return array<int, array> */
    public function defense(?string $sport = null, ?string $team = null, ?string $position = null): array;

    /** @return array<int, array> */
    public function correlations(?string $playerId = null): array;

    /**
     * Global player search by name, team (code or name), position or league.
     * @return array<int, array{player: array, score: float}> best match first
     */
    public function searchPlayers(string $query, ?string $sport = null, int $limit = 20): array;
}

// =============================================================================================
// Mock: serves api/data/mock-data.json (written by `npm run build` from src/data/mockData.ts)
// =============================================================================================
final class MockRepository implements Repository
{
    private array $data;

    public function __construct(string $file)
    {
        if (!is_file($file)) {
            throw new RuntimeException('Mock data file missing: run `npm run build` (it writes dist/api/data/mock-data.json).');
        }
        $this->data = json_decode((string) file_get_contents($file), true, 512, JSON_THROW_ON_ERROR);
    }

    public function source(): string
    {
        return 'mock';
    }

    public function generatedAt(): ?string
    {
        return isset($this->data['generatedAt']) ? (string) $this->data['generatedAt'] : null;
    }

    private function sportOf(string $playerId): ?string
    {
        foreach ($this->data['players'] as $p) {
            if ($p['id'] === $playerId) {
                return $p['sport'];
            }
        }
        return null;
    }

    public function searchPlayers(string $query, ?string $sport = null, int $limit = 20): array
    {
        return array_slice(pp_rank_players($this->players($sport), $query), 0, $limit);
    }

    public function players(?string $sport = null, ?string $playerId = null): array
    {
        return array_values(array_filter(
            $this->data['players'],
            fn ($p) => ($sport === null || $p['sport'] === $sport) && ($playerId === null || $p['id'] === $playerId)
        ));
    }

    public function props(?string $sport = null, ?string $market = null, ?string $playerId = null): array
    {
        return array_values(array_filter(
            $this->data['props'],
            fn ($p) => ($market === null || $p['market'] === $market)
                && ($playerId === null || $p['playerId'] === $playerId)
                && ($sport === null || $this->sportOf($p['playerId']) === $sport)
        ));
    }

    public function logs(?string $playerId = null, ?string $sport = null, int $limit = 20): array
    {
        $out = [];
        $count = [];
        $logs = $this->data['logs'];
        usort($logs, fn ($a, $b) => strcmp($b['date'], $a['date']));
        foreach ($logs as $l) {
            if ($playerId !== null && $l['playerId'] !== $playerId) {
                continue;
            }
            if ($sport !== null && $this->sportOf($l['playerId']) !== $sport) {
                continue;
            }
            $count[$l['playerId']] = ($count[$l['playerId']] ?? 0) + 1;
            if ($count[$l['playerId']] <= $limit) {
                $out[] = $l;
            }
        }
        return $out;
    }

    public function defense(?string $sport = null, ?string $team = null, ?string $position = null): array
    {
        return array_values(array_filter(
            $this->data['defense'],
            fn ($d) => ($sport === null || $d['sport'] === $sport)
                && ($team === null || $d['team'] === $team)
                && ($position === null || $d['position'] === $position)
        ));
    }

    public function correlations(?string $playerId = null): array
    {
        return array_values(array_filter(
            $this->data['correlations'],
            fn ($c) => $playerId === null || $c['legs'][0]['playerId'] === $playerId || $c['legs'][1]['playerId'] === $playerId
        ));
    }
}

// =============================================================================================
// MySQL / MariaDB: reads the tables in database/schema.sql (populated by sync-props.php)
// =============================================================================================
final class MysqlRepository implements Repository
{
    private const STAT_COLUMNS = PP_STAT_COLUMNS;

    public function __construct(private PDO $db)
    {
    }

    public function source(): string
    {
        return 'mysql';
    }

    public function generatedAt(): ?string
    {
        // Never report "now" for an empty database: the UI must be able to tell that nothing
        // has been synced yet, rather than showing a fresh-looking timestamp.
        $ts = $this->db->query('SELECT MAX(captured_at) FROM prop_odds_current')->fetchColumn();
        return $ts ? self::isoUtc((string) $ts) : null;
    }

    private static function isoUtc(string $mysqlUtc): string
    {
        return (new DateTimeImmutable($mysqlUtc, new DateTimeZone('UTC')))->format(DATE_ATOM);
    }

    /** Builds "AND col = ?" fragments for the non-null filters. */
    private static function where(array $filters, array &$params): string
    {
        $sql = '';
        foreach ($filters as $col => $val) {
            if ($val !== null) {
                $sql .= " AND $col = ?";
                $params[] = $val;
            }
        }
        return $sql;
    }

    /**
     * Prepared LIKE prefilter (every token must hit name / team / position / league), relevance
     * ordered in SQL, then re-scored with the same fuzzy ranking the mock and the UI use.
     */
    public function searchPlayers(string $query, ?string $sport = null, int $limit = 20): array
    {
        $tokens = pp_search_tokens($query);
        if (!$tokens) {
            return [];
        }
        $params = [];
        $where = ['is_tracked = 1'];
        if ($sport !== null) {
            $where[] = 'sport = ?';
            $params[] = $sport;
        }
        foreach ($tokens as $t) {
            $like = '%' . pp_like_escape($t) . '%';
            $prefix = pp_like_escape($t) . '%';
            $alias = PP_SPORT_ALIASES[$t] ?? strtoupper($t);
            $where[] = "(full_name LIKE ? ESCAPE '!' OR team_name LIKE ? ESCAPE '!' OR team LIKE ? ESCAPE '!'
                        OR position = ? OR sport = ? OR next_opponent_name LIKE ? ESCAPE '!')";
            array_push($params, $like, $like, $prefix, strtoupper($t), in_array($alias, PP_SPORTS, true) ? $alias : '', $like);
        }
        $first = pp_like_escape($tokens[0]);
        $sql = 'SELECT id FROM players WHERE ' . implode(' AND ', $where) . "
                ORDER BY CASE
                    WHEN full_name LIKE ? ESCAPE '!' OR last_name LIKE ? ESCAPE '!' THEN 0
                    WHEN team = ? THEN 1
                    WHEN full_name LIKE ? ESCAPE '!' THEN 2
                    WHEN position = ? THEN 3
                    ELSE 4 END, sort_order, last_name
                LIMIT ?";
        array_push($params, "$first%", "$first%", strtoupper($tokens[0]), "% $first%", strtoupper($tokens[0]), max(1, $limit * 3));
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);
        $ids = $stmt->fetchAll(PDO::FETCH_COLUMN);
        if (!$ids) {
            // No substring hit: typo-tolerant fuzzy pass over the (small) tracked roster.
            return array_slice(pp_rank_players($this->players($sport), $query), 0, $limit);
        }
        $wanted = array_flip($ids);
        $found = array_values(array_filter($this->players($sport), fn ($p) => isset($wanted[$p['id']])));
        $ranked = pp_rank_players($found, $query);
        // The SQL prefilter can be looser than the fuzzy scorer (e.g. collation-level accent
        // matches): keep those too, after the scored ones, in SQL relevance order.
        $scored = array_flip(array_map(fn ($r) => $r['player']['id'], $ranked));
        $byId = array_column($found, null, 'id');
        foreach ($ids as $id) {
            if (!isset($scored[$id]) && isset($byId[$id])) {
                $ranked[] = ['player' => $byId[$id], 'score' => 0.3];
            }
        }
        return array_slice($ranked, 0, $limit);
    }

    public function players(?string $sport = null, ?string $playerId = null): array
    {
        $params = [];
        $sql = 'SELECT * FROM players WHERE is_tracked = 1' . self::where(['sport' => $sport, 'id' => $playerId], $params) . ' ORDER BY sport, sort_order, last_name';
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);
        $rows = $stmt->fetchAll();
        if (!$rows) {
            return [];
        }

        $ids = array_column($rows, 'id');
        $in = implode(',', array_fill(0, count($ids), '?'));
        $splitStmt = $this->db->prepare("SELECT * FROM player_splits WHERE player_id IN ($in) ORDER BY sort_order, id");
        $splitStmt->execute($ids);
        $splits = [];
        foreach ($splitStmt->fetchAll() as $s) {
            $splits[$s['player_id']][] = [
                'id' => $s['split_id'],
                'label' => $s['label'],
                'kind' => $s['kind'],
                'teammateId' => $s['teammate_player_id'],
            ];
        }

        $tz = new DateTimeZone('America/New_York');
        return array_map(function (array $r) use ($splits, $tz) {
            $next = ['opponent' => 'TBD', 'home' => true, 'startsAt' => '', 'label' => 'TBD'];
            // A game that started more than PROPS_STALE_HOURS ago has been played: show TBD until the
            // sync lists the following one, rather than a past date as the "next game".
            $upcoming = $r['next_game_at'] && strtotime($r['next_game_at'] . ' UTC') >= time() - (int) PROPS_STALE_HOURS * 3600;
            if ($upcoming && $r['next_opponent']) {
                $at = (new DateTimeImmutable($r['next_game_at'], new DateTimeZone('UTC')))->setTimezone($tz);
                $next = [
                    'opponent' => $r['next_opponent'],
                    'home' => (bool) $r['next_home'],
                    'startsAt' => $at->format(DATE_ATOM),
                    'label' => strtoupper($at->format('D')) . ' ' . $at->format('g:i A'),
                ];
                if (!empty($r['next_opponent_name'])) {
                    $next['opponentName'] = $r['next_opponent_name'];
                }
                if (!empty($r['next_event'])) {
                    $next['event'] = $r['next_event'];
                }
                if (!empty($r['next_event_id'])) {
                    $next['eventId'] = (string) $r['next_event_id'];
                }
            }
            // Every player gets the league's key split; a stored row (e.g. a pitcher's
            // "vs Top-10 Offense") overrides the default label.
            $own = $splits[$r['id']] ?? [];
            if (!in_array('wo-keydef', array_column($own, 'id'), true)) {
                $own[] = ['id' => 'wo-keydef', 'label' => PP_KEY_SPLIT_LABEL[$r['sport']] ?? 'W/O Key Defender', 'kind' => 'defender', 'teammateId' => null];
            }
            $injury = null;
            if (!empty($r['injury_label'])) {
                $injury = [
                    'label' => (string) $r['injury_label'],
                    'note' => $r['injury_note'] !== null ? (string) $r['injury_note'] : null,
                    'returns' => $r['injury_return'] !== null ? (string) $r['injury_return'] : null,
                    'since' => $r['injury_since'] !== null ? gmdate('c', strtotime($r['injury_since'] . ' UTC')) : null,
                    'source' => $r['injury_source'] !== null ? (string) $r['injury_source'] : null,
                ];
            }
            return [
                'id' => $r['id'],
                'sport' => $r['sport'],
                'name' => $r['full_name'],
                'firstName' => $r['first_name'],
                'lastName' => $r['last_name'],
                'team' => $r['team'],
                'teamName' => $r['team_name'],
                'position' => $r['position'],
                'jersey' => (int) $r['jersey'],
                'height' => (string) $r['height'],
                'weight' => (int) $r['weight'],
                'status' => $r['status'],
                'injury' => $injury,
                'teamColor' => $r['team_color'],
                'teamColorAlt' => $r['team_color_alt'],
                'markets' => pp_add_combo_markets($r['sport'], (string) $r['position'], array_values(array_filter(explode(',', (string) $r['markets'])))),
                'splits' => $own,
                'nextGame' => $next,
            ];
        }, $rows);
    }

    public function props(?string $sport = null, ?string $market = null, ?string $playerId = null): array
    {
        $params = [(int) PROPS_STALE_HOURS];
        $filter = self::where(['p.sport' => $sport, 's.market' => $market, 's.player_id' => $playerId], $params);
        // prop_odds_current holds each book's latest quote per event. For each player/market keep
        // only the soonest event that hasn't gone stale (never mixes two different games).
        $sql = "
            SELECT player_id, market, book, event_id, line, over_odds, under_odds, captured_at, sport, team, home_abbr, away_abbr, commence_time, game_start
            FROM (
                SELECT s.player_id, s.market, s.book, s.event_id, s.line, s.over_odds, s.under_odds, s.captured_at, s.commence_time,
                       p.sport, p.team, g.home_abbr, g.away_abbr, g.commence_time AS game_start,
                       MIN(s.commence_time) OVER (PARTITION BY s.player_id, s.market) AS first_commence
                FROM prop_odds_current s
                JOIN players p ON p.id = s.player_id AND p.is_tracked = 1
                LEFT JOIN games g ON g.sport = p.sport AND g.event_id = s.event_id
                WHERE s.commence_time >= UTC_TIMESTAMP() - INTERVAL ? HOUR $filter
            ) t
            WHERE commence_time = first_commence
            ORDER BY player_id, market, book";
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);

        $grouped = [];
        foreach ($stmt->fetchAll() as $r) {
            $key = $r['player_id'] . ':' . $r['market'];
            $grouped[$key]['playerId'] = $r['player_id'];
            $grouped[$key]['market'] = $r['market'];
            $grouped[$key]['eventId'] = $r['event_id'];
            // Server-verified start: the canonical schedule (games) when known, else the quote's own.
            $grouped[$key]['startsAt'] = (string) ($r['game_start'] ?: $r['commence_time']);
            // The player's team must be one of the game's two teams (when the game is known).
            $teams = array_filter([(string) $r['home_abbr'], (string) $r['away_abbr']]);
            $grouped[$key]['teamMismatch'] = $r['sport'] !== 'UFC' && count($teams) === 2 && (string) $r['team'] !== '' && !in_array((string) $r['team'], $teams, true);
            $grouped[$key]['quotes'][] = [
                'book' => $r['book'],
                'line' => (float) $r['line'],
                'over' => (int) $r['over_odds'],
                'under' => (int) $r['under_odds'],
                'captured_at' => (string) $r['captured_at'],
            ];
        }
        // Drop quotes a book stopped refreshing (it pulled the prop) or with an impossible price,
        // so they never become the best price or move the consensus (api/lib/data-quality.php).
        foreach ($grouped as $key => $g) {
            $f = pp_quote_filter($g['quotes'], (int) ODDS_STALE_MINUTES);
            if (!$f['kept']) {
                unset($grouped[$key]);
                continue;
            }
            $grouped[$key]['books'] = array_map(fn ($q) => ['book' => $q['book'], 'line' => $q['line'], 'over' => $q['over'], 'under' => $q['under']], $f['kept']);
            $grouped[$key]['updatedAt'] = max(array_column($f['kept'], 'captured_at'));
            $grouped[$key]['pulledBooks'] = array_values(array_unique(array_merge($f['pulled'], $f['invalid'])));
        }

        // Keep the complete opening line while bounding the in-memory movement series.
        // A busy player/market/event can accumulate thousands of rows; loading every row for
        // every current event caused /api/get-props.php to exceed shared-host PHP memory limits.
        // Return the opening observation plus the newest 31 observations (32 max per prop).
        $moves = [];
        $movementKeys = [];
        foreach ($grouped as $g) {
            $movementKeys[$g['playerId'] . ':' . $g['market'] . ':' . $g['eventId']] = [
                $g['playerId'], $g['market'], $g['eventId'],
            ];
        }
        foreach (array_chunk(array_values($movementKeys), 100) as $chunk) {
            $tuples = implode(',', array_fill(0, count($chunk), '(?,?,?)'));
            $params = [];
            foreach ($chunk as $tuple) {
                array_push($params, ...$tuple);
            }
            $moveStmt = $this->db->prepare(
                "SELECT player_id, market, event_id, captured_at, line, over_odds, under_odds, opening_line
                 FROM (
                    SELECT player_id, market, event_id, captured_at, line, over_odds, under_odds,
                           FIRST_VALUE(line) OVER (
                               PARTITION BY player_id, market, event_id ORDER BY captured_at ASC
                           ) AS opening_line,
                           ROW_NUMBER() OVER (
                               PARTITION BY player_id, market, event_id ORDER BY captured_at DESC
                           ) AS recent_rank
                    FROM line_movements
                    WHERE (player_id, market, event_id) IN ($tuples)
                 ) recent
                 WHERE recent_rank <= 31 OR captured_at = (
                    SELECT MIN(first_move.captured_at) FROM line_movements first_move
                    WHERE first_move.player_id = recent.player_id
                      AND first_move.market = recent.market
                      AND first_move.event_id = recent.event_id
                 )
                 ORDER BY player_id, market, event_id, captured_at"
            );
            $moveStmt->execute($params);
            while ($m = $moveStmt->fetch(PDO::FETCH_ASSOC)) {
                $key = $m['player_id'] . ':' . $m['market'] . ':' . $m['event_id'];
                $moves[$key][] = $m;
            }
        }

        // Players whose team played a game with no box score at all (a sync gap): their L5 / L10
        // may be missing a game, so the prop is flagged and kept out of rankings. A player who simply
        // did not play (teammates' box score present) is not flagged.
        try {
            $incomplete = DataQuality::historyIncomplete($this->db, $sport);
        } catch (Throwable $e) {
            error_log('[PropPulse] history check: ' . $e->getMessage());
            $incomplete = [];
        }
        $out = [];
        foreach ($grouped as $key => $g) {
            $line = self::consensusLine($g['books']);
            $movementRows = $moves[$key . ':' . $g['eventId']] ?? [];
            $openLine = $movementRows ? (float) $movementRows[0]['opening_line'] : $line;
            $movement = array_map(fn ($m) => [
                't' => self::isoUtc($m['captured_at']),
                'line' => (float) $m['line'],
                'over' => (int) $m['over_odds'],
                'under' => (int) $m['under_odds'],
            ], $movementRows);
            $out[] = [
                'id' => $key,
                'playerId' => $g['playerId'],
                'market' => $g['market'],
                'line' => $line,
                'openLine' => $openLine,
                'books' => $g['books'],
                'movement' => $movement,
                'updatedAt' => self::isoUtc($g['updatedAt']),
                'pulledBooks' => $g['pulledBooks'],
                'startsAt' => self::isoUtc($g['startsAt']),
                'eventId' => (string) $g['eventId'],
                // started: the game is on (served up to PROPS_STALE_HOURS after the start for live
                // tracking). Lines are closed: the app shows "In progress", keeps the prop out of
                // rankings and the server refuses new legs on it.
                'warnings' => array_values(array_filter([
                    $g['teamMismatch'] ? 'team-mismatch' : null,
                    strtotime($g['startsAt'] . ' UTC') <= time() ? 'started' : null,
                    isset($incomplete[$g['playerId']]) ? 'history-incomplete' : null,
                ])),
            ];
        }
        return $out;
    }

    /** Pinnacle's line when quoted, otherwise the most common line across books. */
    public static function consensusLine(array $books): float
    {
        foreach ($books as $b) {
            if ($b['book'] === 'pinnacle') {
                return (float) $b['line'];
            }
        }
        $counts = [];
        foreach ($books as $b) {
            $k = number_format((float) $b['line'], 1, '.', '');
            $counts[$k] = ($counts[$k] ?? 0) + 1;
        }
        arsort($counts);
        return (float) array_key_first($counts);
    }

    public function logs(?string $playerId = null, ?string $sport = null, int $limit = 20): array
    {
        $params = [];
        $filter = self::where(['l.player_id' => $playerId, 'p.sport' => $sport], $params);
        $params[] = $limit;
        $cols = implode(', ', array_map(fn ($c) => "l.$c", self::STAT_COLUMNS));
        $sql = "
            SELECT * FROM (
                SELECT l.player_id, l.game_date, l.season, l.team, l.opponent, l.is_home, l.result, l.minutes, l.snaps, l.snap_pct,
                       l.absences, p.sport, p.markets, $cols,
                       ROW_NUMBER() OVER (PARTITION BY l.player_id ORDER BY l.game_date DESC) AS rn
                FROM player_game_logs l
                JOIN players p ON p.id = l.player_id AND p.is_tracked = 1
                WHERE 1 = 1 $filter
            ) ranked
            WHERE rn <= ?
            ORDER BY player_id, game_date DESC";
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);

        return array_map(function (array $r) {
            $stats = [];
            foreach (self::STAT_COLUMNS as $c) {
                if ($r[$c] !== null) {
                    $stats[$c] = (float) $r[$c] == (int) $r[$c] ? (int) $r[$c] : (float) $r[$c];
                }
            }
            $stats = pp_add_combo_stats($r['sport'], $stats);
            return [
                'id' => $r['player_id'] . '-' . $r['game_date'],
                'playerId' => $r['player_id'],
                'date' => $r['game_date'],
                'season' => (int) $r['season'],
                'team' => (string) $r['team'],
                'opponent' => $r['opponent'],
                'home' => (bool) $r['is_home'],
                'result' => (string) $r['result'],
                'minutes' => $r['minutes'] !== null ? (float) $r['minutes'] : null,
                'snaps' => $r['snaps'] !== null ? (int) $r['snaps'] : null,
                'snapPct' => $r['snap_pct'] !== null ? (int) $r['snap_pct'] : null,
                'stats' => $stats,
                'absences' => array_values(array_filter(explode(',', (string) $r['absences']))),
            ];
        }, $stmt->fetchAll());
    }

    public function defense(?string $sport = null, ?string $team = null, ?string $position = null): array
    {
        $params = [];
        $filter = self::where(['d.sport' => $sport, 'd.team' => $team, 'd.position' => $position], $params);
        // Only the most recent season per sport.
        $sql = "
            SELECT d.sport, d.team, d.position, d.stat, d.rank_value
            FROM team_defense_rankings d
            JOIN (SELECT sport, MAX(season) AS season FROM team_defense_rankings GROUP BY sport) cur
              ON cur.sport = d.sport AND cur.season = d.season
            WHERE 1 = 1 $filter
            ORDER BY d.sport, d.team, d.position";
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);
        $out = [];
        foreach ($stmt->fetchAll() as $r) {
            $k = $r['sport'] . ':' . $r['team'] . ':' . $r['position'];
            $out[$k] ??= ['sport' => $r['sport'], 'team' => $r['team'], 'position' => $r['position'], 'ranks' => []];
            $out[$k]['ranks'][$r['stat']] = (int) $r['rank_value'];
        }
        return array_values($out);
    }

    public function correlations(?string $playerId = null): array
    {
        $params = [];
        $sql = 'SELECT * FROM correlated_pairs WHERE is_active = 1';
        if ($playerId !== null) {
            $sql .= ' AND (a_player_id = ? OR b_player_id = ?)';
            $params = [$playerId, $playerId];
        }
        $stmt = $this->db->prepare($sql . ' ORDER BY sort_order, id');
        $stmt->execute($params);
        return array_map(fn ($r) => [
            'id' => $r['id'],
            'label' => $r['label'],
            'note' => (string) $r['note'],
            'legs' => [
                ['playerId' => $r['a_player_id'], 'market' => $r['a_market'], 'side' => $r['a_side']],
                ['playerId' => $r['b_player_id'], 'market' => $r['b_market'], 'side' => $r['b_side']],
            ],
        ], $stmt->fetchAll());
    }
}
