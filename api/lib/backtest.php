<?php
/**
 * Model backtesting: how well do PropPulse's probabilities match what actually happened?
 *
 * 1. ClosingLineArchive (run by every odds sync) keeps one pre-game row per player × market × event
 *    in prop_closing_lines: the consensus line, Pinnacle's price at it, and the best over / under
 *    price. Raw quotes are pruned within days (see OddsPruner), so without this archive there would
 *    be nothing to backtest against after a week.
 * 2. Backtest::run() joins those rows with the box score (player_game_logs) and, using only games
 *    played BEFORE each game, recomputes what the app would have shown:
 *      - market      the market anchor the slip uses (Pinnacle no-vig at the line, else the best
 *                    price's implied probability)
 *      - pinnacle    Pinnacle no-vig alone (where Pinnacle quoted the line)
 *      - l20         raw L20 hit rate (pushes excluded), as the Board shows it
 *      - laplace     (hits + 1) / (games + 2) over L20
 *      - app         the slip's blended leg probability (src/lib/parlay.ts legProbability)
 *    and scores each against the outcome with the Brier score, log loss and calibration error.
 *    Edge Score is not a probability: it is checked by bucket (Strong / Lean / Neutral / Weak) for
 *    hit rate vs. the price's implied probability and flat-stake ROI. Same-game correlation is
 *    checked by scoring the joint "both overs hit" probability with and without the co-hit lift.
 *
 * Nothing here changes the model. It measures it, so a methodology change can be justified (or
 * rejected) by numbers: compare the candidates' Brier / ECE on the same observations first.
 */
declare(strict_types=1);

require_once __DIR__ . '/analytics.php';

// ------------------------------------------------------------------------------ metrics (pure)

/**
 * Brier score, log loss, base-rate reference and calibration for binary predictions.
 * @param array<int, array{p: float, y: int}> $obs
 */
function pp_bt_metrics(array $obs, int $bins = 10): array
{
    $n = count($obs);
    if ($n === 0) {
        return ['n' => 0, 'baseRate' => null, 'meanPrediction' => null, 'brier' => null, 'brierReference' => null, 'brierSkill' => null, 'logLoss' => null, 'ece' => null, 'mce' => null, 'bins' => []];
    }
    $brier = $ll = $sumY = $sumP = 0.0;
    $bucket = array_fill(0, $bins, ['n' => 0, 'p' => 0.0, 'y' => 0]);
    foreach ($obs as $o) {
        $p = min(1.0, max(0.0, (float) $o['p']));
        $y = (int) $o['y'];
        $brier += ($p - $y) ** 2;
        $pc = min(1 - 1e-6, max(1e-6, $p));
        $ll -= $y ? log($pc) : log(1 - $pc);
        $sumY += $y;
        $sumP += $p;
        $b = min($bins - 1, (int) floor($p * $bins));
        $bucket[$b]['n']++;
        $bucket[$b]['p'] += $p;
        $bucket[$b]['y'] += $y;
    }
    $base = $sumY / $n;
    $ref = $base * (1 - $base); // Brier of always predicting the base rate
    $ece = $mce = 0.0;
    $out = [];
    foreach ($bucket as $i => $b) {
        if ($b['n'] === 0) {
            continue;
        }
        $meanP = $b['p'] / $b['n'];
        $obsRate = $b['y'] / $b['n'];
        $gap = abs($meanP - $obsRate);
        $ece += ($b['n'] / $n) * $gap;
        $mce = max($mce, $gap);
        $out[] = ['from' => $i / $bins, 'to' => ($i + 1) / $bins, 'n' => $b['n'], 'meanPrediction' => round($meanP, 4), 'observed' => round($obsRate, 4)];
    }
    return [
        'n' => $n,
        'baseRate' => round($base, 4),
        'meanPrediction' => round($sumP / $n, 4),
        'brier' => round($brier / $n, 5),
        'brierReference' => round($ref, 5),
        'brierSkill' => $ref > 0 ? round(1 - ($brier / $n) / $ref, 4) : null,
        'logLoss' => round($ll / $n, 5),
        'ece' => round($ece, 4),
        'mce' => round($mce, 4),
        'bins' => $out,
    ];
}

