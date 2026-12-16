<?php
/**
 * Games tab storage: the schedule + game lines from PropLine's bulk /odds response (fetched for
 * props anyway) and scores from /scores. See the games / game_lines tables in database/schema.sql.
 */
declare(strict_types=1);

final class GameLinesSync
{
    public function __construct(private PDO $db, private SyncLogger $log)
    {
    }

    /**
     * @param array{events: array<int, array{id:string, home:string, away:string, commence:string}>,
     *              lines: array<int, array{eventId:string, book:string, market:string, side:string, point:?float, price:int}>} $games
     * @return array{games:int, lines:int}
     */
    public function store(string $sport, array $games, bool $dryRun): array
    {
        $done = ['games' => count($games['events']), 'lines' => count($games['lines'])];
        if ($dryRun || !$games['events']) {
            return $done;
        }
        $ev = $this->db->prepare(
            'INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status, lines_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, \'upcoming\', UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE home_team = VALUES(home_team), away_team = VALUES(away_team), home_abbr = VALUES(home_abbr),
                 away_abbr = VALUES(away_abbr), commence_time = VALUES(commence_time), lines_at = VALUES(lines_at)'
        );
        $line = $this->db->prepare(
            'INSERT INTO game_lines (sport, event_id, book, market, side, point, price, open_point, open_price, captured_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE point = VALUES(point), price = VALUES(price), captured_at = VALUES(captured_at)'
        );
        $this->db->beginTransaction();
        try {
            foreach ($games['events'] as $g) {
                $ev->execute([$sport, $g['id'], mb_substr($g['home'], 0, 64), mb_substr($g['away'], 0, 64),
                    pp_team_abbr($sport, $g['home']) ?? '', pp_team_abbr($sport, $g['away']) ?? '', $g['commence']]);
            }
            foreach ($games['lines'] as $l) {
                $line->execute([$sport, $l['eventId'], $l['book'], $l['market'], $l['side'], $l['point'], $l['price'], $l['point'], $l['price']]);
            }
            // A book that stopped quoting a market of a game still listed: drop its old line.
            $keep = [];
            foreach ($games['lines'] as $l) {
                $keep[$l['eventId']][] = $l['book'] . '|' . $l['market'] . '|' . $l['side'];
            }
            foreach ($games['events'] as $g) {
                $k = $keep[$g['id']] ?? [];
                $this->db->prepare('DELETE FROM game_lines WHERE sport = ? AND event_id = ?'
                    . ($k ? " AND CONCAT(book, '|', market, '|', side) NOT IN (" . implode(',', array_fill(0, count($k), '?')) . ')' : ''))
                    ->execute(array_merge([$sport, $g['id']], $k));
            }
            self::repairTeamTotals($this->db, $sport);
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
        return $done;
    }

    /**
     * Before PropLine's `team` field was read, a team total (same "totals" key) could be stored as
     * the game total. Drop any total far below the game's own total (a team total is about half;
     * real books never differ by a third), and fix an "open" that was a team total. Not for soccer,
     * where books' totals (2.5 / 3.5) legitimately differ that much.
     */
    public static function repairTeamTotals(PDO $db, string $sport): void
    {
        if ($sport === 'EPL') {
            return;
        }
        $db->prepare(
            "DELETE l FROM game_lines l JOIN (
                 SELECT sport, event_id, MAX(GREATEST(point, COALESCE(open_point, point))) AS mx
                   FROM game_lines WHERE sport = ? AND market = 'totals' AND point IS NOT NULL GROUP BY sport, event_id
             ) m ON m.sport = l.sport AND m.event_id = l.event_id
             WHERE l.market = 'totals' AND l.point < m.mx * 0.65"
        )->execute([$sport]);
        $db->prepare(
            "UPDATE game_lines SET open_point = point, open_price = price
              WHERE sport = ? AND market = 'totals' AND open_point IS NOT NULL AND open_point < point * 0.65"
        )->execute([$sport]);
    }

    /**
     * Status, scores and (while live) period and clock from a /scores response for the games we store.
     * @return int games updated
     */
    public function scores(string $sport, mixed $json, bool $dryRun): int
    {
        return $dryRun ? 0 : self::applyScores($this->db, $sport, self::scoreRows($json, $sport));
    }

