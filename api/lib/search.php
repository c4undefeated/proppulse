<?php
/**
 * Global cross-league player search: scoring shared by the mock repository and the
 * MySQL post-ranking. Mirrors src/lib/search.ts so both modes rank results the same way.
 */
declare(strict_types=1);

/** League words people type instead of the code. Mirrors LEAGUE_WORDS in src/lib/search.ts. */
const PP_LEAGUE_WORDS = [
    'NFL' => 'football', 'NBA' => 'basketball', 'MLB' => 'baseball', 'NHL' => 'hockey',
    'EPL' => 'soccer football premier league', 'UFC' => 'mma fighter',
];
/** Single-word aliases for the SQL prefilter ("soccer" → sport = 'EPL'). */
const PP_SPORT_ALIASES = [
    'football' => 'NFL', 'basketball' => 'NBA', 'baseball' => 'MLB', 'hockey' => 'NHL',
    'soccer' => 'EPL', 'premier' => 'EPL', 'epl' => 'EPL', 'mma' => 'UFC', 'ufc' => 'UFC',
];

/** Lower-case, accent-free, punctuation-free ("Ødegaard" → "odegaard", "Dončić" → "doncic"). */
function pp_fold(string $s): string
{
    $s = mb_strtolower($s, 'UTF-8');
    $s = strtr($s, ['ø' => 'o', 'æ' => 'ae', 'ß' => 'ss', 'đ' => 'd', 'ł' => 'l']);
    if (class_exists('Normalizer')) {
        $s = (string) Normalizer::normalize($s, Normalizer::FORM_D);
        $s = (string) preg_replace('/\p{Mn}+/u', '', $s);
    } else {
        $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $s);
        $s = $t === false ? $s : strtolower($t);
    }
    $s = (string) preg_replace('/[^a-z0-9 ]+/', ' ', $s);
    return trim((string) preg_replace('/\s+/', ' ', $s));
}

/** @return string[] folded query tokens (max 6, each max 32 chars) */
function pp_search_tokens(string $q): array
{
    $tokens = array_values(array_filter(explode(' ', pp_fold($q)), fn ($t) => $t !== ''));
    return array_map(fn ($t) => substr($t, 0, 32), array_slice($tokens, 0, 6));
}

/** Subsequence score in (0, 1] ("jjef" → "justin jefferson"), 0 when not a subsequence. */
function pp_subsequence(string $needle, string $hay): float
{
    $hi = 0;
    $first = -1;
    $last = -1;
    $gaps = 0;
    $len = strlen($needle);
    for ($i = 0; $i < $len; $i++) {
        $at = strpos($hay, $needle[$i], $hi);
        if ($at === false) {
            return 0.0;
        }
        if ($first < 0) {
            $first = $at;
        }
        if ($last >= 0) {
            $gaps += $at - $last - 1;
        }
        $last = $at;
        $hi = $at + 1;
    }
    return 1 / (1 + $gaps * 0.35 + $first * 0.05);
}

/** Weighted searchable fields of an API-shaped player. */
function pp_search_fields(array $p): array
{
    $f = [
        ['v' => $p['name'], 'w' => 1.0, 'code' => false],
        ['v' => $p['lastName'], 'w' => 1.0, 'code' => false],
        ['v' => $p['teamName'], 'w' => 0.7, 'code' => false],
        ['v' => $p['team'], 'w' => 0.9, 'code' => true],
        ['v' => $p['position'], 'w' => 0.6, 'code' => true],
        ['v' => $p['sport'], 'w' => 0.55, 'code' => true],
    ];
    $f[] = ['v' => PP_LEAGUE_WORDS[$p['sport']] ?? '', 'w' => 0.4, 'code' => false];
    if (!empty($p['nextGame']['opponentName'])) {
        $f[] = ['v' => 'vs ' . $p['nextGame']['opponentName'], 'w' => 0.35, 'code' => false];
    }
    foreach ($f as &$x) {
        $x['v'] = pp_fold((string) $x['v']);
    }
    return $f;
}

/** 0 = no match; otherwise the mean per-token score (every token must match some field). */
function pp_search_score(array $tokens, array $player): float
{
    if (!$tokens) {
        return 0.0;
    }
    $fields = pp_search_fields($player);
    $total = 0.0;
    foreach ($tokens as $t) {
        $best = 0.0;
        foreach ($fields as $f) {
            $v = $f['v'];
            $s = 0.0;
            if ($v === $t) {
                $s = 1.0;
            } elseif ($f['code']) {
                $s = str_starts_with($v, $t) ? 0.8 : 0.0;
            } elseif (str_starts_with($v, $t)) {
                $s = 0.92;
            } elseif (preg_match('/(^| )' . preg_quote($t, '/') . '/', $v)) {
                $s = 0.85;
            } elseif (str_contains($v, $t)) {
                $s = 0.6;
            } elseif (strlen($t) >= 4) {
                // Typo-tolerant fallback, but only for reasonably tight subsequences.
                $sub = pp_subsequence($t, $v);
                $s = $sub >= 0.35 ? 0.45 * $sub : 0.0;
            }
            $best = max($best, $s * $f['w']);
        }
        if ($best <= 0) {
            return 0.0;
        }
        $total += $best;
    }
    return $total / count($tokens);
}

/**
 * Rank API-shaped players by query. Empty query → [] (callers decide the default list).
 * @return array<int, array{player: array, score: float}>
 */
function pp_rank_players(array $players, string $q): array
{
    $tokens = pp_search_tokens($q);
    $out = [];
    foreach ($players as $p) {
        $score = pp_search_score($tokens, $p);
        if ($score > 0) {
            $out[] = ['player' => $p, 'score' => $score];
        }
    }
    usort($out, fn ($a, $b) => [$b['score'], $a['player']['name']] <=> [$a['score'], $b['player']['name']]);
    return $out;
}

/**
 * Escape LIKE wildcards for a pattern used with ESCAPE '!' ('!' avoids backslash handling
 * differences under NO_BACKSLASH_ESCAPES). Tokens are already folded to [a-z0-9 ], so this
 * is defence in depth.
 */
function pp_like_escape(string $s): string
{
    return strtr($s, ['!' => '!!', '%' => '!%', '_' => '!_']);
}