/** Mirror of legProbability() in src/lib/parlay.ts. */
function pp_bt_leg_probability(int $hits, int $total, ?float $fair): ?float
{
    $w = $total / ($total + 20);
    if ($fair !== null) {
        return $total ? $w * ($hits / $total) + (1 - $w) * $fair : $fair;
    }
    return $total ? ($hits + 1) / ($total + 2) : null;
}

/** Mirror of shrinkLift() in src/lib/parlay.ts. */
function pp_bt_shrink_lift(float $lift, int $paired): float
{
    $shrunk = 1 + (($lift ?: 1.0) - 1) * ($paired / ($paired + 10));
    return min(2.5, max(0.4, $shrunk));
}

/** Edge Score label, as src/components/ui/EdgeRing.tsx shows it. */
function pp_bt_edge_label(int $score): string
{
    return $score >= 70 ? 'Strong' : ($score >= 55 ? 'Lean' : ($score >= 40 ? 'Neutral' : 'Weak'));
}

/**
 * One closing-line archive row from one prop's book quotes (all for the same player × market × event).
 * Consensus line: Pinnacle's when it quotes, else the most common line (as MysqlRepository does).
 * @param array<int, array{book: string, line: float|string, over_odds: int|string, under_odds: int|string, captured_at: string}> $quotes
 */
function pp_bt_closing_row(array $quotes): ?array
{
    if (!$quotes) {
        return null;
    }
    $books = array_map(fn ($q) => ['book' => (string) $q['book'], 'line' => (float) $q['line'], 'over' => (int) $q['over_odds'], 'under' => (int) $q['under_odds']], $quotes);
    $line = MysqlRepository::consensusLine($books);
    $sharp = null;
    foreach ($books as $b) {
        if ($b['book'] === 'pinnacle') {
            $sharp = $b;
        }
    }
    $atLine = array_values(array_filter($books, fn ($b) => abs($b['line'] - $line) < 1e-9));
    $bestOver = $bestUnder = null;
    foreach ($atLine as $b) {
        if ($bestOver === null || pp_american_to_decimal($b['over']) > pp_american_to_decimal($bestOver['over'])) {
            $bestOver = $b;
        }
        if ($bestUnder === null || pp_american_to_decimal($b['under']) > pp_american_to_decimal($bestUnder['under'])) {
            $bestUnder = $b;
        }
    }
    return [
        'line' => $line,
        'sharp_line' => $sharp['line'] ?? null,
        'sharp_over' => $sharp['over'] ?? null,
        'sharp_under' => $sharp['under'] ?? null,
        'best_over' => $bestOver['over'],
        'best_over_book' => $bestOver['book'],
        'best_under' => $bestUnder['under'],
        'best_under_book' => $bestUnder['book'],
        'books' => count($books),
        'captured_at' => max(array_map(fn ($q) => (string) $q['captured_at'], $quotes)),
    ];
}

// ------------------------------------------------------------------------- closing-line archive

/**
 * Copies the last pre-game quotes of each prop into prop_closing_lines. Only quotes captured at or
 * before the game's start are used (an in-play price would leak the result into the backtest);
 * a later pre-game capture replaces an earlier one.
 */
final class ClosingLineArchive
{
    public function __construct(private PDO $db, private ?SyncLogger $log = null)
    {
    }

