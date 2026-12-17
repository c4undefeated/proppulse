<?php
/**
 * P1: server-side, immutable prediction record.
 *
 * Predictions::capture() freezes PropPulse's pre-game numbers for every upcoming prop the API
 * serves, with exactly the formulas the app shows (no new model):
 *   - probability per side: legProbability() in src/lib/parlay.ts, mirrored by
 *     pp_bt_leg_probability() (L20 hit rate blended with the market anchor);
 *   - market anchor: Pinnacle no-vig at the consensus line (pp_devig), else the best price's
 *     implied probability (pp_american_to_prob);
 *   - Edge Score per side: pp_edge_score() on the L10 hit rate, the opponent's rank and the best
 *     price, as api/get-leaders.php ranks it; the Board side as the app picks it.
 *
 * Rows are insert-only (INSERT IGNORE on event × player × market × line × model version): the
 * first capture at a line is kept forever, later runs never rewrite it, and changing a formula
 * means bumping PP_MODEL_VERSION, which starts new rows instead of recalculating old ones. No code
 * path in PropPulse updates or deletes a prediction.
 */
declare(strict_types=1);

require_once __DIR__ . '/analytics.php';
require_once __DIR__ . '/backtest.php';

/**
 * Bump when any formula above changes (probability blend, anchor, Edge Score weights, Board side,
 * sample sizes). Old predictions keep the version they were made with.
 */
const PP_MODEL_VERSION = 'pp-2026.12-v1';

final class Predictions
{
    /** Only props starting within this many hours are captured (prices further out are thin). */
    public const HORIZON_HOURS = 48;

    public function __construct(private PDO $db)
    {
    }

