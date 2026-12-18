<?php
/**
 * Historical model-EV validation using immutable pre-game predictions and verified outcomes.
 * Whole-line push rates are grouped by exact sport, market and line, using earlier rows only.
 * Half-point lines have structurally zero push probability.
 */
declare(strict_types=1);

function pp_model_ev_value(?float $probability, ?int $americanOdds, ?float $pushProbability): ?float
{
    if ($probability === null || $americanOdds === null || $pushProbability === null
        || !is_finite($probability) || !is_finite($pushProbability)
        || $probability < 0 || $probability > 1 || $pushProbability < 0 || $pushProbability >= 1
        || $americanOdds === 0 || abs($americanOdds) < 100) return null;
    $decimal = $americanOdds > 0 ? 1 + $americanOdds / 100 : 1 + 100 / abs($americanOdds);
    return (1 - $pushProbability) * ($probability * $decimal - 1);
}

function pp_model_ev_bucket(float $ev): string
{
    if ($ev < -0.05) return 'below_-5';
    if ($ev < 0) return '-5_to_0';
    if ($ev < 0.05) return '0_to_5';
    if ($ev < 0.10) return '5_to_10';
    return '10_plus';
}

function pp_model_probability_bucket(float $probability): string
{
    if ($probability < 0.45) return 'below_45';
    if ($probability < 0.50) return '45_50';
    if ($probability < 0.55) return '50_55';
    if ($probability < 0.60) return '55_60';
    if ($probability < 0.65) return '60_65';
    if ($probability < 0.70) return '65_70';
    return '70_plus';
}