    /** @return int props archived or refreshed */
    public function run(int $daysBack = 6): int
    {
        $q = $this->db->prepare(
            "SELECT c.player_id, c.market, c.book, c.event_id, c.commence_time, c.line, c.over_odds, c.under_odds, c.captured_at, p.sport
             FROM prop_odds_current c JOIN players p ON p.id = c.player_id
             WHERE c.captured_at <= c.commence_time
               AND c.commence_time >= UTC_TIMESTAMP() - INTERVAL ? DAY
               AND c.commence_time <= UTC_TIMESTAMP() + INTERVAL 45 MINUTE
             ORDER BY c.player_id, c.market, c.event_id"
        );
        $q->execute([$daysBack]);
        $groups = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $groups[$r['player_id'] . "\x1f" . $r['market'] . "\x1f" . $r['event_id']][] = $r;
        }
        $up = $this->db->prepare(
            'INSERT INTO prop_closing_lines (player_id, sport, market, event_id, commence_time, line, sharp_line, sharp_over, sharp_under,
                                             best_over, best_over_book, best_under, best_under_book, books, captured_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               line = IF(VALUES(captured_at) >= captured_at, VALUES(line), line),
               sharp_line = IF(VALUES(captured_at) >= captured_at, VALUES(sharp_line), sharp_line),
               sharp_over = IF(VALUES(captured_at) >= captured_at, VALUES(sharp_over), sharp_over),
               sharp_under = IF(VALUES(captured_at) >= captured_at, VALUES(sharp_under), sharp_under),
               best_over = IF(VALUES(captured_at) >= captured_at, VALUES(best_over), best_over),
               best_over_book = IF(VALUES(captured_at) >= captured_at, VALUES(best_over_book), best_over_book),
               best_under = IF(VALUES(captured_at) >= captured_at, VALUES(best_under), best_under),
               best_under_book = IF(VALUES(captured_at) >= captured_at, VALUES(best_under_book), best_under_book),
               books = IF(VALUES(captured_at) >= captured_at, VALUES(books), books),
               commence_time = VALUES(commence_time),
               captured_at = GREATEST(captured_at, VALUES(captured_at))'
        );
        $n = 0;
        foreach ($groups as $rows) {
            $c = pp_bt_closing_row($rows);
            if ($c === null) {
                continue;
            }
            $f = $rows[0];
            $up->execute([$f['player_id'], $f['sport'], $f['market'], $f['event_id'], $f['commence_time'], $c['line'], $c['sharp_line'], $c['sharp_over'], $c['sharp_under'],
                $c['best_over'], $c['best_over_book'], $c['best_under'], $c['best_under_book'], $c['books'], $c['captured_at']]);
            $n++;
        }
        $this->log?->info("  closing lines: {$n} prop(s) archived for backtesting");
        return $n;
    }
}

// ------------------------------------------------------------------------------------ backtest

final class Backtest
{
    /** Games are matched to the box score on this "local" date: commence time minus 10 h. */
    private const LOCAL_OFFSET_HOURS = 10;

    /** $db is only needed by run(); evaluate() is pure. */
    public function __construct(private ?PDO $db = null)
    {
    }

    /**
     * @param string $from inclusive, Y-m-d (game start, UTC)
     * @param string $to   inclusive, Y-m-d
     */
    public function run(string $from, string $to, ?string $sport = null, int $maxRows = 20000): array
    {
        if ($this->db === null) {
            throw new LogicException('Backtest::run() needs a database');
        }
        $params = [$from . ' 00:00:00', $to . ' 23:59:59'];
        $sportSql = '';
        if ($sport !== null) {
            $sportSql = ' AND c.sport = ?';
            $params[] = $sport;
        }
        // Only games that should be over (started 6 h+ ago).
        $q = $this->db->prepare(
            "SELECT c.*, p.position, p.team AS player_team, g.home_abbr, g.away_abbr
             FROM prop_closing_lines c
             JOIN players p ON p.id = c.player_id
             LEFT JOIN games g ON g.sport = c.sport AND g.event_id = c.event_id
             WHERE c.commence_time BETWEEN ? AND ? AND c.commence_time < UTC_TIMESTAMP() - INTERVAL 6 HOUR $sportSql
             ORDER BY c.commence_time
             LIMIT " . (int) $maxRows
        );
        $q->execute($params);
        $rows = $q->fetchAll(PDO::FETCH_ASSOC);
        return $this->evaluate($rows, $this->logsFor($rows), $this->ranks());
    }