    /**
     * The prediction for one prop, computed from the data the API serves right now. Pure, for tests.
     * @param array<string, mixed> $prop   MysqlRepository::props() row
     * @param array<string, mixed> $player MysqlRepository::players() row
     * @param array<int, array<string, mixed>> $logs newest first (repository logs)
     * @param array<string, array<string, int>> $ranks "sport:team:position" → market → rank
     * @return ?array<string, mixed> null when the prop cannot be predicted (no price)
     */
    public static function compute(array $prop, array $player, array $logs, array $ranks, int $now): ?array
    {
        $market = (string) $prop['market'];
        $line = (float) $prop['line'];
        $sport = (string) $player['sport'];
        $logs20 = array_slice($logs, 0, 20);
        $sharp = null;
        foreach ($prop['books'] as $b) {
            if ($b['book'] === 'pinnacle' && abs((float) $b['line'] - $line) < 1e-9) {
                $sharp = $b;
            }
        }
        $opponent = (string) ($player['nextGame']['opponent'] ?? '');
        $rank = $ranks[$sport . ':' . $opponent . ':' . ($player['position'] ?? '')][$market] ?? null;
        $side = [];
        foreach (['over', 'under'] as $s) {
            $best = pp_best_price($prop, $s);
            if ($best === null) {
                return null;
            }
            $l20 = pp_summarize($logs20, $market, $line, $s);
            $l10 = pp_summarize(array_slice($logs20, 0, 10), $market, $line, $s);
            $sharpFair = $sharp !== null ? pp_devig((float) $sharp['over'], (float) $sharp['under'], $s) : null;
            $anchor = $sharpFair ?? pp_american_to_prob((float) $best['odds']);
            $side[$s] = [
                'best' => $best,
                'l10' => $l10,
                'l20' => $l20,
                'anchor' => $anchor,
                'p' => pp_bt_leg_probability($l20['hits'], $l20['total'], $anchor),
                'edge' => $l10['total'] > 0 ? pp_edge_score($l10['rate'], $rank, PP_TEAM_COUNT[$sport] ?? 30, $s, (float) $best['odds']) : null,
            ];
        }
        // The side the Board shows (api/get-leaders.php, Backtest): L10 + half L20.
        $boardSide = $side['over']['l10']['rate'] + $side['over']['l20']['rate'] * 0.5 >= $side['under']['l10']['rate'] + $side['under']['l20']['rate'] * 0.5 ? 'over' : 'under';
        $edge = $side[$boardSide]['edge'];
        $inputs = [
            'modelVersion' => PP_MODEL_VERSION,
            'line' => $line,
            'books' => $prop['books'],
            'updatedAt' => $prop['updatedAt'] ?? null,
            'games' => array_map(fn ($l) => ['date' => $l['date'] ?? null, 'opponent' => $l['opponent'] ?? null, 'value' => $l['stats'][$market] ?? null], $logs20),
            'opponent' => $opponent,
            'position' => $player['position'] ?? null,
            'oppRank' => $rank,
            'teams' => PP_TEAM_COUNT[$sport] ?? 30,
            'edgeParts' => ['over' => $side['over']['edge'], 'under' => $side['under']['edge']],
            'l10' => ['over' => $side['over']['l10'], 'under' => $side['under']['l10']],
            'l20' => ['over' => $side['over']['l20'], 'under' => $side['under']['l20']],
        ];
        $json = json_encode($inputs, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
        $tiny = fn (?int $v) => $v === null ? null : max(0, min(255, $v));
        return [
            'sport' => $sport,
            'event_id' => (string) $prop['eventId'],
            'player_id' => (string) $prop['playerId'],
            'market' => $market,
            'line' => $line,
            'model_version' => PP_MODEL_VERSION,
            'commence_time' => gmdate('Y-m-d H:i:s', (int) strtotime((string) $prop['startsAt'])),
            'captured_at' => gmdate('Y-m-d H:i:s', $now),
            'prob_over' => $side['over']['p'] !== null ? round($side['over']['p'], 6) : null,
            'prob_under' => $side['under']['p'] !== null ? round($side['under']['p'], 6) : null,
            'anchor_source' => $sharp !== null ? 'pinnacle' : 'best_price',
            'anchor_over' => round($side['over']['anchor'], 6),
            'anchor_under' => round($side['under']['anchor'], 6),
            'sharp_over_odds' => $sharp !== null ? (int) $sharp['over'] : null,
            'sharp_under_odds' => $sharp !== null ? (int) $sharp['under'] : null,
            'best_over_odds' => $side['over']['best']['odds'],
            'best_over_book' => $side['over']['best']['book'],
            'best_under_odds' => $side['under']['best']['odds'],
            'best_under_book' => $side['under']['best']['book'],
            'l10_over_hits' => $tiny($side['over']['l10']['hits']),
            'l10_under_hits' => $tiny($side['under']['l10']['hits']),
            'l10_total' => $tiny($side['over']['l10']['total']),
            'l20_over_hits' => $tiny($side['over']['l20']['hits']),
            'l20_under_hits' => $tiny($side['under']['l20']['hits']),
            'l20_total' => $tiny($side['over']['l20']['total']),
            'edge_over' => $side['over']['edge']['score'] ?? null,
            'edge_under' => $side['under']['edge']['score'] ?? null,
            'edge_side' => $edge !== null ? $boardSide : null,
            'edge_label' => $edge !== null ? pp_bt_edge_label($edge['score']) : null,
            'opponent' => $opponent !== '' ? substr($opponent, 0, 8) : null,
            'opp_rank' => $rank,
            'warnings' => substr(implode(',', $prop['warnings'] ?? []), 0, 64),
            'inputs' => $json,
            'inputs_sha256' => hash('sha256', $json),
        ];
    }

    /**
     * Capture every upcoming, pre-game prop (insert-only). Returns counts.
     * @return array{props: int, inserted: int, kept: int, skipped: int}
     */
    public function capture(MysqlRepository $repo, ?int $now = null): array
    {
        $now ??= time();
        $out = ['props' => 0, 'inserted' => 0, 'kept' => 0, 'skipped' => 0];
        $players = [];
        foreach ($repo->players() as $p) {
            $players[$p['id']] = $p;
        }
        $logs = [];
        foreach ($repo->logs(null, null, 20) as $l) {
            $logs[$l['playerId']][] = $l;
        }
        $ranks = [];
        foreach ($repo->defense() as $d) {
            $ranks[$d['sport'] . ':' . $d['team'] . ':' . $d['position']] = $d['ranks'];
        }
        foreach ($repo->props() as $prop) {
            $out['props']++;
            $start = isset($prop['startsAt']) ? strtotime((string) $prop['startsAt']) : false;
            $player = $players[$prop['playerId']] ?? null;
            // Pre-game only: a started game's prices are closed and must never become a "prediction".
            if ($player === null || $start === false || $start <= $now || $start > $now + self::HORIZON_HOURS * 3600
                || in_array('started', $prop['warnings'] ?? [], true) || empty($prop['eventId'])) {
                $out['skipped']++;
                continue;
            }
            $row = self::compute($prop, $player, $logs[$prop['playerId']] ?? [], $ranks, $now);
            if ($row === null) {
                $out['skipped']++;
                continue;
            }
            self::insert($this->db, $row) ? $out['inserted']++ : $out['kept']++;
        }
        return $out;
    }

    /** INSERT IGNORE: true when a new prediction was stored, false when one already existed (kept as is). */
    public static function insert(PDO $db, array $row): bool
    {
        $cols = array_keys($row);
        $q = $db->prepare('INSERT IGNORE INTO predictions (' . implode(', ', $cols) . ') VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ')');
        $q->execute(array_values($row));
        return $q->rowCount() === 1;
    }

    /**
     * The prediction a parlay leg was made against: same game, player, market and line, current
     * model version, captured before the leg was saved (and before the game). Null when none
     * exists (an alternate line, a custom threshold, or a prop never priced at that line).
     */
    public static function forLeg(PDO $db, string $sport, string $eventId, string $playerId, string $market, float $line, int $at): ?int
    {
        $q = $db->prepare('SELECT id FROM predictions WHERE sport = ? AND event_id = ? AND player_id = ? AND market = ? AND line = ?
            AND model_version = ? AND captured_at <= ? AND captured_at < commence_time ORDER BY captured_at DESC LIMIT 1');
        $q->execute([$sport, $eventId, $playerId, $market, $line, PP_MODEL_VERSION, gmdate('Y-m-d H:i:s', $at)]);
        $id = $q->fetchColumn();
        return $id === false ? null : (int) $id;
    }
}
