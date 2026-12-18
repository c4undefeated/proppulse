<?php
/**
 * Historical model-EV validation using only immutable pre-game predictions and verified outcomes.
 * Push rates for whole-number lines are estimated strictly from earlier captured predictions in
 * the same sport/market/line class. Half-point lines have structurally zero push probability.
 */
declare(strict_types=1);

function pp_model_ev_value(?float $probability, ?int $americanOdds, ?float $pushProbability): ?float
{
    if ($probability === null || $americanOdds === null || $pushProbability === null
        || !is_finite($probability) || !is_finite($pushProbability)
        || $probability < 0 || $probability > 1 || $pushProbability < 0 || $pushProbability >= 1
        || $americanOdds === 0 || abs($americanOdds) < 100) {
        return null;
    }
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

/**
 * @param array<int,array<string,mixed>> $rows ordered by captured_at ascending
 * @return array<string,mixed>
 */
function pp_model_ev_backtest_rows(array $rows, int $minimumPushSamples = 20): array
{
    $history = [];
    $buckets = [];
    $overall = ['picks' => 0, 'wins' => 0, 'losses' => 0, 'pushes' => 0, 'evSum' => 0.0, 'returnSum' => 0.0];
    $skipped = ['missing_probability_or_price' => 0, 'push_history_too_thin' => 0];
    foreach ($rows as $row) {
        $line = (float) $row['line'];
        $whole = abs($line - round($line)) < 1e-9;
        $key = $row['sport'] . '|' . $row['market'] . '|' . ($whole ? 'whole' : 'half');
        $prior = $history[$key] ?? ['total' => 0, 'pushes' => 0];
        $pushProbability = $whole
            ? ($prior['total'] >= $minimumPushSamples ? $prior['pushes'] / $prior['total'] : null)
            : 0.0;
        foreach (['over', 'under'] as $side) {
            $prob = $row['prob_' . $side] !== null ? (float) $row['prob_' . $side] : null;
            $odds = $row['best_' . $side . '_odds'] !== null ? (int) $row['best_' . $side . '_odds'] : null;
            if ($prob === null || $odds === null || $pushProbability === null) {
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
                $b['pushes']++; $overall['pushes']++;
            } else {
                $won = (int) $row['outcome_' . $side] === 1;
                $profit = $won ? ($odds > 0 ? $odds / 100 : 100 / abs($odds)) : -1.0;
                $b[$won ? 'wins' : 'losses']++;
                $overall[$won ? 'wins' : 'losses']++;
                $b['returnSum'] += $profit;
                $overall['returnSum'] += $profit;
            }
            unset($b);
        }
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
    return [
        'minimumPriorPushSamples' => $minimumPushSamples,
        'overall' => $format($overall),
        'evBuckets' => $ordered,
        'skipped' => $skipped,
        'method' => 'Both sides scored at the exact captured line and best captured price. Whole-line push probability uses only earlier graded predictions in the same sport, market and whole-line class; half-lines use zero. Realized ROI is flat-stake net return per decided pick; pushes return stake and are excluded from the ROI denominator.',
    ];
}