    /**
     * Pure evaluation over archive rows and box scores (tests call this directly).
     * @param array<int, array> $rows prop_closing_lines rows (+ position, player_team, home_abbr, away_abbr)
     * @param array<string, array<int, array>> $logsByPlayer most recent first: date, team, opponent, stats
     * @param array<string, int> $ranks "sport:team:position:market" → defense rank (1 = toughest)
     */
    public function evaluate(array $rows, array $logsByPlayer, array $ranks = []): array
    {
        $models = ['market' => [], 'pinnacle' => [], 'l20' => [], 'laplace' => [], 'app' => []];
        $common = ['market' => [], 'l20' => [], 'laplace' => [], 'app' => []];
        $edge = [];
        $counts = ['props' => count($rows), 'noOutcome' => 0, 'pushes' => 0, 'noHistory' => 0, 'scored' => 0];
        $byEvent = [];
        foreach ($rows as $r) {
            $market = (string) $r['market'];
            $line = (float) $r['line'];
            $logs = $logsByPlayer[$r['player_id']] ?? [];
            $out = $this->outcomeIndex($r, $logs);
            if ($out === null || !isset($logs[$out]['stats'][$market])) {
                $counts['noOutcome']++;
                continue;
            }
            $value = (float) $logs[$out]['stats'][$market];
            $prior = array_slice($logs, $out + 1, 20); // strictly before this game
            $over = pp_summarize($prior, $market, $line, 'over');
            $under = pp_summarize($prior, $market, $line, 'under');
            $l10o = pp_summarize(array_slice($prior, 0, 10), $market, $line, 'over');
            $l10u = pp_summarize(array_slice($prior, 0, 10), $market, $line, 'under');

            $sharpFair = $r['sharp_line'] !== null && abs((float) $r['sharp_line'] - $line) < 1e-9 && $r['sharp_over'] !== null
                ? pp_devig((float) $r['sharp_over'], (float) $r['sharp_under'], 'over') : null;
            $fair = $sharpFair ?? pp_american_to_prob((float) $r['best_over']);
            $app = pp_bt_leg_probability($over['hits'], $over['total'], $fair);

            // Edge Score for the side the Board would show (propRow), against its best price.
            $side = $l10o['rate'] + $over['rate'] * 0.5 >= $l10u['rate'] + $under['rate'] * 0.5 ? 'over' : 'under';
            $l10 = $side === 'over' ? $l10o : $l10u;
            $sideOdds = (float) ($side === 'over' ? $r['best_over'] : $r['best_under']);
            $opp = (string) ($logs[$out]['opponent'] ?? '');
            $rank = $ranks[$r['sport'] . ':' . $opp . ':' . $r['position'] . ':' . $market] ?? null;

            if (pp_is_push($value, $line)) {
                $counts['pushes']++;
                if ($l10['total'] > 0) {
                    $e = pp_edge_score($l10['rate'], $rank, PP_TEAM_COUNT[$r['sport']] ?? 30, $side, $sideOdds);
                    $edge[pp_bt_edge_label($e['score'])][] = ['y' => null, 'implied' => $e['impliedProb'], 'odds' => $sideOdds];
                }
                continue;
            }
            $y = $value > $line ? 1 : 0;
            $models['market'][] = ['p' => $fair, 'y' => $y];
            if ($sharpFair !== null) {
                $models['pinnacle'][] = ['p' => $sharpFair, 'y' => $y];
            }
            if ($over['total'] > 0) {
                $models['l20'][] = ['p' => $over['rate'], 'y' => $y];
                $models['laplace'][] = ['p' => ($over['hits'] + 1) / ($over['total'] + 2), 'y' => $y];
                foreach (['market' => $fair, 'l20' => $over['rate'], 'laplace' => ($over['hits'] + 1) / ($over['total'] + 2), 'app' => $app] as $k => $p) {
                    $common[$k][] = ['p' => $p, 'y' => $y];
                }
            } else {
                $counts['noHistory']++;
            }
            if ($app !== null) {
                $models['app'][] = ['p' => $app, 'y' => $y];
            }
            if ($l10['total'] > 0) {
                $e = pp_edge_score($l10['rate'], $rank, PP_TEAM_COUNT[$r['sport']] ?? 30, $side, $sideOdds);
                $edge[pp_bt_edge_label($e['score'])][] = ['y' => $side === 'over' ? $y : 1 - $y, 'implied' => $e['impliedProb'], 'odds' => $sideOdds];
            }
            $counts['scored']++;
            $byEvent[$r['sport'] . ':' . $r['event_id']][] = [
                'playerId' => $r['player_id'], 'market' => $market, 'line' => $line, 'p' => $app, 'y' => $y,
                'date' => $logs[$out]['date'], 'logs' => $logs,
            ];
        }

        $report = [
            'counts' => $counts,
            'models' => array_map(fn ($o) => pp_bt_metrics($o), $models),
            'commonSample' => array_map(fn ($o) => pp_bt_metrics($o), $common),
            'edge' => $this->edgeBuckets($edge),
            'correlation' => $this->correlation($byEvent),
        ];
        $report['caveats'] = [
            'Prices are the last pre-game capture (closing line), not the price at the time a pick was made.',
            'Matchup ranks are the current season\'s defense rankings, not the rankings as of each game.',
            'Hit rates use only games before each game; pushes on whole-number lines are excluded from scoring and counted separately.',
            'Small samples: treat differences smaller than about two standard errors of the Brier score as noise.',
        ];
        return $report;
    }