/** @param array<int,array<string,mixed>> $rows ordered by captured_at ASC, id ASC */
function pp_model_ev_backtest_rows(array $rows, int $minimumPushSamples = 20): array
{
    $minimumPushSamples = max(1, $minimumPushSamples);
    $history = [];
    $buckets = [];
    $calibration = [];
    $capturedBoardSide = [
        'over' => ['picks' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'returnSum' => 0.0, 'missingPrice' => 0],
        'under' => ['picks' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'returnSum' => 0.0, 'missingPrice' => 0],
    ];
    $overall = ['picks' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'evSum' => 0.0, 'returnSum' => 0.0];
    $skipped = ['missing_probability_or_price' => 0, 'push_history_too_thin' => 0];

    foreach ($rows as $row) {
        $line = (float) $row['line'];
        $whole = abs($line - round($line)) < 1e-9;
        // Stored prediction lines are DECIMAL(6,1); do not pool different thresholds.
        $key = (string) $row['sport'] . '|' . (string) $row['market'] . '|' . number_format($line, 1, '.', '');
        $prior = $history[$key] ?? ['total' => 0, 'pushes' => 0];
        $pushProbability = $whole
            ? ($prior['total'] >= $minimumPushSamples ? $prior['pushes'] / $prior['total'] : null)
            : 0.0;

        foreach (['over', 'under'] as $side) {
            $prob = $row['prob_' . $side] !== null ? (float) $row['prob_' . $side] : null;
            $odds = $row['best_' . $side . '_odds'] !== null ? (int) $row['best_' . $side . '_odds'] : null;
            $outcome = $row['outcome_' . $side] ?? null;
            $validOutcome = $outcome === 0 || $outcome === '0' || $outcome === 1 || $outcome === '1';

            // Captured probabilities are conditional on a decided outcome. Calibration therefore
            // compares predictions with wins/(wins+losses); pushes are counted but not averaged.
            if ($prob !== null && is_finite($prob) && $prob >= 0 && $prob <= 1) {
                $calKey = pp_model_probability_bucket($prob);
                $calibration[$calKey] ??= ['observations' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'predictedSum' => 0.0];
                $calibration[$calKey]['observations']++;
                if ($row['grade_status'] === 'push') {
                    $calibration[$calKey]['pushes']++;
                } elseif ($validOutcome) {
                    $won = (int) $outcome === 1;
                    $calibration[$calKey][$won ? 'wins' : 'losses']++;
                    $calibration[$calKey]['predictedSum'] += $prob;
                }
            }

            if ($prob === null || $odds === null || $pushProbability === null || ($row['grade_status'] !== 'push' && !$validOutcome)) {
                if ($pushProbability === null) $skipped['push_history_too_thin']++;
                else $skipped['missing_probability_or_price']++;
                continue;
            }
            $ev = pp_model_ev_value($prob, $odds, $pushProbability);
            if ($ev === null) {
                $skipped['missing_probability_or_price']++;
                continue;
            }
            $bucket = pp_model_ev_bucket($ev);
            $buckets[$bucket] ??= ['picks' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'evSum' => 0.0, 'returnSum' => 0.0];
            $b =& $buckets[$bucket];
            $b['picks']++;
            $b['evSum'] += $ev;
            $overall['picks']++;
            $overall['evSum'] += $ev;
            if ($row['grade_status'] === 'push') {
                $b['pushes']++;
                $overall['pushes']++;
            } else {
                $won = (int) $outcome === 1;
                $profit = $won ? ($odds > 0 ? $odds / 100 : 100 / abs($odds)) : -1.0;
                $b[$won ? 'wins' : 'losses']++;
                $overall[$won ? 'wins' : 'losses']++;
                $b['returnSum'] += $profit;
                $overall['returnSum'] += $profit;
            }
            unset($b);
        }

        // edge_side is the immutable legacy Board display side captured at prediction time.
        // It is not a user-submitted wager and does not represent the newer Best Value mode.
        $boardSide = $row['edge_side'] ?? null;
        if ($boardSide === 'over' || $boardSide === 'under') {
            $odds = $row['best_' . $boardSide . '_odds'] !== null ? (int) $row['best_' . $boardSide . '_odds'] : null;
            $outcome = $row['outcome_' . $boardSide] ?? null;
            $validOutcome = $outcome === 0 || $outcome === '0' || $outcome === 1 || $outcome === '1';
            $entry =& $capturedBoardSide[$boardSide];
            if ($row['grade_status'] === 'push') {
                $entry['picks']++;
                $entry['pushes']++;
            } elseif ($validOutcome) {
                if ($odds === null || $odds === 0 || abs($odds) < 100) {
                    $entry['missingPrice']++;
                } else {
                    $won = (int) $outcome === 1;
                    $entry['picks']++;
                    $entry[$won ? 'wins' : 'losses']++;
                    $entry['returnSum'] += $won ? ($odds > 0 ? $odds / 100 : 100 / abs($odds)) : -1.0;
                }
            }
            unset($entry);
        }

        // Add this observation only after scoring it, so it can affect later rows but not itself.
        $history[$key] ??= ['total' => 0, 'pushes' => 0];
        $history[$key]['total']++;
        if ($row['grade_status'] === 'push') $history[$key]['pushes']++;
    }

    $format = static function (array $v): array {
        $decided = $v['wins'] + $v['losses'];
        return [
            'picks' => $v['picks'], 'wins' => $v['wins'], 'losses' => $v['losses'], 'pushes' => $v['pushes'],
            'averageProjectedEV' => $v['picks'] ? round($v['evSum'] / $v['picks'], 4) : null,
            'realizedROI' => $decided ? round($v['returnSum'] / $decided, 4) : null,
        ];
    };
    $ordered = [];
    foreach (['below_-5', '-5_to_0', '0_to_5', '5_to_10', '10_plus'] as $name) {
        if (isset($buckets[$name])) $ordered[$name] = $format($buckets[$name]);
    }

    $calibrationReport = [];
    foreach (['below_45', '45_50', '50_55', '55_60', '60_65', '65_70', '70_plus'] as $name) {
        if (!isset($calibration[$name])) continue;
        $v = $calibration[$name];
        $decided = $v['wins'] + $v['losses'];
        $averagePredicted = $decided ? $v['predictedSum'] / $decided : null;
        $actual = $decided ? $v['wins'] / $decided : null;
        $calibrationReport[$name] = [
            'observations' => $v['observations'], 'decided' => $decided,
            'wins' => $v['wins'], 'losses' => $v['losses'], 'pushes' => $v['pushes'],
            'averagePredictedProbability' => $averagePredicted !== null ? round($averagePredicted, 4) : null,
            'actualWinRate' => $actual !== null ? round($actual, 4) : null,
            'actualMinusPredicted' => $actual !== null && $averagePredicted !== null ? round($actual - $averagePredicted, 4) : null,
        ];
    }

    $boardSideReport = [];
    foreach (['over', 'under'] as $side) {
        $v = $capturedBoardSide[$side];
        $decided = $v['wins'] + $v['losses'];
        $boardSideReport[$side] = [
            'picks' => $v['picks'], 'wins' => $v['wins'], 'losses' => $v['losses'], 'pushes' => $v['pushes'],
            'realizedROI' => $decided ? round($v['returnSum'] / $decided, 4) : null,
            'missingPrice' => $v['missingPrice'],
        ];
    }

    return [
        'minimumPriorPushSamples' => $minimumPushSamples,
        'pushHistoryGrouping' => 'exact sport + market + line; only earlier captured rows count',
        'overall' => $format($overall),
        'evBuckets' => $ordered,
        'probabilityCalibration' => [
            'method' => 'Both sides; captured probabilities are conditional on decided outcomes. Average predicted probability and actual win rate use decided outcomes only; pushes are reported separately.',
            'buckets' => $calibrationReport,
        ],
        'capturedBoardSide' => [
            'method' => 'edge_side captured at prediction time (legacy L10/L20 Board display side); not user-submitted picks and not the newer Best Value selection.',
            'bySide' => $boardSideReport,
        ],
        'skipped' => $skipped,
        'method' => 'Both sides scored at the exact captured line and best captured price. Whole-line push probability uses only earlier graded predictions with the exact same sport, market and line; half-lines use zero. Realized ROI is flat-stake net return per decided pick; pushes return stake and are excluded from the ROI denominator.',
    ];
}
