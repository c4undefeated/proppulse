<?php
/**
 * Grade the immutable predictions captured before games, using the same verified game-log matcher
 * as the historical backtest. Original prediction inputs/probabilities are never changed.
 */
declare(strict_types=1);

require_once __DIR__ . '/backtest.php';

final class PredictionGrader
{
    /** Deterministic final-line grading; pushes are neither wins nor losses. */
    public static function gradeResult(float $value, float $line): array
    {
        if (pp_is_push($value, $line)) {
            return ['status' => 'push', 'over' => null, 'under' => null];
        }
        $over = $value > $line ? 1 : 0;
        return ['status' => 'graded', 'over' => $over, 'under' => 1 - $over];
    }

    /** Grade completed predictions. A game must be at least six hours past start before grading. */
    public static function run(PDO $db, ?int $now = null, int $limit = 500): array
    {
        $now ??= time();
        $limit = max(1, min(2000, $limit));
        $cutoff = gmdate('Y-m-d H:i:s', $now - 6 * 3600);
        $q = $db->prepare(
            "SELECT pr.*, p.position, p.team AS player_team,
                    COALESCE(NULLIF(g.home_abbr, ''), '') AS home_abbr,
                    COALESCE(NULLIF(g.away_abbr, ''), '') AS away_abbr
             FROM predictions pr
             JOIN players p ON p.id = pr.player_id
             LEFT JOIN games g ON g.sport = pr.sport AND g.event_id = pr.event_id
             WHERE pr.grade_status = 'pending' AND pr.commence_time <= ?
               AND (pr.grade_checked_at IS NULL OR pr.grade_checked_at <= ?)
             ORDER BY pr.commence_time ASC, pr.id ASC LIMIT $limit"
        );
        $q->execute([$cutoff, gmdate('Y-m-d H:i:s', $now - 6 * 3600)]);
        $rows = $q->fetchAll(PDO::FETCH_ASSOC);
        $out = ['checked' => count($rows), 'graded' => 0, 'pushes' => 0, 'uncertain' => 0, 'waiting' => 0];
        if (!$rows) {
            return $out;
        }

        $ids = array_values(array_unique(array_column($rows, 'player_id')));
        $logsByPlayer = [];
        foreach (array_chunk($ids, 200) as $chunk) {
            $cols = implode(', ', array_map(fn ($c) => "l.$c", PP_STAT_COLUMNS));
            $logs = $db->prepare('SELECT l.player_id, l.game_date, l.team, l.opponent, l.sport, ' . $cols . '
                FROM player_game_logs l WHERE l.player_id IN (' . implode(',', array_fill(0, count($chunk), '?')) . ')
                ORDER BY l.player_id, l.game_date DESC');
            $logs->execute($chunk);
            foreach ($logs->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $stats = [];
                foreach (PP_STAT_COLUMNS as $col) {
                    if ($r[$col] !== null) {
                        $stats[$col] = (float) $r[$col];
                    }
                }
                $logsByPlayer[$r['player_id']][] = [
                    'date' => (string) $r['game_date'],
                    'team' => (string) $r['team'],
                    'opponent' => (string) $r['opponent'],
                    'stats' => pp_add_combo_stats((string) $r['sport'], $stats),
                ];
            }
        }

        $starts = array_map(fn ($r) => strtotime((string) $r['commence_time'] . ' UTC'), $rows);
        $from = gmdate('Y-m-d H:i:s', min($starts) - 86400);
        $to = gmdate('Y-m-d H:i:s', max($starts) + 86400);
        $scheduleQ = $db->prepare("SELECT sport, event_id, home_abbr, away_abbr, commence_time FROM games
            WHERE commence_time BETWEEN ? AND ?");
        $scheduleQ->execute([$from, $to]);
        $schedule = $scheduleQ->fetchAll(PDO::FETCH_ASSOC);
        $teamDay = [];
        foreach (array_merge($schedule, $rows) as $g) {
            if (empty($g['event_id']) || empty($g['commence_time'])) {
                continue;
            }
            $day = Backtest::localDate((string) $g['sport'], (string) $g['commence_time']);
            foreach ([(string) ($g['home_abbr'] ?? ''), (string) ($g['away_abbr'] ?? '')] as $team) {
                if ($team !== '') {
                    $teamDay[$g['sport'] . '|' . strtoupper($team) . '|' . $day][(string) $g['event_id']] = true;
                }
            }
        }

        $matcher = new Backtest();
        $update = $db->prepare("UPDATE predictions
            SET grade_status = ?, outcome_value = ?, outcome_over = ?, outcome_under = ?, graded_at = ?, grade_checked_at = ?, grade_note = NULL
            WHERE id = ? AND grade_status = 'pending'");
        $note = $db->prepare("UPDATE predictions SET grade_note = ?, grade_checked_at = ? WHERE id = ? AND grade_status = 'pending'");
        $checkedAt = gmdate('Y-m-d H:i:s', $now);
        foreach ($rows as $r) {
            $logs = $logsByPlayer[$r['player_id']] ?? [];
            $match = $matcher->matchOutcome($r, $logs, $teamDay);
            if ($match['status'] === 'uncertain') {
                $note->execute([$match['reason'], $checkedAt, $r['id']]);
                $out['uncertain']++;
                continue;
            }
            if ($match['index'] === null) {
                $note->execute(['no_box_score', $checkedAt, $r['id']]);
                $out['waiting']++;
                continue;
            }
            $log = $logs[$match['index']];
            $market = (string) $r['market'];
            if (!array_key_exists($market, $log['stats'])) {
                $note->execute(['stat_missing', $checkedAt, $r['id']]);
                $out['waiting']++;
                continue;
            }
            $value = (float) $log['stats'][$market];
            $line = (float) $r['line'];
            $verdict = self::gradeResult($value, $line);
            $update->execute([$verdict['status'], $value, $verdict['over'], $verdict['under'], $checkedAt, $checkedAt, $r['id']]);
            if ($verdict['status'] === 'push') {
                $out['pushes'] += $update->rowCount();
            } else {
                $out['graded'] += $update->rowCount();
            }
        }
        return $out;
    }

    /** Aggregate actual captured predictions; pushes are reported but excluded from accuracy metrics. */
    public static function report(PDO $db, ?string $sport = null): array
    {
        $where = $sport !== null ? ' AND sport = ?' : '';
        $q = $db->prepare("SELECT sport, market, model_version, grade_status, prob_over, prob_under, edge_side,
                outcome_over, outcome_under
            FROM predictions WHERE grade_status IN ('graded', 'push') $where
            ORDER BY sport, market, model_version");
        $q->execute($sport !== null ? [$sport] : []);
        $groups = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $key = $r['sport'] . '|' . $r['market'] . '|' . $r['model_version'];
            $groups[$key] ??= ['sport' => $r['sport'], 'market' => $r['market'], 'modelVersion' => $r['model_version'],
                'gradedProps' => 0, 'pushes' => 0, 'sides' => 0, 'correct' => 0,
                'boardPicks' => 0, 'boardWins' => 0, 'boardLosses' => 0, 'boardPushes' => 0,
                'brierSum' => 0.0, 'logLossSum' => 0.0, 'bins' => []];
            $g =& $groups[$key];
            if ($r['grade_status'] === 'push') {
                $g['pushes']++;
                if (in_array($r['edge_side'] ?? null, ['over', 'under'], true)) {
                    $g['boardPushes']++;
                }
                unset($g);
                continue;
            }
            $g['gradedProps']++;
            $boardSide = $r['edge_side'] ?? null;
            if (in_array($boardSide, ['over', 'under'], true) && $r['outcome_' . $boardSide] !== null) {
                $g['boardPicks']++;
                if ((int) $r['outcome_' . $boardSide] === 1) {
                    $g['boardWins']++;
                } else {
                    $g['boardLosses']++;
                }
            }
            foreach (['over', 'under'] as $side) {
                $prob = $r['prob_' . $side];
                $outcome = $r['outcome_' . $side];
                if ($prob === null || $outcome === null) {
                    continue;
                }
                $p = max(0.000001, min(0.999999, (float) $prob));
                $y = (int) $outcome;
                $g['sides']++;
                $g['correct'] += (int) (($p >= 0.5) === ($y === 1));
                $g['brierSum'] += ($p - $y) ** 2;
                $g['logLossSum'] += -($y * log($p) + (1 - $y) * log(1 - $p));
                $bin = min(9, (int) floor($p * 10));
                $g['bins'][$bin] ??= ['count' => 0, 'probSum' => 0.0, 'hits' => 0];
                $g['bins'][$bin]['count']++;
                $g['bins'][$bin]['probSum'] += $p;
                $g['bins'][$bin]['hits'] += $y;
            }
            unset($g);
        }
        $result = [];
        foreach ($groups as $g) {
            $n = $g['sides'];
            $calibration = [];
            foreach ($g['bins'] as $bin => $b) {
                $calibration[] = ['range' => sprintf('%.1f–%.1f', $bin / 10, ($bin + 1) / 10),
                    'count' => $b['count'], 'meanProbability' => round($b['probSum'] / $b['count'], 4),
                    'observedRate' => round($b['hits'] / $b['count'], 4)];
            }
            $result[] = ['sport' => $g['sport'], 'market' => $g['market'], 'modelVersion' => $g['modelVersion'],
                'gradedProps' => $g['gradedProps'], 'pushes' => $g['pushes'], 'scoredSides' => $n,
                'classificationAccuracy' => $n ? round($g['correct'] / $n, 4) : null,
                'boardPicks' => $g['boardPicks'],
                'boardWins' => $g['boardWins'],
                'boardLosses' => $g['boardLosses'],
                'boardPushes' => $g['boardPushes'],
                'boardPickHitRate' => $g['boardPicks'] ? round($g['boardWins'] / $g['boardPicks'], 4) : null,
                'brierScore' => $n ? round($g['brierSum'] / $n, 5) : null,
                'logLoss' => $n ? round($g['logLossSum'] / $n, 5) : null, 'calibration' => $calibration];
        }
        // Distinguish future predictions from the genuinely eligible grading queue.
        // The six-hour buffer matches run(); checked rows become retryable after six hours.
        $pendingStats = $db->prepare("SELECT
                COUNT(*) AS total,
                SUM(commence_time > UTC_TIMESTAMP()) AS future,
                SUM(commence_time <= UTC_TIMESTAMP() - INTERVAL 6 HOUR) AS eligible,
                SUM(commence_time <= UTC_TIMESTAMP() - INTERVAL 6 HOUR
                    AND (grade_checked_at IS NULL OR grade_checked_at <= UTC_TIMESTAMP() - INTERVAL 6 HOUR)) AS due,
                SUM(commence_time <= UTC_TIMESTAMP() - INTERVAL 6 HOUR
                    AND grade_checked_at > UTC_TIMESTAMP() - INTERVAL 6 HOUR) AS retry_wait
            FROM predictions WHERE grade_status = 'pending' $where");
        $pendingStats->execute($sport !== null ? [$sport] : []);
        $pendingBreakdown = $pendingStats->fetch(PDO::FETCH_ASSOC) ?: [];
        $pendingNotes = $db->prepare("SELECT COALESCE(grade_note, 'not_checked') AS reason, COUNT(*) AS count
            FROM predictions WHERE grade_status = 'pending' $where
            GROUP BY COALESCE(grade_note, 'not_checked') ORDER BY count DESC LIMIT 12");
        $pendingNotes->execute($sport !== null ? [$sport] : []);
        $oldestEligible = $db->prepare("SELECT MIN(commence_time) FROM predictions
            WHERE grade_status = 'pending' AND commence_time <= UTC_TIMESTAMP() - INTERVAL 6 HOUR $where");
        $oldestEligible->execute($sport !== null ? [$sport] : []);
        $pending = $db->prepare("SELECT COUNT(*) FROM predictions WHERE grade_status = 'pending' $where");
        $pending->execute($sport !== null ? [$sport] : []);
        return ['pending' => (int) $pending->fetchColumn(), 'groups' => $result,
            'pendingBreakdown' => [
                'total' => (int) ($pendingBreakdown['total'] ?? 0),
                'future' => (int) ($pendingBreakdown['future'] ?? 0),
                'eligible' => (int) ($pendingBreakdown['eligible'] ?? 0),
                'due' => (int) ($pendingBreakdown['due'] ?? 0),
                'retryWait' => (int) ($pendingBreakdown['retry_wait'] ?? 0),
                'oldestEligibleCommenceTime' => $oldestEligible->fetchColumn() ?: null,
                'notes' => $pendingNotes->fetchAll(PDO::FETCH_ASSOC),
            ],
            'note' => 'Each graded prop contributes over and under observations. classificationAccuracy is the share of side-level binary classifications that were correct; Brier score, log loss and calibration use both sides. Board picks use the immutable edge_side selected by the Board at capture time; boardPickHitRate is wins divided by decided Board picks, with pushes reported separately. These are not ROI or profitability metrics. Pending includes future predictions; eligible means at least six hours past commencement.'];
    }
}