    /** Index into $logs (most recent first) of this prop's game, or null. */
    private function outcomeIndex(array $r, array $logs): ?int
    {
        $t = strtotime((string) $r['commence_time'] . ' UTC');
        $local = gmdate('Y-m-d', $t - self::LOCAL_OFFSET_HOURS * 3600);
        $dates = [$local, gmdate('Y-m-d', $t), gmdate('Y-m-d', $t - 86400)];
        $teams = array_filter([(string) ($r['home_abbr'] ?? ''), (string) ($r['away_abbr'] ?? '')]);
        foreach ($dates as $d) {
            foreach ($logs as $i => $l) {
                if ($l['date'] !== $d) {
                    continue;
                }
                // With the game's two teams known, the log must be against one of them.
                if (count($teams) === 2 && $l['opponent'] !== '' && !in_array($l['opponent'], $teams, true)) {
                    continue;
                }
                return $i;
            }
        }
        return null;
    }

    private function edgeBuckets(array $edge): array
    {
        $out = [];
        foreach (['Strong', 'Lean', 'Neutral', 'Weak'] as $label) {
            $rows = $edge[$label] ?? [];
            $decided = array_values(array_filter($rows, fn ($e) => $e['y'] !== null));
            $wins = count(array_filter($decided, fn ($e) => $e['y'] === 1));
            $profit = 0.0;
            foreach ($decided as $e) {
                $profit += $e['y'] ? pp_american_to_decimal($e['odds']) - 1 : -1;
            }
            $n = count($decided);
            $implied = $n ? array_sum(array_map(fn ($e) => $e['implied'], $decided)) / $n : null;
            $out[] = [
                'label' => $label,
                'n' => $n,
                'pushes' => count($rows) - $n,
                'hitRate' => $n ? round($wins / $n, 4) : null,
                'impliedProbability' => $implied !== null ? round($implied, 4) : null,
                'hitRateMinusImplied' => $n ? round($wins / $n - $implied, 4) : null,
                'roiFlatStake' => $n ? round($profit / $n, 4) : null,
                'standardError' => $n ? round(sqrt(($wins / $n) * (1 - $wins / $n) / $n), 4) : null,
            ];
        }
        return $out;
    }

