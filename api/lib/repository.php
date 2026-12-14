<?php
/**
 * Data access. Both repositories return exactly the shapes declared in src/data/types.ts.
 */
declare(strict_types=1);

interface Repository
{
    public function source(): string;

    public function generatedAt(): string;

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

    public function generatedAt(): string
    {
        return (string) $this->data['generatedAt'];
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
    private const STAT_COLUMNS = ['pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'pts', 'reb', 'ast', 'threes'];

    public function __construct(private PDO $db)
    {
    }

    public function source(): string
    {
        return 'mysql';
    }

    public function generatedAt(): string
    {
        $ts = $this->db->query('SELECT MAX(captured_at) FROM prop_odds_snapshots')->fetchColumn();
        return self::isoUtc($ts ?: gmdate('Y-m-d H:i:s'));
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
            if ($r['next_game_at'] && $r['next_opponent']) {
                $at = (new DateTimeImmutable($r['next_game_at'], new DateTimeZone('UTC')))->setTimezone($tz);
                $next = [
                    'opponent' => $r['next_opponent'],
                    'home' => (bool) $r['next_home'],
                    'startsAt' => $at->format(DATE_ATOM),
                    'label' => strtoupper($at->format('D')) . ' ' . $at->format('g:i A'),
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
                'teamColor' => $r['team_color'],
                'teamColorAlt' => $r['team_color_alt'],
                'markets' => array_values(array_filter(explode(',', (string) $r['markets']))),
                'splits' => array_merge(
                    $splits[$r['id']] ?? [],
                    [['id' => 'wo-keydef', 'label' => 'W/O Key Defender', 'kind' => 'defender', 'teammateId' => null]]
                ),
                'nextGame' => $next,
            ];
        }, $rows);
    }

    public function props(?string $sport = null, ?string $market = null, ?string $playerId = null): array
    {
        $params = [(int) PROPS_STALE_HOURS];
        $filter = self::where(['p.sport' => $sport, 's.market' => $market, 's.player_id' => $playerId], $params);
        // For each player/market: the soonest event that hasn't gone stale, then the latest
        // snapshot per book within that event (never mixes two different games).
        $sql = "
            SELECT s.player_id, s.market, s.book, s.event_id, s.line, s.over_odds, s.under_odds, s.captured_at
            FROM prop_odds_snapshots s
            JOIN (
                SELECT x.player_id, x.market, x.book, x.event_id, MAX(x.captured_at) AS captured_at
                FROM prop_odds_snapshots x
                JOIN (
                    SELECT player_id, market, MIN(commence_time) AS commence_time
                    FROM prop_odds_snapshots
                    WHERE commence_time >= UTC_TIMESTAMP() - INTERVAL ? HOUR
                    GROUP BY player_id, market
                ) ev ON ev.player_id = x.player_id AND ev.market = x.market AND ev.commence_time = x.commence_time
                GROUP BY x.player_id, x.market, x.book, x.event_id
            ) latest
              ON latest.player_id = s.player_id AND latest.market = s.market AND latest.book = s.book
             AND latest.event_id = s.event_id AND latest.captured_at = s.captured_at
            JOIN players p ON p.id = s.player_id AND p.is_tracked = 1
            WHERE 1 = 1 $filter
            ORDER BY s.player_id, s.market, s.book";
        $stmt = $this->db->prepare($sql);
        $stmt->execute($params);

        $grouped = [];
        foreach ($stmt->fetchAll() as $r) {
            $key = $r['player_id'] . ':' . $r['market'];
            $grouped[$key]['playerId'] = $r['player_id'];
            $grouped[$key]['market'] = $r['market'];
            $grouped[$key]['eventId'] = $r['event_id'];
            $grouped[$key]['updatedAt'] = max($grouped[$key]['updatedAt'] ?? '', $r['captured_at']);
            $grouped[$key]['books'][] = [
                'book' => $r['book'],
                'line' => (float) $r['line'],
                'over' => (int) $r['over_odds'],
                'under' => (int) $r['under_odds'],
            ];
        }

        $moveStmt = $this->db->prepare(
            'SELECT captured_at, line, over_odds, under_odds FROM line_movements
             WHERE player_id = ? AND market = ? AND event_id = ? ORDER BY captured_at'
        );

        $out = [];
        foreach ($grouped as $key => $g) {
            $line = self::consensusLine($g['books']);
            $moveStmt->execute([$g['playerId'], $g['market'], $g['eventId']]);
            $movement = array_map(fn ($m) => [
                't' => self::isoUtc($m['captured_at']),
                'line' => (float) $m['line'],
                'over' => (int) $m['over_odds'],
                'under' => (int) $m['under_odds'],
            ], $moveStmt->fetchAll());
            $out[] = [
                'id' => $key,
                'playerId' => $g['playerId'],
                'market' => $g['market'],
                'line' => $line,
                'openLine' => $movement ? $movement[0]['line'] : $line,
                'books' => $g['books'],
                'movement' => $movement,
                'updatedAt' => self::isoUtc($g['updatedAt']),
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
                SELECT l.player_id, l.game_date, l.season, l.opponent, l.is_home, l.result, l.minutes, l.snaps, l.snap_pct,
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
            if ($r['sport'] === 'NBA') {
                $stats['pra'] = ($stats['pts'] ?? 0) + ($stats['reb'] ?? 0) + ($stats['ast'] ?? 0);
            }
            return [
                'id' => $r['player_id'] . '-' . $r['game_date'],
                'playerId' => $r['player_id'],
                'date' => $r['game_date'],
                'season' => (int) $r['season'],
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
