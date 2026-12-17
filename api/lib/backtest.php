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

/**
 * The quotes of one prop that may form its closing line: captured strictly before the game's start
 * (the earliest start known, so a quote taken after a moved-up start is never used), with a valid
 * price, and not a book that had stopped updating the prop (pulled: more than $staleMinutes behind
 * the freshest pre-game quote), using the same pp_quote_filter() the live app applies.
 * @param array<int, array{book: string, line: mixed, over_odds: mixed, under_odds: mixed, captured_at: string, commence_time: string, game_commence?: ?string}> $quotes
 * @return array<int, array> the usable quotes (input shape)
 */
function pp_bt_closing_quotes(array $quotes, int $staleMinutes): array
{
    $pre = [];
    foreach ($quotes as $q) {
        $start = strtotime((string) $q['commence_time'] . ' UTC');
        if (!empty($q['game_commence'])) {
            $start = min($start, strtotime((string) $q['game_commence'] . ' UTC'));
        }
        if (strtotime((string) $q['captured_at'] . ' UTC') < $start) {
            $pre[] = $q + ['over' => $q['over_odds'], 'under' => $q['under_odds']];
        }
    }
    $f = pp_quote_filter($pre, $staleMinutes);
    return array_map(function (array $q): array {
        unset($q['over'], $q['under']);
        return $q;
    }, $f['kept']);
}

// ------------------------------------------------------------------------- closing-line archive