    /** Joint "both overs hit" for same-game prop pairs: independence vs. the slip's co-hit lift. */
    private function correlation(array $byEvent, int $maxPairs = 20000): array
    {
        $indep = $adj = [];
        $pairs = 0;
        foreach ($byEvent as $legs) {
            for ($i = 0; $i < count($legs); $i++) {
                for ($j = $i + 1; $j < count($legs); $j++) {
                    $a = $legs[$i];
                    $b = $legs[$j];
                    if ($a['playerId'] === $b['playerId'] || $a['p'] === null || $b['p'] === null || $pairs >= $maxPairs) {
                        continue;
                    }
                    $priorA = array_values(array_filter($a['logs'], fn ($l) => $l['date'] < $a['date']));
                    $priorB = array_values(array_filter($b['logs'], fn ($l) => $l['date'] < $b['date']));
                    $pair = ['legs' => [
                        ['playerId' => 'a', 'market' => $a['market'], 'side' => 'over'],
                        ['playerId' => 'b', 'market' => $b['market'], 'side' => 'over'],
                    ]];
                    $s = pp_co_hit($pair, ['a' => $priorA, 'b' => $priorB], ['a:' . $a['market'] => $a['line'], 'b:' . $b['market'] => $b['line']]);
                    if ($s['paired'] < 5) {
                        continue; // the slip applies no adjustment below 5 decided shared games
                    }
                    $pairs++;
                    $y = $a['y'] && $b['y'] ? 1 : 0;
                    $p0 = $a['p'] * $b['p'];
                    $lift = pp_bt_shrink_lift((float) $s['lift'], (int) $s['paired']);
                    $indep[] = ['p' => $p0, 'y' => $y];
                    $adj[] = ['p' => min(min($a['p'], $b['p']), $p0 * $lift), 'y' => $y];
                }
            }
        }
        return ['pairs' => $pairs, 'independent' => pp_bt_metrics($indep), 'withLift' => pp_bt_metrics($adj)];
    }

    /** @return array<string, array<int, array>> */
    private function logsFor(array $rows): array
    {
        $ids = array_values(array_unique(array_column($rows, 'player_id')));
        $out = [];
        foreach (array_chunk($ids, 200) as $chunk) {
            $cols = implode(', ', array_map(fn ($c) => "l.$c", PP_STAT_COLUMNS));
            $q = $this->db->prepare('SELECT l.player_id, l.game_date, l.team, l.opponent, p.sport, ' . $cols . '
                FROM player_game_logs l JOIN players p ON p.id = l.player_id
                WHERE l.player_id IN (' . implode(',', array_fill(0, count($chunk), '?')) . ')
                ORDER BY l.player_id, l.game_date DESC');
            $q->execute($chunk);
            foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $stats = [];
                foreach (PP_STAT_COLUMNS as $c) {
                    if ($r[$c] !== null) {
                        $stats[$c] = (float) $r[$c];
                    }
                }
                $out[$r['player_id']][] = [
                    'date' => (string) $r['game_date'], 'team' => (string) $r['team'], 'opponent' => (string) $r['opponent'],
                    'stats' => pp_add_combo_stats((string) $r['sport'], $stats),
                ];
            }
        }
        return $out;
    }

    /** @return array<string, int> */
    private function ranks(): array
    {
        $out = [];
        $q = $this->db->query('SELECT d.sport, d.team, d.position, d.stat, d.rank_value FROM team_defense_rankings d
            JOIN (SELECT sport, MAX(season) AS season FROM team_defense_rankings GROUP BY sport) cur ON cur.sport = d.sport AND cur.season = d.season');
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $out[$r['sport'] . ':' . $r['team'] . ':' . $r['position'] . ':' . $r['stat']] = (int) $r['rank_value'];
        }
        return $out;
    }
}