    /** @param array<string, array{0:string, 1:?int, 2:?int, 3:?string, 4:?string}> $rows */
    public static function applyScores(PDO $db, string $sport, array $rows): int
    {
        if (!$rows) {
            return 0;
        }
        $upd = $db->prepare('UPDATE games SET status = ?, home_score = ?, away_score = ?, period = ?, clock = ?, scores_at = UTC_TIMESTAMP()
            WHERE sport = ? AND event_id = ? AND NOT (status <=> ? AND home_score <=> ? AND away_score <=> ? AND period <=> ? AND clock <=> ?)');
        $n = 0;
        foreach ($rows as $id => [$status, $hs, $as, $period, $clock]) {
            $upd->execute([$status, $hs, $as, $period, $clock, $sport, $id, $status, $hs, $as, $period, $clock]);
            $n += $upd->rowCount();
        }
        return $n;
    }

    /**
     * Public and static for tests. Period and clock are kept only while a game is in progress.
     * PropLine (llms-full.txt, Dec 2026): /scores lists "Score, period, clock"; live rows carry
     * `clock` ("6:02", null for MLB) and the live state's `period` ("Q3" / "P2" / "Top 7th") with
     * `period_number`.
     * @return array<string, array{0:string, 1:?int, 2:?int, 3:?string, 4:?string}>
     *         event id => [status, home score, away score, period, clock]
     */
    public static function scoreRows(mixed $json, string $sport = ''): array
    {
        $rows = is_array($json) ? (array_is_list($json) ? $json : (array) ($json['data'] ?? $json['scores'] ?? $json['events'] ?? [])) : [];
        $out = [];
        foreach ($rows as $g) {
            $id = is_array($g) && is_scalar($g['id'] ?? null) ? (string) $g['id'] : '';
            if ($id === '') {
                continue;
            }
            $status = substr((string) ($g['status'] ?? (($g['completed'] ?? false) === true ? 'final' : 'upcoming')), 0, 16);
            $live = $status === 'in_progress';
            $out[$id] = [$status, is_numeric($g['home_score'] ?? null) ? (int) $g['home_score'] : null,
                is_numeric($g['away_score'] ?? null) ? (int) $g['away_score'] : null,
                $live ? self::periodLabel($sport, $g) : null,
                $live && is_scalar($g['clock'] ?? null) && trim((string) $g['clock']) !== '' ? mb_substr(trim((string) $g['clock']), 0, 10) : null];
        }
        return $out;
    }

    /** PropLine's own label when it sends one ("Q3", "Halftime"), else one built from the number. */
    public static function periodLabel(string $sport, array $g): ?string
    {
        $p = $g['period'] ?? null;
        if (is_string($p) && trim($p) !== '' && !is_numeric(trim($p))) {
            return mb_substr(trim($p), 0, 16);
        }
        $n = is_numeric($g['period_number'] ?? null) ? (int) $g['period_number'] : (is_numeric($p) ? (int) $p : 0);
        if ($n < 1) {
            return null;
        }
        return match ($sport) {
            'NBA', 'NFL' => $n <= 4 ? "Q$n" : ($n === 5 ? 'OT' : 'OT' . ($n - 4)),
            'NHL' => $n <= 3 ? "P$n" : ($n === 4 ? 'OT' : 'SO'),
            'EPL' => $n === 1 ? '1st half' : ($n === 2 ? '2nd half' : 'ET'),
            'UFC' => "R$n",
            'MLB' => 'Inning ' . $n,
            default => "P$n",
        };
    }
}

/**
 * Past results for the Games tab's form / head-to-head: final scores from PropLine
 * GET /v1/sports/{key}/scores?date_from=&date_to= (UTC dates, at most 31 days a call; NFL / NBA /
 * NHL / MLB back to their 2025 seasons). A one-time backfill from SEASON_START walks forward a few
 * ranges per run; after that one call a day re-reads the last 3 days. Games stored here keep their
 * own closing lines (game_lines) from the day they were first listed in the odds feed.
 */
final class GameHistory
{
    /** First day to backfill (the 2025 seasons; the Premier League's 2025-26). */
    public const SEASON_START = ['NFL' => '2025-09-01', 'NBA' => '2025-10-15', 'NHL' => '2025-10-01', 'MLB' => '2025-03-20', 'EPL' => '2025-08-10'];

