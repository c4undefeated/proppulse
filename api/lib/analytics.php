<?php
/**
 * Server-side analytics — a faithful port of src/lib/analytics.ts so server-ranked feeds
 * (get-leaders.php) match what the UI computes.
 */
declare(strict_types=1);

/** Teams (UFC: ranked opponents in the division pool) per league: the N in "rank 1…N". */
const PP_TEAM_COUNT = ['NFL' => 32, 'NBA' => 30, 'MLB' => 30, 'NHL' => 32, 'EPL' => 20, 'UFC' => 18];

function pp_american_to_decimal(float $a): float
{
    return $a > 0 ? 1 + $a / 100 : 1 + 100 / abs($a);
}

function pp_american_to_prob(float $a): float
{
    return $a > 0 ? 100 / ($a + 100) : abs($a) / (abs($a) + 100);
}

function pp_prob_to_american(float $p): int
{
    $q = min(0.995, max(0.005, $p));
    return (int) round($q >= 0.5 ? (-100 * $q) / (1 - $q) : (100 * (1 - $q)) / $q);
}

/** Multiplicative de-vig → fair probability of $side. */
function pp_devig(float $over, float $under, string $side): float
{
    $po = pp_american_to_prob($over);
    $pu = pp_american_to_prob($under);
    return $side === 'over' ? $po / ($po + $pu) : $pu / ($po + $pu);
}

function pp_is_push(float $value, float $threshold): bool
{
    return floor($threshold) === $threshold && $value === $threshold;
}

function pp_is_hit(float $value, float $threshold, string $side): bool
{
    return !pp_is_push($value, $threshold)
        && ($side === 'over' ? $value > $threshold : $value < $threshold);
}

function pp_median(array $vals): float
{
    if (!$vals) {
        return 0.0;
    }
    sort($vals);
    $n = count($vals);
    $mid = intdiv($n, 2);
    return $n % 2 ? (float) $vals[$mid] : ($vals[$mid - 1] + $vals[$mid]) / 2;
}

/**
 * @param array<int, array> $logs most-recent first, each with ['stats' => [...]]
 * @return array{hits:int,total:int,pushes:int,rate:float,avg:float,median:float,streak:int}
 */
function pp_summarize(array $logs, string $market, float $threshold, string $side): array
{
    $vals = [];
    foreach ($logs as $l) {
        if (isset($l['stats'][$market]) && is_numeric($l['stats'][$market])) {
            $vals[] = (float) $l['stats'][$market];
        }
    }
    $pushes = 0;
    $decided = [];
    foreach ($vals as $v) {
        if (pp_is_push($v, $threshold)) {
            $pushes++;
        } else {
            $decided[] = $v;
        }
    }
    $hits = 0;
    foreach ($decided as $v) {
        if (pp_is_hit($v, $threshold, $side)) {
            $hits++;
        }
    }
    $streak = 0;
    foreach ($decided as $v) {
        if (!pp_is_hit($v, $threshold, $side)) {
            break;
        }
        $streak++;
    }
    $n = count($decided);
    return [
        'hits' => $hits,
        'total' => $n,
        'pushes' => $pushes,
        'rate' => $n ? $hits / $n : 0.0,
        'avg' => $n ? array_sum($vals) / $n : 0.0,
        'median' => pp_median($vals),
        'streak' => $streak,
    ];
}

/** Best price for $side among books quoting the consensus line (fallback: any line). */
function pp_best_price(array $prop, string $side): ?array
{
    $pool = array_values(array_filter($prop['books'], fn ($b) => (float) $b['line'] === (float) $prop['line']));
    if (!$pool) {
        $pool = $prop['books'];
    }
    $best = null;
    foreach ($pool as $b) {
        if ($best === null || pp_american_to_decimal((float) $b[$side]) > pp_american_to_decimal((float) $best[$side])) {
            $best = $b;
        }
    }
    return $best ? ['book' => $best['book'], 'odds' => (int) $best[$side], 'line' => (float) $best['line']] : null;
}

/**
 * Edge Score 0–100 = 45×hit rate + 30×matchup softness + 25×odds value.
 */
function pp_edge_score(float $hitRate, ?int $rank, int $teams, string $side, float $bestOdds): array
{
    $hitPts = 45 * $hitRate;
    $r = $rank ?? ($teams + 1) / 2;
    $soft = ($r - 1) / ($teams - 1);
    $matchupPts = 30 * ($side === 'over' ? $soft : 1 - $soft);
    $implied = pp_american_to_prob($bestOdds);
    $valueEdge = $hitRate - $implied;
    $valuePts = 25 * min(1, max(0, ($valueEdge + 0.1) / 0.25));
    return [
        'score' => (int) round(min(100, max(0, $hitPts + $matchupPts + $valuePts))),
        'hitPts' => round($hitPts, 2),
        'matchupPts' => round($matchupPts, 2),
        'valuePts' => round($valuePts, 2),
        'impliedProb' => round($implied, 4),
        'valueEdge' => round($valueEdge, 4),
    ];
}

/**
 * Two players' logs are from the same game: same date, and they were teammates (same team, same
 * opponent) or opponents (each faced the other's team). Without team codes, the date decides.
 */
function pp_same_game(array $lA, array $lB): bool
{
    if ($lA['date'] !== $lB['date']) {
        return false;
    }
    $tA = (string) ($lA['team'] ?? '');
    $tB = (string) ($lB['team'] ?? '');
    $oA = (string) ($lA['opponent'] ?? '');
    $oB = (string) ($lB['opponent'] ?? '');
    if ($tA === '' || $tB === '') {
        return true;
    }
    return ($tA === $tB && $oA === $oB) || ($oA === $tB && $oB === $tA);
}

/**
 * Same-game co-hit stats for a correlation pair (games both players played in, see pp_same_game).
 * @param array<string, array> $logsByPlayer playerId → logs (most-recent first)
 * @param array<string, float> $lines "playerId:market" → line
 */
function pp_co_hit(array $pair, array $logsByPlayer, array $lines): array
{
    [$a, $b] = $pair['legs'];
    $la = $lines[$a['playerId'] . ':' . $a['market']] ?? null;
    $lb = $lines[$b['playerId'] . ':' . $b['market']] ?? null;
    $byDate = [];
    foreach ($logsByPlayer[$a['playerId']] ?? [] as $l) {
        $byDate[$l['date']] = $l;
    }
    $shared = $co = $ha = $hb = 0;
    if ($la !== null && $lb !== null) {
        foreach ($logsByPlayer[$b['playerId']] ?? [] as $lB) {
            $lA = $byDate[$lB['date']] ?? null;
            if (!$lA || !pp_same_game($lA, $lB) || !isset($lA['stats'][$a['market']], $lB['stats'][$b['market']])) {
                continue;
            }
            $shared++;
            $hitA = pp_is_hit((float) $lA['stats'][$a['market']], $la, $a['side']);
            $hitB = pp_is_hit((float) $lB['stats'][$b['market']], $lb, $b['side']);
            $ha += $hitA ? 1 : 0;
            $hb += $hitB ? 1 : 0;
            $co += ($hitA && $hitB) ? 1 : 0;
        }
    }
    $rateA = $shared ? $ha / $shared : 0;
    $rateB = $shared ? $hb / $shared : 0;
    $coRate = $shared ? $co / $shared : 0;
    return [
        'shared' => $shared,
        'coHits' => $co,
        'coHitRate' => round($coRate, 4),
        'rateA' => round($rateA, 4),
        'rateB' => round($rateB, 4),
        'lift' => ($rateA && $rateB) ? round($coRate / ($rateA * $rateB), 3) : 1.0,
    ];
}