/**
 * Copies the last pre-game quotes of each prop into prop_closing_lines. Only quotes captured strictly
 * before the game's start are used (an in-play price would leak the result into the backtest), pulled
 * books and invalid prices are dropped (pp_bt_closing_quotes), and a stored row is replaced only by a
 * strictly newer capture, so a later run that sees fewer books (the rest already in-play) never
 * overwrites a fuller closing line. The game's two teams are kept for outcome matching.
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
            "SELECT c.player_id, c.market, c.book, c.event_id, c.commence_time, c.line, c.over_odds, c.under_odds, c.captured_at, p.sport,
                    g.commence_time AS game_commence, g.home_abbr, g.away_abbr
             FROM prop_odds_current c JOIN players p ON p.id = c.player_id
             LEFT JOIN games g ON g.sport = p.sport AND g.event_id = c.event_id
             WHERE c.captured_at < c.commence_time
               AND c.commence_time >= UTC_TIMESTAMP() - INTERVAL ? DAY
               AND c.commence_time <= UTC_TIMESTAMP() + INTERVAL 45 MINUTE
             ORDER BY c.player_id, c.market, c.event_id"
        );
        $q->execute([$daysBack]);
        $stale = defined('ODDS_STALE_MINUTES') ? (int) ODDS_STALE_MINUTES : 90;
        $groups = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $groups[$r['player_id'] . "\x1f" . $r['market'] . "\x1f" . $r['event_id']][] = $r;
        }
        $up = $this->db->prepare(
            'INSERT INTO prop_closing_lines (player_id, sport, market, event_id, commence_time, home_abbr, away_abbr, line, sharp_line, sharp_over, sharp_under,
                                             best_over, best_over_book, best_under, best_under_book, books, captured_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE
               line = IF(VALUES(captured_at) > captured_at, VALUES(line), line),
               sharp_line = IF(VALUES(captured_at) > captured_at, VALUES(sharp_line), sharp_line),
               sharp_over = IF(VALUES(captured_at) > captured_at, VALUES(sharp_over), sharp_over),
               sharp_under = IF(VALUES(captured_at) > captured_at, VALUES(sharp_under), sharp_under),
               best_over = IF(VALUES(captured_at) > captured_at, VALUES(best_over), best_over),
               best_over_book = IF(VALUES(captured_at) > captured_at, VALUES(best_over_book), best_over_book),
               best_under = IF(VALUES(captured_at) > captured_at, VALUES(best_under), best_under),
               best_under_book = IF(VALUES(captured_at) > captured_at, VALUES(best_under_book), best_under_book),
               books = IF(VALUES(captured_at) > captured_at, VALUES(books), books),
               commence_time = IF(VALUES(captured_at) > captured_at, VALUES(commence_time), commence_time),
               home_abbr = COALESCE(VALUES(home_abbr), home_abbr),
               away_abbr = COALESCE(VALUES(away_abbr), away_abbr),
               captured_at = GREATEST(captured_at, VALUES(captured_at))'
        );
        $n = 0;
        foreach ($groups as $rows) {
            $c = pp_bt_closing_row(pp_bt_closing_quotes($rows, $stale));
            if ($c === null) {
                continue;
            }
            $f = $rows[0];
            $start = $f['game_commence'] !== null && strtotime($f['game_commence'] . ' UTC') < strtotime($f['commence_time'] . ' UTC') ? $f['game_commence'] : $f['commence_time'];
            $up->execute([$f['player_id'], $f['sport'], $f['market'], $f['event_id'], $start, $f['home_abbr'] ?: null, $f['away_abbr'] ?: null, $c['line'], $c['sharp_line'], $c['sharp_over'], $c['sharp_under'],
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
            "SELECT c.*, p.position, p.team AS player_team,
                    COALESCE(NULLIF(c.home_abbr, ''), g.home_abbr) AS home_abbr, COALESCE(NULLIF(c.away_abbr, ''), g.away_abbr) AS away_abbr
             FROM prop_closing_lines c
             JOIN players p ON p.id = c.player_id
             LEFT JOIN games g ON g.sport = c.sport AND g.event_id = c.event_id
             WHERE c.commence_time BETWEEN ? AND ? AND c.commence_time < UTC_TIMESTAMP() - INTERVAL 6 HOUR $sportSql
             ORDER BY c.commence_time
             LIMIT " . (int) $maxRows
        );
        $q->execute($params);
        $rows = $q->fetchAll(PDO::FETCH_ASSOC);
        $sched = $this->db->prepare("SELECT sport, event_id, home_abbr, away_abbr, commence_time FROM games
            WHERE commence_time BETWEEN ? - INTERVAL 1 DAY AND ? + INTERVAL 1 DAY" . ($sport !== null ? ' AND sport = ?' : ''));
        $sched->execute($sport !== null ? [$params[0], $params[1], $sport] : [$params[0], $params[1]]);
        return $this->evaluate($rows, $this->logsFor($rows), $this->ranks(), $sched->fetchAll(PDO::FETCH_ASSOC),
            defined('ODDS_STALE_MINUTES') ? (int) ODDS_STALE_MINUTES : 90);
    }

    /**
     * Pure evaluation over archive rows and box scores (tests call this directly).
     *
     * Both sides of every prop are scored with side-specific numbers: P(over) against "went over"
     * and P(under) against "went under", each from that side's own market price (Pinnacle no-vig at
     * the line, else that side's best price), its own hit history and the slip's blend for that side.
     * `models` / `commonSample` pool both sides; `bySide` has over and under separately.
     *
     * Only VERIFIED outcome matches are scored (see matchOutcome); uncertain ones are counted under
     * counts.uncertain by reason and left out, never treated as results.
     *
     * @param array<int, array> $rows prop_closing_lines rows (+ position, player_team, home_abbr, away_abbr)
     * @param array<string, array<int, array>> $logsByPlayer most recent first: date, team, opponent, stats
     * @param array<string, int> $ranks "sport:team:position:market" → defense rank (1 = toughest)
     * @param array<int, array{sport: string, event_id: string, home_abbr: ?string, away_abbr: ?string, commence_time: string}> $schedule
     *        other known games (for doubleheader detection); the rows' own events are always included
     */
    public function evaluate(array $rows, array $logsByPlayer, array $ranks = [], array $schedule = [], int $staleCloseMinutes = 90): array
    {
        $sides = ['over', 'under'];
        $blank = fn (array $keys) => array_fill_keys($keys, []);
        $models = ['over' => $blank(['market', 'pinnacle', 'l20', 'laplace', 'app']), 'under' => $blank(['market', 'pinnacle', 'l20', 'laplace', 'app'])];
        $common = ['over' => $blank(['market', 'l20', 'laplace', 'app']), 'under' => $blank(['market', 'l20', 'laplace', 'app'])];
        $edge = [];
        $counts = ['props' => count($rows), 'noOutcome' => 0, 'pushes' => 0, 'noHistory' => 0, 'scored' => 0, 'verified' => 0,
            'uncertain' => ['adjacentDate' => 0, 'teamsUnknown' => 0, 'doubleheader' => 0, 'ambiguous' => 0], 'staleClose' => 0];
        $byEvent = [];
        $teamDay = $this->teamDays(array_merge($schedule, $rows));
        foreach ($rows as $r) {
            $market = (string) $r['market'];
            $line = (float) $r['line'];
            // A closing price captured long before the start is a prop the books pulled: not a closing line.
            $closeAge = strtotime((string) $r['commence_time'] . ' UTC') - strtotime((string) $r['captured_at'] . ' UTC');
            if ($closeAge > $staleCloseMinutes * 60) {
                $counts['staleClose']++;
                continue;
            }
            $logs = $logsByPlayer[$r['player_id']] ?? [];
            $m = $this->matchOutcome($r, $logs, $teamDay);
            if ($m['index'] === null || !isset($logs[$m['index']]['stats'][$market])) {
                if ($m['status'] === 'uncertain') {
                    $counts['uncertain'][$m['reason']]++;
                } else {
                    $counts['noOutcome']++;
                }
                continue;
            }
            if ($m['status'] === 'uncertain') {
                $counts['uncertain'][$m['reason']]++;
                continue;
            }
            $counts['verified']++;
            $out = $m['index'];
            $value = (float) $logs[$out]['stats'][$market];
            $prior = array_slice($logs, $out + 1, 20); // strictly before this game
            $p = [];
            foreach ($sides as $side) {
                $hist = pp_summarize($prior, $market, $line, $side);
                $l10 = pp_summarize(array_slice($prior, 0, 10), $market, $line, $side);
                $sharpFair = $r['sharp_line'] !== null && abs((float) $r['sharp_line'] - $line) < 1e-9 && $r['sharp_over'] !== null && $r['sharp_under'] !== null
                    ? pp_devig((float) $r['sharp_over'], (float) $r['sharp_under'], $side) : null;
                $best = (float) ($side === 'over' ? $r['best_over'] : $r['best_under']);
                $fair = $sharpFair ?? pp_american_to_prob($best);
                $p[$side] = [
                    'hist' => $hist, 'l10' => $l10, 'sharp' => $sharpFair, 'fair' => $fair, 'best' => $best,
                    'app' => pp_bt_leg_probability($hist['hits'], $hist['total'], $fair),
                ];
            }
            // Edge Score for the side the Board would show (propRow), against its best price.
            $boardSide = $p['over']['l10']['rate'] + $p['over']['hist']['rate'] * 0.5 >= $p['under']['l10']['rate'] + $p['under']['hist']['rate'] * 0.5 ? 'over' : 'under';
            $opp = (string) ($logs[$out]['opponent'] ?? '');
            $rank = $ranks[$r['sport'] . ':' . $opp . ':' . $r['position'] . ':' . $market] ?? null;
            $bs = $p[$boardSide];

            if (pp_is_push($value, $line)) {
                $counts['pushes']++;
                if ($bs['l10']['total'] > 0) {
                    $e = pp_edge_score($bs['l10']['rate'], $rank, PP_TEAM_COUNT[$r['sport']] ?? 30, $boardSide, $bs['best']);
                    $edge[pp_bt_edge_label($e['score'])][] = ['y' => null, 'implied' => $e['impliedProb'], 'odds' => $bs['best']];
                }
                continue;
            }
            $y = ['over' => pp_is_hit($value, $line, 'over') ? 1 : 0, 'under' => pp_is_hit($value, $line, 'under') ? 1 : 0];
            foreach ($sides as $side) {
                $s = $p[$side];
                $models[$side]['market'][] = ['p' => $s['fair'], 'y' => $y[$side]];
                if ($s['sharp'] !== null) {
                    $models[$side]['pinnacle'][] = ['p' => $s['sharp'], 'y' => $y[$side]];
                }
                if ($s['hist']['total'] > 0) {
                    $lap = ($s['hist']['hits'] + 1) / ($s['hist']['total'] + 2);
                    $models[$side]['l20'][] = ['p' => $s['hist']['rate'], 'y' => $y[$side]];
                    $models[$side]['laplace'][] = ['p' => $lap, 'y' => $y[$side]];
                    foreach (['market' => $s['fair'], 'l20' => $s['hist']['rate'], 'laplace' => $lap, 'app' => $s['app']] as $k => $pk) {
                        $common[$side][$k][] = ['p' => $pk, 'y' => $y[$side]];
                    }
                }
                if ($s['app'] !== null) {
                    $models[$side]['app'][] = ['p' => $s['app'], 'y' => $y[$side]];
                }
            }
            if ($p['over']['hist']['total'] === 0) {
                $counts['noHistory']++;
            }
            if ($bs['l10']['total'] > 0) {
                $e = pp_edge_score($bs['l10']['rate'], $rank, PP_TEAM_COUNT[$r['sport']] ?? 30, $boardSide, $bs['best']);
                $edge[pp_bt_edge_label($e['score'])][] = ['y' => $y[$boardSide], 'implied' => $e['impliedProb'], 'odds' => $bs['best']];
            }
            $counts['scored']++;
            $byEvent[$r['sport'] . ':' . $r['event_id']][] = [
                'playerId' => $r['player_id'], 'market' => $market, 'line' => $line,
                'p' => ['over' => $p['over']['app'], 'under' => $p['under']['app']], 'y' => $y,
                'date' => $logs[$out]['date'], 'logs' => $logs,
            ];
        }

        $pool = fn (array $bySide) => array_map(fn ($k) => pp_bt_metrics(array_merge($bySide['over'][$k], $bySide['under'][$k])), array_combine(array_keys($bySide['over']), array_keys($bySide['over'])));
        $report = [
            'counts' => $counts,
            'models' => $pool($models),
            'commonSample' => $pool($common),
            'bySide' => [
                'over' => ['models' => array_map(fn ($o) => pp_bt_metrics($o), $models['over']), 'commonSample' => array_map(fn ($o) => pp_bt_metrics($o), $common['over'])],
                'under' => ['models' => array_map(fn ($o) => pp_bt_metrics($o), $models['under']), 'commonSample' => array_map(fn ($o) => pp_bt_metrics($o), $common['under'])],
            ],
            'edge' => $this->edgeBuckets($edge),
            'correlation' => $this->correlation($byEvent),
        ];
        $report['caveats'] = [
            'Prices are the last pre-game capture (closing line), not the price at the time a pick was made.',
            'Matchup ranks are the current season\'s defense rankings, not the rankings as of each game.',
            'Hit rates use only games before each game; pushes on whole-number lines are excluded from scoring and counted separately.',
            'Both sides are scored with their own prices and outcomes; "both sides" pools the over and the under of each prop, so its sample is twice the number of props and the two halves are not independent.',
            'Only outcomes matched to the right game are scored. Box scores carry no game id, so a game is matched by date in the league\'s home time zone and checked against the archived teams; doubleheaders, neighbouring-date matches and games with unknown teams are counted as uncertain and left out.',
            'Closing prices captured more than ' . $staleCloseMinutes . ' minutes before the start (props the books had pulled) are left out.',
            'Small samples: treat differences smaller than about two standard errors of the Brier score as noise.',
        ];
        return $report;
    }

    /** The box-score date of a game: its start in the league's home time zone (as PropLine game logs are dated). */
    public static function localDate(string $sport, string $commenceUtc): string
    {
        $tz = new DateTimeZone($sport === 'EPL' ? 'Europe/London' : 'America/New_York');
        return (new DateTimeImmutable($commenceUtc, new DateTimeZone('UTC')))->setTimezone($tz)->format('Y-m-d');
    }

    /** "sport|TEAM|date" → distinct event ids, from every known game (doubleheader detection). */
    private function teamDays(array $games): array
    {
        $out = [];
        foreach ($games as $g) {
            if (empty($g['event_id']) || empty($g['commence_time'])) {
                continue;
            }
            $d = self::localDate((string) $g['sport'], (string) $g['commence_time']);
            foreach ([(string) ($g['home_abbr'] ?? ''), (string) ($g['away_abbr'] ?? '')] as $t) {
                if ($t !== '') {
                    $out[$g['sport'] . '|' . strtoupper($t) . '|' . $d][(string) $g['event_id']] = true;
                }
            }
        }
        return $out;
    }

    /**
     * The box score of this prop's game, with how sure the match is.
     *  verified   the log is dated the game's local date, and its team and opponent are the game's two
     *             teams (UFC: one bout per card date, so the date alone identifies it);
     *  uncertain  adjacentDate (only a log a day either side exists), teamsUnknown (the game's teams
     *             were not recorded, so the log cannot be checked), doubleheader (the team played two
     *             games that date and logs keep one row per date), ambiguous (teams match neither way);
     *  none       no log near the date.
     * @return array{index: ?int, status: string, reason: ?string}
     */
    public function matchOutcome(array $r, array $logs, array $teamDay = []): array
    {
        $sport = (string) $r['sport'];
        $day = self::localDate($sport, (string) $r['commence_time']);
        $home = strtoupper((string) ($r['home_abbr'] ?? ''));
        $away = strtoupper((string) ($r['away_abbr'] ?? ''));
        $teamsKnown = $home !== '' && $away !== '' && $sport !== 'UFC';
        $exact = $near = null;
        foreach ($logs as $i => $l) {
            if ($l['date'] === $day) {
                $exact = $i;
                break;
            }
        }
        if ($exact === null) {
            $t = strtotime($day . ' 12:00:00 UTC');
            foreach ($logs as $i => $l) {
                if ($l['date'] === gmdate('Y-m-d', $t - 86400) || $l['date'] === gmdate('Y-m-d', $t + 86400)) {
                    if (!$teamsKnown || $this->teamsMatch($l, $home, $away)) {
                        $near = $i;
                        break;
                    }
                }
            }
            return $near === null
                ? ['index' => null, 'status' => 'none', 'reason' => null]
                : ['index' => $near, 'status' => 'uncertain', 'reason' => 'adjacentDate'];
        }
        $log = $logs[$exact];
        if ($sport === 'UFC') {
            return ['index' => $exact, 'status' => 'verified', 'reason' => null];
        }
        if (!$teamsKnown) {
            return ['index' => $exact, 'status' => 'uncertain', 'reason' => 'teamsUnknown'];
        }
        if (!$this->teamsMatch($log, $home, $away)) {
            // The player's game that date was a different one: not this prop's outcome.
            return ['index' => null, 'status' => 'uncertain', 'reason' => 'ambiguous'];
        }
        $team = strtoupper((string) ($log['team'] ?? ''));
        if ($team === '') {
            $team = strtoupper((string) $log['opponent']) === $home ? $away : $home;
        }
        if (count($teamDay[$sport . '|' . $team . '|' . $day] ?? []) > 1) {
            return ['index' => $exact, 'status' => 'uncertain', 'reason' => 'doubleheader'];
        }
        return ['index' => $exact, 'status' => 'verified', 'reason' => null];
    }

    /** The log's team and opponent are this game's two teams (either may be blank in older logs, not both). */
    private function teamsMatch(array $log, string $home, string $away): bool
    {
        $team = strtoupper((string) ($log['team'] ?? ''));
        $opp = strtoupper((string) ($log['opponent'] ?? ''));
        if ($team === '' && $opp === '') {
            return false;
        }
        if ($team !== '' && $opp !== '') {
            return ($team === $home && $opp === $away) || ($team === $away && $opp === $home);
        }
        return in_array($team !== '' ? $team : $opp, [$home, $away], true);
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

    /**
     * Same-game prop pairs, for every side combination (over+over, under+under, over+under): the joint
     * "both legs hit" probability as independent legs vs. with the slip's co-hit lift, each leg's
     * probability and outcome taken for its own side. Top-level metrics pool all combinations.
     */
    private function correlation(array $byEvent, int $maxPairs = 20000): array
    {
        $combos = ['over+over' => ['over', 'over'], 'under+under' => ['under', 'under'], 'over+under' => ['over', 'under'], 'under+over' => ['under', 'over']];
        $acc = [];
        foreach (['over+over', 'under+under', 'over+under'] as $k) {
            $acc[$k] = ['pairs' => 0, 'independent' => [], 'withLift' => []];
        }
        $pairs = 0;
        foreach ($byEvent as $legs) {
            for ($i = 0; $i < count($legs); $i++) {
                for ($j = $i + 1; $j < count($legs); $j++) {
                    $a = $legs[$i];
                    $b = $legs[$j];
                    if ($a['playerId'] === $b['playerId'] || $pairs >= $maxPairs) {
                        continue;
                    }
                    $priorA = array_values(array_filter($a['logs'], fn ($l) => $l['date'] < $a['date']));
                    $priorB = array_values(array_filter($b['logs'], fn ($l) => $l['date'] < $b['date']));
                    $counted = false;
                    foreach ($combos as $name => [$sa, $sb]) {
                        $pa = $a['p'][$sa];
                        $pb = $b['p'][$sb];
                        if ($pa === null || $pb === null) {
                            continue;
                        }
                        $pair = ['legs' => [
                            ['playerId' => 'a', 'market' => $a['market'], 'side' => $sa],
                            ['playerId' => 'b', 'market' => $b['market'], 'side' => $sb],
                        ]];
                        $s = pp_co_hit($pair, ['a' => $priorA, 'b' => $priorB], ['a:' . $a['market'] => $a['line'], 'b:' . $b['market'] => $b['line']]);
                        if ($s['paired'] < 5) {
                            continue; // the slip applies no adjustment below 5 decided shared games
                        }
                        $bucket = $name === 'under+over' ? 'over+under' : $name;
                        $y = $a['y'][$sa] && $b['y'][$sb] ? 1 : 0;
                        $p0 = $pa * $pb;
                        $lift = pp_bt_shrink_lift((float) $s['lift'], (int) $s['paired']);
                        $acc[$bucket]['pairs']++;
                        $acc[$bucket]['independent'][] = ['p' => $p0, 'y' => $y];
                        $acc[$bucket]['withLift'][] = ['p' => min(min($pa, $pb), $p0 * $lift), 'y' => $y];
                        $counted = true;
                    }
                    if ($counted) {
                        $pairs++;
                    }
                }
            }
        }
        $all = ['independent' => [], 'withLift' => []];
        $bySides = [];
        foreach ($acc as $k => $v) {
            $all['independent'] = array_merge($all['independent'], $v['independent']);
            $all['withLift'] = array_merge($all['withLift'], $v['withLift']);
            $bySides[$k] = ['pairs' => $v['pairs'], 'independent' => pp_bt_metrics($v['independent']), 'withLift' => pp_bt_metrics($v['withLift'])];
        }
        return ['pairs' => $pairs, 'independent' => pp_bt_metrics($all['independent']), 'withLift' => pp_bt_metrics($all['withLift']), 'bySides' => $bySides];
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