    /** Backfill ranges per league per run (one request each). */
    public const RANGES_PER_RUN = 4;

    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    /**
     * @param array<string, mixed> $state  persisted between runs: ['next' => 'Y-m-d' | null, 'dailyAt' => int]
     * @return array{requests:int, finals:int, state:array<string, mixed>}
     */
    public function run(string $sport, array $state, bool $dryRun): array
    {
        $done = ['requests' => 0, 'finals' => 0, 'state' => $state];
        if (!isset(self::SEASON_START[$sport])) {
            return $done;
        }
        $today = gmdate('Y-m-d');
        $next = (string) ($state['next'] ?? self::SEASON_START[$sport]);
        $backfill = $next <= $today;
        if ($backfill) {
            $ranges = array_slice(self::ranges($next, $today), 0, self::RANGES_PER_RUN);
        } elseif (time() - (int) ($state['dailyAt'] ?? 0) >= 86400) {
            $ranges = [[gmdate('Y-m-d', time() - 3 * 86400), $today]];
            $state['dailyAt'] = time();
        } else {
            return $done;
        }
        $key = PropLineProvider::SPORTS[$sport];
        foreach ($ranges as [$from, $to]) {
            try {
                $json = $this->http->getJson(rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/scores?" . http_build_query(['date_from' => $from, 'date_to' => $to]),
                    ['X-API-Key: ' . PROPLINE_API_KEY]);
            } catch (Throwable $e) {
                $this->log->warn("  results: $from..$to failed: " . $e->getMessage());
                break; // keep what is done; the next run carries on from here
            } finally {
                $done['requests']++;
            }
            $done['finals'] += $this->store($sport, $json, $dryRun);
            if ($backfill) {
                $state['next'] = gmdate('Y-m-d', strtotime("$to 00:00:00 UTC") + 86400);
                if ($to === $today) {
                    $state['dailyAt'] = time(); // caught up: from now on one call a day
                }
            }
        }
        $done['state'] = $state;
        return $done;
    }

    /** Final games from a /scores response into `games` (insert or update). @return int finals read */
    public function store(string $sport, mixed $json, bool $dryRun): int
    {
        $rows = self::finals($sport, $json);
        if ($dryRun || !$rows) {
            return count($rows);
        }
        $up = $this->db->prepare(
            'INSERT INTO games (sport, event_id, home_team, away_team, home_abbr, away_abbr, commence_time, status, home_score, away_score, scores_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, UTC_TIMESTAMP())
             ON DUPLICATE KEY UPDATE status = VALUES(status), home_score = VALUES(home_score), away_score = VALUES(away_score), scores_at = VALUES(scores_at)'
        );
        foreach ($rows as $r) {
            $up->execute([$sport, $r['id'], $r['home'], $r['away'], $r['homeAbbr'], $r['awayAbbr'], $r['commence'], 'final', $r['homeScore'], $r['awayScore']]);
        }
        return count($rows);
    }

    /**
     * Public and static for tests.
     * @return array<int, array{id:string, home:string, away:string, homeAbbr:string, awayAbbr:string, commence:string, homeScore:int, awayScore:int}>
     */
    public static function finals(string $sport, mixed $json): array
    {
        $rows = is_array($json) ? (array_is_list($json) ? $json : (array) ($json['data'] ?? $json['scores'] ?? $json['events'] ?? [])) : [];
        $out = [];
        foreach ($rows as $g) {
            if (!is_array($g) || !is_scalar($g['id'] ?? null) || !is_string($g['home_team'] ?? null) || !is_string($g['away_team'] ?? null)) {
                continue;
            }
            $final = ($g['status'] ?? null) === 'final' || (!isset($g['status']) && ($g['completed'] ?? false) === true);
            $ts = strtotime((string) ($g['commence_time'] ?? ''));
            if (!$final || $ts === false || !is_numeric($g['home_score'] ?? null) || !is_numeric($g['away_score'] ?? null)) {
                continue;
            }
            $out[] = [
                'id' => (string) $g['id'],
                'home' => mb_substr($g['home_team'], 0, 64),
                'away' => mb_substr($g['away_team'], 0, 64),
                'homeAbbr' => pp_team_abbr($sport, $g['home_team']) ?? '',
                'awayAbbr' => pp_team_abbr($sport, $g['away_team']) ?? '',
                'commence' => gmdate('Y-m-d H:i:s', $ts),
                'homeScore' => (int) $g['home_score'],
                'awayScore' => (int) $g['away_score'],
            ];
        }
        return $out;
    }

    /** [from, to] UTC date ranges of at most 31 days covering $from..$to. @return array<int, array{0:string,1:string}> */
    public static function ranges(string $from, string $to): array
    {
        $out = [];
        $t = strtotime("$from 00:00:00 UTC");
        $end = strtotime("$to 00:00:00 UTC");
        while ($t <= $end) {
            $stop = min($t + 30 * 86400, $end);
            $out[] = [gmdate('Y-m-d', $t), gmdate('Y-m-d', $stop)];
            $t = $stop + 86400;
        }
        return $out;
    }
}
