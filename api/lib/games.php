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
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
        return $done;
    }

    /**
     * Status and scores from a /scores response for the games we store.
     * @return int games updated
     */
    public function scores(string $sport, mixed $json, bool $dryRun): int
    {
        $rows = self::scoreRows($json);
        if ($dryRun || !$rows) {
            return 0;
        }
        $upd = $this->db->prepare('UPDATE games SET status = ?, home_score = ?, away_score = ?, scores_at = UTC_TIMESTAMP()
            WHERE sport = ? AND event_id = ? AND NOT (status <=> ? AND home_score <=> ? AND away_score <=> ?)');
        $n = 0;
        foreach ($rows as $id => [$status, $hs, $as]) {
            $upd->execute([$status, $hs, $as, $sport, $id, $status, $hs, $as]);
            $n += $upd->rowCount();
        }
        return $n;
    }

    /**
     * Public and static for tests.
     * @return array<string, array{0:string, 1:?int, 2:?int}> event id => [status, home score, away score]
     */
    public static function scoreRows(mixed $json): array
    {
        $rows = is_array($json) ? (array_is_list($json) ? $json : (array) ($json['data'] ?? $json['scores'] ?? $json['events'] ?? [])) : [];
        $out = [];
        foreach ($rows as $g) {
            $id = is_array($g) && is_scalar($g['id'] ?? null) ? (string) $g['id'] : '';
            if ($id === '') {
                continue;
            }
            $status = (string) ($g['status'] ?? (($g['completed'] ?? false) === true ? 'final' : 'upcoming'));
            $out[$id] = [substr($status, 0, 16), is_numeric($g['home_score'] ?? null) ? (int) $g['home_score'] : null,
                is_numeric($g['away_score'] ?? null) ? (int) $g['away_score'] : null];
        }
        return $out;
    }
}
