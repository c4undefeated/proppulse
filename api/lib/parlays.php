<?php
/**
 * Named parlays: storage, ownership and parlay-level settlement.
 *
 * Every read and write is scoped to one owner key (see Parlays::ownerKey): a parlay or leg id that
 * belongs to someone else behaves exactly like one that does not exist.
 *
 * Settlement
 *   Leg: from the cached box score (live_event_stats, the same cache as live leg tracking), or set
 *   by hand. A hand-set result is never overwritten by the box score. Demo legs never auto-settle.
 *     over   wins once the stat passes the line (custom "≥" legs: reaches it), loses at the final
 *     under  loses once the stat passes the line (custom: reaches it), wins at the final
 *     a whole-number sportsbook line that the stat lands on exactly at the final is a push
 *     no box score at the final (did not play) or a called-off game is void
 *   Parlay (recomputed from its legs inside the same transaction, see parlayStatus):
 *     any leg lost → lost; else any leg unresolved → pending (open before any game starts);
 *     else at least one leg won → won (pushes / voids drop out, as books settle them);
 *     else every leg void → void; else → push. A parlay of only voids / pushes is never a win.
 *   settled_at is set once, the first time a parlay settles. The parlay row is the record: the
 *   stats count each parlay once, however many legs it has.
 */
declare(strict_types=1);

require_once __DIR__ . '/live.php';

final class Parlays
{
    public const MAX_LEGS = 15;
    public const MAX_UNSETTLED = 100;
    public const MAX_NAME = 40;
    public const RESULTS = ['pending', 'won', 'lost', 'push', 'void'];
    private const SETTLED = ['won', 'lost', 'push', 'void'];
    private const DONE = ['final', 'cancelled', 'postponed', 'retired', 'walkover', 'expired'];

    /**
     * @param ?Closure(string $playerId, string $sport): ?array{name: string, team: string} $directory
     *        Where submitted players are verified. Null (live data): the canonical `players` table.
     *        Demo mode passes the mock dataset's players, the only ones its pages can show.
     * @param bool $demoData True when the server serves demo (mock) data: every leg saved is then a
     *        demo leg, whatever the client says, and is never settled or counted in the record.
     * @param ?Closure(): int $clock The time new legs are checked against their game's start (tests).
     */
    public function __construct(private PDO $db, private string $owner, private ?Closure $directory = null, private bool $demoData = false, private ?Closure $clock = null)
    {
    }

    /** @var array<int, array<string, mixed>> predictions.id → row, for present() */
    private array $predictions = [];

    /**
     * The frozen predictions linked from these legs, by id (as captured: never recomputed).
     * @param array<int, array<string, mixed>> $legs
     */
    private function predictionsFor(array $legs): array
    {
        $ids = array_values(array_unique(array_filter(array_map(fn ($l) => isset($l['prediction_id']) ? (int) $l['prediction_id'] : 0, $legs))));
        if (!$ids) {
            return [];
        }
        $q = $this->db->prepare('SELECT id, model_version, captured_at, line, prob_over, prob_under, anchor_source, edge_over, edge_under, edge_side, edge_label
            FROM predictions WHERE id IN (' . implode(',', array_fill(0, count($ids), '?')) . ')');
        $q->execute($ids);
        $out = [];
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $out[(int) $r['id']] = $r;
        }
        return $out;
    }

    private function now(): int
    {
        return $this->clock ? ($this->clock)() : time();
    }

    /** The owner key of the signed-in person, or null (operator token / nobody). */
    public static function ownerKey(?array $member): ?string
    {
        if ($member === null) {
            return null;
        }
        if ($member['isAdmin'] ?? false) {
            return 'owner';
        }
        $uid = (string) ($member['uid'] ?? '');
        return $uid !== '' ? 'whop:' . substr($uid, 0, 74) : null;
    }

    // ------------------------------------------------------------------------- settlement rules

    /**
     * Where one leg stands against a box score.
     * @param array{player_id:string, market:string, side:string, line:float|string, custom:int|bool|string} $leg
     * @param array{status:string, players:array<string, array<string, float|int>>} $ev
     * @return array{result: ?string, value: ?float} result null = not decided yet
     */
    public static function legVerdict(array $leg, array $ev): array
    {
        $status = strtolower((string) $ev['status']);
        $stats = $ev['players'][$leg['player_id']] ?? null;
        $value = is_array($stats) ? (float) ($stats[$leg['market']] ?? 0) : null;
        $line = (float) $leg['line'];
        $custom = (bool) (int) $leg['custom'];
        $over = $leg['side'] === 'over';
        if ($status === 'cancelled' || $status === 'postponed') {
            return ['result' => 'void', 'value' => $value];
        }
        // Past the line (custom "≥" legs: at it) decides an over win / an under loss at any time.
        $past = fn (float $v) => $custom ? $v >= $line : $v > $line;
        if (in_array($status, self::DONE, true)) {
            if ($value === null) {
                return ['result' => 'void', 'value' => null];
            }
            if ($past($value)) {
                return ['result' => $over ? 'won' : 'lost', 'value' => $value];
            }
            if (!$custom && abs($value - $line) < 1e-9) {
                return ['result' => 'push', 'value' => $value];
            }
            return ['result' => $over ? 'lost' : 'won', 'value' => $value];
        }
        if ($status === 'in_progress') {
            $v = $value ?? 0.0;
            if ($past($v)) {
                return ['result' => $over ? 'won' : 'lost', 'value' => $v];
            }
            return ['result' => null, 'value' => $value];
        }
        return ['result' => null, 'value' => null];
    }

    /**
     * A parlay's status from its legs' results.
     * @param string[] $results
     */
    public static function parlayStatus(array $results, bool $started): string
    {
        if (!$results) {
            return 'open';
        }
        if (in_array('lost', $results, true)) {
            return 'lost';
        }
        if (in_array('pending', $results, true)) {
            return $started || count(array_diff($results, ['pending'])) > 0 ? 'pending' : 'open';
        }
        if (in_array('won', $results, true)) {
            return 'won';
        }
        return count(array_diff($results, ['void'])) === 0 ? 'void' : 'push';
    }

    // ------------------------------------------------------------------------- reads

    /**
     * Every parlay of the owner, newest first, after settling what the box scores decide.
     * @return array{parlays: array<int, array<string, mixed>>, stats: array<string, mixed>}
     */
    public function list(bool $settle, ?LiveStats $live = null): array
    {
        if ($settle) {
            $this->settleFromBoxScores($live);
        }
        $q = $this->db->prepare('SELECT * FROM parlays WHERE owner = ? ORDER BY created_at DESC, id DESC LIMIT 500');
        $q->execute([$this->owner]);
        $parlays = $q->fetchAll(PDO::FETCH_ASSOC);
        $legs = [];
        if ($parlays) {
            $ids = array_map(fn ($p) => (int) $p['id'], $parlays);
            $l = $this->db->prepare('SELECT * FROM parlay_legs WHERE parlay_id IN (' . implode(',', array_fill(0, count($ids), '?')) . ') ORDER BY id');
            $l->execute($ids);
            foreach ($l->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $legs[(int) $row['parlay_id']][] = $row;
            }
        }
        $all = array_merge([], ...array_values($legs));
        $events = $this->cachedEvents($all);
        $this->predictions = $this->predictionsFor($all);
        $out = [];
        foreach ($parlays as $p) {
            $out[] = $this->present($p, $legs[(int) $p['id']] ?? [], $events);
        }
        return ['parlays' => $out, 'stats' => $this->stats()];
    }

    /** Parlay record and leg hit rate. Demo parlays are left out; each parlay counts once. */
    public function stats(): array
    {
        // Demo parlays and parlays with a late (logged after the start) leg are never in the record.
        $q = $this->db->prepare("SELECT status, COUNT(*) n FROM parlays WHERE owner = ? AND demo = 0 AND late = 0 AND legs_total > 0 GROUP BY status");
        $q->execute([$this->owner]);
        $by = array_fill_keys(['open', 'pending', 'won', 'lost', 'push', 'void'], 0);
        foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $by[$r['status']] = (int) $r['n'];
        }
        $l = $this->db->prepare(
            "SELECT l.result, COUNT(*) n FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id
              WHERE p.owner = ? AND p.demo = 0 AND p.late = 0 AND l.late = 0 GROUP BY l.result"
        );
        $l->execute([$this->owner]);
        $legs = array_fill_keys(self::RESULTS, 0);
        foreach ($l->fetchAll(PDO::FETCH_ASSOC) as $r) {
            $legs[$r['result']] = (int) $r['n'];
        }
        $d = $this->db->prepare('SELECT COUNT(*) FROM parlays WHERE owner = ? AND demo = 1');
        $d->execute([$this->owner]);
        $lt = $this->db->prepare('SELECT COUNT(*) FROM parlays WHERE owner = ? AND demo = 0 AND late = 1');
        $lt->execute([$this->owner]);
        $decided = $by['won'] + $by['lost'];
        $legDecided = $legs['won'] + $legs['lost'];
        return [
            'total' => array_sum($by),
            'open' => $by['open'],
            'pending' => $by['pending'],
            'won' => $by['won'],
            'lost' => $by['lost'],
            'push' => $by['push'],
            'void' => $by['void'],
            'winRate' => $decided ? round($by['won'] / $decided, 4) : null,
            'legs' => [
                'total' => array_sum($legs),
                'won' => $legs['won'],
                'lost' => $legs['lost'],
                'push' => $legs['push'],
                'void' => $legs['void'],
                'pending' => $legs['pending'],
                'hitRate' => $legDecided ? round($legs['won'] / $legDecided, 4) : null,
            ],
            'demoExcluded' => (int) $d->fetchColumn(),
            'lateExcluded' => (int) $lt->fetchColumn(),
        ];
    }

    // ------------------------------------------------------------------------- writes

    /** One change from the app. Returns the id it touched (for "created"). */
    public function apply(array $in): array
    {
        $action = (string) ($in['action'] ?? '');
        return match ($action) {
            'create' => $this->create($in),
            'rename' => $this->rename($in),
            'delete' => $this->delete($in),
            'addLeg' => $this->addLeg($in),
            'removeLeg' => $this->removeLeg($in),
            'moveLeg' => $this->moveLeg($in),
            'setLegResult' => $this->setLegResult($in),
            default => throw new ApiError('Unknown action'),
        };
    }

    private function create(array $in): array
    {
        $name = self::name($in['name'] ?? '');
        $raw = $in['legs'] ?? [];
        if (!is_array($raw) || count($raw) > self::MAX_LEGS) {
            throw new ApiError('A parlay holds at most ' . self::MAX_LEGS . ' legs');
        }
        $legs = array_map([self::class, 'leg'], array_values($raw));
        foreach ($legs as &$leg) {
            $leg = $this->verifiedPlayer($leg, !empty($in['historical']));
        }
        unset($leg);
        $seen = [];
        foreach ($legs as $l) {
            $k = $l['player_id'] . ':' . $l['market'];
            if (isset($seen[$k])) {
                throw new ApiError("{$l['player_name']} is in this parlay twice for the same market");
            }
            $seen[$k] = true;
        }
        return $this->tx(function () use ($name, $legs, $in): array {
            $n = $this->db->prepare("SELECT COUNT(*) FROM parlays WHERE owner = ? AND status IN ('open','pending')");
            $n->execute([$this->owner]);
            if ((int) $n->fetchColumn() >= self::MAX_UNSETTLED) {
                throw new ApiError('You have ' . self::MAX_UNSETTLED . ' unsettled parlays: delete or settle some first', 409);
            }
            if (empty($in['allowDuplicate'])) {
                foreach ($legs as $l) {
                    $this->refuseDuplicate($l, null);
                }
            }
            $now = gmdate('Y-m-d H:i:s');
            $this->db->prepare('INSERT INTO parlays (owner, name, created_at, updated_at) VALUES (?, ?, ?, ?)')->execute([$this->owner, $name, $now, $now]);
            $id = (int) $this->db->lastInsertId();
            foreach ($legs as $l) {
                $this->insertLeg($id, $l);
            }
            $this->recompute($id);
            return ['id' => $id];
        });
    }

    private function rename(array $in): array
    {
        $name = self::name($in['name'] ?? '');
        return $this->tx(function () use ($in, $name): array {
            $id = $this->lockParlay($in['id'] ?? null)['id'];
            $this->db->prepare('UPDATE parlays SET name = ?, updated_at = ? WHERE id = ? AND owner = ?')->execute([$name, gmdate('Y-m-d H:i:s'), $id, $this->owner]);
            return ['id' => (int) $id];
        });
    }

    private function delete(array $in): array
    {
        return $this->tx(function () use ($in): array {
            $id = $this->lockParlay($in['id'] ?? null)['id'];
            $this->db->prepare('DELETE FROM parlay_legs WHERE parlay_id = ?')->execute([$id]);
            $this->db->prepare('DELETE FROM parlays WHERE id = ? AND owner = ?')->execute([$id, $this->owner]);
            return ['id' => (int) $id];
        });
    }

    private function addLeg(array $in): array
    {
        $leg = $this->verifiedPlayer(self::leg($in['leg'] ?? null), !empty($in['historical']));
        return $this->tx(function () use ($in, $leg): array {
            $p = $this->lockParlay($in['parlayId'] ?? null);
            $this->refuseSettled($p);
            if ((int) $p['legs_total'] >= self::MAX_LEGS) {
                throw new ApiError('A parlay holds at most ' . self::MAX_LEGS . ' legs', 409);
            }
            $this->refuseSameMarket((int) $p['id'], $leg);
            if (empty($in['allowDuplicate'])) {
                $this->refuseDuplicate($leg, (int) $p['id']);
            }
            $legId = $this->insertLeg((int) $p['id'], $leg);
            $this->recompute((int) $p['id']);
            return ['id' => (int) $p['id'], 'legId' => $legId];
        });
    }

    private function removeLeg(array $in): array
    {
        return $this->tx(function () use ($in): array {
            $leg = $this->ownedLeg($in['legId'] ?? null);
            $p = $this->lockParlay($leg['parlay_id']);
            $this->refuseSettled($p);
            $this->db->prepare('DELETE FROM parlay_legs WHERE id = ? AND parlay_id = ?')->execute([$leg['id'], $p['id']]);
            $this->recompute((int) $p['id']);
            return ['id' => (int) $p['id']];
        });
    }

    private function moveLeg(array $in): array
    {
        return $this->tx(function () use ($in): array {
            $leg = $this->ownedLeg($in['legId'] ?? null);
            $from = (int) $leg['parlay_id'];
            $to = self::intId($in['toParlayId'] ?? null);
            if ($to === $from) {
                return ['id' => $from];
            }
            // Lock both parents in id order (no deadlock with a move the other way).
            $locked = [];
            foreach ([min($from, $to), max($from, $to)] as $id) {
                $locked[$id] = $this->lockParlay($id);
            }
            $this->refuseSettled($locked[$from]);
            $this->refuseSettled($locked[$to]);
            if ((int) $locked[$to]['legs_total'] >= self::MAX_LEGS) {
                throw new ApiError('"' . $locked[$to]['name'] . '" already has ' . self::MAX_LEGS . ' legs', 409);
            }
            $this->refuseSameMarket($to, $leg);
            $this->db->prepare('UPDATE parlay_legs SET parlay_id = ? WHERE id = ? AND parlay_id = ?')->execute([$to, $leg['id'], $from]);
            $this->recompute($from);
            $this->recompute($to);
            return ['id' => $to];
        });
    }

    private function setLegResult(array $in): array
    {
        $result = (string) ($in['result'] ?? '');
        if (!in_array($result, self::RESULTS, true)) {
            throw new ApiError('result must be one of: ' . implode(', ', self::RESULTS));
        }
        return $this->tx(function () use ($in, $result): array {
            $leg = $this->ownedLeg($in['legId'] ?? null);
            $p = $this->lockParlay($leg['parlay_id']);
            // Back to pending hands the leg to the box score again.
            $pending = $result === 'pending';
            $this->db->prepare('UPDATE parlay_legs SET result = ?, result_source = ?, result_value = ?, settled_at = ? WHERE id = ? AND parlay_id = ?')
                ->execute([$result, $pending ? null : 'manual', $pending ? null : $leg['result_value'], $pending ? null : gmdate('Y-m-d H:i:s'), $leg['id'], $p['id']]);
            $this->recompute((int) $p['id']);
            return ['id' => (int) $p['id']];
        });
    }

    // ------------------------------------------------------------------------- settlement

    /**
     * Settle pending legs whose box score decides them, one transaction per parlay.
     */
    private function settleFromBoxScores(?LiveStats $live): void
    {
        $this->settlePending($live);
    }

    /** Hours after the start before a verified game log may settle a leg the box score did not. */
    public const LOG_FALLBACK_HOURS = 6;
    /** Hours after the start before a still-pending leg is flagged "awaiting box score". */
    public const MISSING_AFTER_HOURS = 24;
    /** Live box-score reads per settlement pass (the quota guard in LiveStats applies as well). */
    public const MAX_LIVE_READS = 24;

    /**
     * Settle this owner's pending legs whose game has started. Order of evidence:
     *  1. PropLine's box score (live_event_stats; LiveStats reads it inside the game window, within
     *     its quota reserve). A final box score decides every leg; in progress decides only legs
     *     already past their line.
     *  2. After LOG_FALLBACK_HOURS, a game log matched with the backtest's rules (date in the league's
     *     time zone + both teams, no doubleheader): only a *verified* match settles, never an
     *     adjacent-date / ambiguous one. No log is never read as "did not play": the leg waits.
     *  3. Otherwise the leg stays pending; after MISSING_AFTER_HOURS it is flagged awaiting_box_score
     *     (shown in the app, counted by the alerts). Nothing is ever voided for lack of data.
     * Manual results are never overwritten. Demo legs are never settled.
     * @return array{legs: int, settled: int, fromLogs: int, waiting: int, missing: int, liveReads: int, quotaBlocked: bool}
     */
    public function settlePending(?LiveStats $live, ?int $now = null): array
    {
        $now ??= time();
        $out = ['legs' => 0, 'settled' => 0, 'fromLogs' => 0, 'waiting' => 0, 'missing' => 0, 'liveReads' => 0, 'quotaBlocked' => false];
        $q = $this->db->prepare(
            "SELECT l.* FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id
              WHERE p.owner = ? AND p.status IN ('open','pending') AND l.result = 'pending' AND l.result_source IS NULL
                AND l.demo = 0 AND l.event_id IS NOT NULL"
        );
        $q->execute([$this->owner]);
        $pending = array_values(array_filter($q->fetchAll(PDO::FETCH_ASSOC),
            fn ($l) => $l['starts_at'] === null || strtotime($l['starts_at'] . ' UTC') <= $now + 600));
        $out['legs'] = count($pending);
        if (!$pending) {
            return $out;
        }
        if ($live !== null) {
            // Ask the shared cache (it reads PropLine only inside the game window, within its quota reserve).
            $wanted = [];
            foreach ($pending as $l) {
                $wanted[$l['sport'] . ':' . $l['event_id']] = ['sport' => $l['sport'], 'eventId' => $l['event_id']];
            }
            $out['quotaBlocked'] = !$live->quotaOk();
            try {
                $wanted = array_slice(array_values($wanted), 0, self::MAX_LIVE_READS);
                $live->get($wanted);
                $out['liveReads'] = count($wanted);
            } catch (Throwable $e) {
                error_log('[PropPulse] parlays live: ' . HttpClient::redact($e->getMessage()));
            }
        }
        $events = $this->cachedEvents($pending);
        $logEvents = $this->gameLogEvents(array_filter($pending, function ($l) use ($events, $now) {
            $ev = $events[$l['sport'] . ':' . $l['event_id']] ?? null;
            $old = $l['starts_at'] !== null && strtotime($l['starts_at'] . ' UTC') <= $now - self::LOG_FALLBACK_HOURS * 3600;
            return $old && ($ev === null || !in_array(strtolower((string) $ev['status']), self::DONE, true));
        }));
        $byParlay = [];
        $flag = [];
        foreach ($pending as $l) {
            $key = $l['sport'] . ':' . $l['event_id'];
            $v = isset($events[$key]) ? self::legVerdict($l, $events[$key]) : ['result' => null, 'value' => null];
            $basis = 'box_score';
            if ($v['result'] === null && isset($logEvents[(int) $l['id']])) {
                $v = self::legVerdict($l, $logEvents[(int) $l['id']]);
                $basis = 'game_log';
            }
            if ($v['result'] !== null) {
                $byParlay[(int) $l['parlay_id']][] = [$l['id'], $v, $basis];
                continue;
            }
            $out['waiting']++;
            if ($l['starts_at'] !== null && strtotime($l['starts_at'] . ' UTC') <= $now - self::MISSING_AFTER_HOURS * 3600) {
                $flag[] = (int) $l['id'];
                $out['missing']++;
            }
        }
        foreach ($byParlay as $parlayId => $decided) {
            $this->tx(function () use ($parlayId, $decided, $now, &$out): array {
                $p = $this->lockParlay($parlayId);
                if (in_array($p['status'], self::SETTLED, true)) {
                    return [];
                }
                $u = $this->db->prepare(
                    "UPDATE parlay_legs SET result = ?, result_source = 'auto', result_value = ?, settled_at = ?, settle_basis = ?, settle_note = NULL
                      WHERE id = ? AND parlay_id = ? AND result = 'pending' AND result_source IS NULL"
                );
                foreach ($decided as [$legId, $v, $basis]) {
                    $u->execute([$v['result'], $v['value'], gmdate('Y-m-d H:i:s', $now), $basis, $legId, $parlayId]);
                    if ($u->rowCount() === 1) {
                        $out['settled']++;
                        $out['fromLogs'] += $basis === 'game_log' ? 1 : 0;
                    }
                }
                $this->recompute($parlayId);
                return [];
            });
        }
        if ($flag) {
            $this->db->prepare("UPDATE parlay_legs SET settle_note = 'awaiting_box_score' WHERE result = 'pending' AND id IN ("
                . implode(',', array_fill(0, count($flag), '?')) . ')')->execute($flag);
        }
        return $out;
    }

    /**
     * Scheduled settlement for every owner with a started, pending leg (the cron job: settlement
     * no longer waits for the customer to open the app).
     * @return array{owners: int, legs: int, settled: int, fromLogs: int, waiting: int, missing: int, liveReads: int, quotaBlocked: bool}
     */
    public static function settleAll(PDO $db, ?LiveStats $live, ?int $now = null): array
    {
        $now ??= time();
        $q = $db->prepare(
            "SELECT DISTINCT p.owner FROM parlays p JOIN parlay_legs l ON l.parlay_id = p.id
              WHERE p.status IN ('open','pending') AND l.result = 'pending' AND l.result_source IS NULL AND l.demo = 0
                AND l.event_id IS NOT NULL AND l.starts_at <= ? LIMIT 2000"
        );
        $q->execute([gmdate('Y-m-d H:i:s', $now + 600)]);
        $total = ['owners' => 0, 'legs' => 0, 'settled' => 0, 'fromLogs' => 0, 'waiting' => 0, 'missing' => 0, 'liveReads' => 0, 'quotaBlocked' => false];
        foreach ($q->fetchAll(PDO::FETCH_COLUMN) as $owner) {
            $r = (new self($db, (string) $owner))->settlePending($total['liveReads'] < 4 * self::MAX_LIVE_READS ? $live : null, $now);
            $total['owners']++;
            foreach (['legs', 'settled', 'fromLogs', 'waiting', 'missing', 'liveReads'] as $k) {
                $total[$k] += $r[$k];
            }
            $total['quotaBlocked'] = $total['quotaBlocked'] || $r['quotaBlocked'];
        }
        return $total;
    }

    /**
     * A final "box score" built from a verified game log, per leg id, for legs whose PropLine box
     * score never arrived. Uses the backtest's matching rules; anything short of verified is skipped.
     * @param array<int, array<string, mixed>> $legs
     * @return array<int, array{status: string, players: array<string, array<string, float>>}>
     */
    private function gameLogEvents(array $legs): array
    {
        if (!$legs) {
            return [];
        }
        require_once __DIR__ . '/backtest.php';
        $bt = new Backtest();
        $out = [];
        $g = $this->db->prepare('SELECT sport, event_id, home_abbr, away_abbr, commence_time, status FROM games WHERE sport = ? AND event_id = ?');
        $cols = implode(', ', PP_STAT_COLUMNS);
        $logsQ = $this->db->prepare("SELECT game_date, team, opponent, $cols FROM player_game_logs WHERE player_id = ? AND game_date BETWEEN ? AND ? ORDER BY game_date");
        $dayQ = $this->db->prepare('SELECT sport, event_id, home_abbr, away_abbr, commence_time FROM games
            WHERE sport = ? AND commence_time BETWEEN ? AND ? AND (home_abbr IN (?, ?) OR away_abbr IN (?, ?))');
        foreach ($legs as $l) {
            $g->execute([$l['sport'], $l['event_id']]);
            $game = $g->fetch(PDO::FETCH_ASSOC);
            if (!$game || in_array(strtolower((string) $game['status']), ['postponed', 'cancelled'], true)) {
                continue;
            }
            $day = Backtest::localDate((string) $l['sport'], (string) $game['commence_time']);
            $t = strtotime($day . ' 12:00:00 UTC');
            $logsQ->execute([$l['player_id'], gmdate('Y-m-d', $t - 86400), gmdate('Y-m-d', $t + 86400)]);
            $logs = [];
            foreach ($logsQ->fetchAll(PDO::FETCH_ASSOC) as $r) {
                $stats = [];
                foreach (PP_STAT_COLUMNS as $c) {
                    if ($r[$c] !== null) {
                        $stats[$c] = (float) $r[$c];
                    }
                }
                $logs[] = ['date' => (string) $r['game_date'], 'team' => (string) $r['team'], 'opponent' => (string) $r['opponent'],
                    'stats' => pp_add_combo_stats((string) $l['sport'], $stats)];
            }
            if (!$logs) {
                continue;
            }
            // Same-day games of either team (doubleheaders), keyed as the backtest expects.
            $h = (string) $game['home_abbr'];
            $a = (string) $game['away_abbr'];
            $dayQ->execute([$l['sport'], gmdate('Y-m-d H:i:s', $t - 36 * 3600), gmdate('Y-m-d H:i:s', $t + 36 * 3600), $h, $a, $h, $a]);
            $teamDay = [];
            foreach ($dayQ->fetchAll(PDO::FETCH_ASSOC) as $other) {
                $d = Backtest::localDate((string) $other['sport'], (string) $other['commence_time']);
                foreach ([(string) $other['home_abbr'], (string) $other['away_abbr']] as $team) {
                    $team !== '' && $teamDay[$other['sport'] . '|' . strtoupper($team) . '|' . $d][(string) $other['event_id']] = true;
                }
            }
            $m = $bt->matchOutcome(['sport' => $l['sport'], 'commence_time' => $game['commence_time'], 'home_abbr' => $h, 'away_abbr' => $a], $logs, $teamDay);
            if ($m['status'] !== 'verified' || $m['index'] === null) {
                continue;
            }
            // A log without this stat (column not recorded) is not evidence of 0: leave the leg.
            if (!array_key_exists((string) $l['market'], $logs[$m['index']]['stats'])) {
                continue;
            }
            $out[(int) $l['id']] = ['status' => 'final', 'players' => [$l['player_id'] => $logs[$m['index']]['stats']]];
        }
        return $out;
    }

    /**
     * Box scores of the legs' games from the cache, by "SPORT:eventId".
     * @param array<int, array<string, mixed>> $legs
     */
    private function cachedEvents(array $legs): array
    {
        $keys = [];
        foreach ($legs as $l) {
            if (!empty($l['event_id'])) {
                $keys[$l['sport'] . ':' . $l['event_id']] = [$l['sport'], $l['event_id']];
            }
        }
        if (!$keys) {
            return [];
        }
        $out = [];
        foreach (array_chunk(array_values($keys), 200) as $chunk) {
            $q = $this->db->prepare('SELECT * FROM live_event_stats WHERE (sport, event_id) IN (' . implode(',', array_fill(0, count($chunk), '(?, ?)')) . ')');
            $q->execute(array_merge(...$chunk));
            foreach ($q->fetchAll(PDO::FETCH_ASSOC) as $row) {
                if ($row['status'] === '') {
                    continue;
                }
                $out[$row['sport'] . ':' . $row['event_id']] = [
                    'status' => $row['status'],
                    'homeTeam' => $row['home_team'],
                    'awayTeam' => $row['away_team'],
                    'homeScore' => $row['home_score'] !== null ? (int) $row['home_score'] : null,
                    'awayScore' => $row['away_score'] !== null ? (int) $row['away_score'] : null,
                    'players' => json_decode((string) $row['players'], true) ?: [],
                ];
            }
        }
        return $out;
    }

    /** Recompute a parlay's status and counters from its legs (inside the caller's transaction). */
    private function recompute(int $id): void
    {
        $q = $this->db->prepare('SELECT result, starts_at, demo, late FROM parlay_legs WHERE parlay_id = ?');
        $q->execute([$id]);
        $rows = $q->fetchAll(PDO::FETCH_ASSOC);
        $results = array_column($rows, 'result');
        $now = time();
        $started = (bool) array_filter($rows, fn ($r) => $r['starts_at'] !== null && strtotime($r['starts_at'] . ' UTC') <= $now);
        $status = self::parlayStatus($results, $started);
        $settled = in_array($status, self::SETTLED, true);
        $now = gmdate('Y-m-d H:i:s');
        $demo = (int) (bool) array_filter($rows, fn ($r) => (int) $r['demo'] === 1);
        $late = (int) (bool) array_filter($rows, fn ($r) => (int) $r['late'] === 1);
        $common = [$status, count($rows), count(array_diff($results, ['pending'])), $demo, $late, $now];
        if ($settled) {
            // settled_at is written once: a later correction keeps the first settlement time.
            $this->db->prepare('UPDATE parlays SET status = ?, legs_total = ?, legs_resolved = ?, demo = ?, late = ?, updated_at = ?, settled_at = COALESCE(settled_at, ?) WHERE id = ? AND owner = ?')
                ->execute([...$common, $now, $id, $this->owner]);
        } else {
            $this->db->prepare('UPDATE parlays SET status = ?, legs_total = ?, legs_resolved = ?, demo = ?, late = ?, updated_at = ?, settled_at = NULL WHERE id = ? AND owner = ?')
                ->execute([...$common, $id, $this->owner]);
        }
    }

    // ------------------------------------------------------------------------- helpers

    private function tx(callable $fn): array
    {
        $this->db->beginTransaction();
        try {
            $r = $fn();
            $this->db->commit();
            return $r;
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
    }

    /** The owner's parlay, row-locked for this transaction. Someone else's id is "not found". */
    private function lockParlay(mixed $id): array
    {
        $q = $this->db->prepare('SELECT * FROM parlays WHERE id = ? AND owner = ? FOR UPDATE');
        $q->execute([self::intId($id), $this->owner]);
        $p = $q->fetch(PDO::FETCH_ASSOC);
        if (!$p) {
            throw new ApiError('Parlay not found', 404);
        }
        return $p;
    }

    private function ownedLeg(mixed $id): array
    {
        $q = $this->db->prepare('SELECT l.* FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id WHERE l.id = ? AND p.owner = ?');
        $q->execute([self::intId($id), $this->owner]);
        $l = $q->fetch(PDO::FETCH_ASSOC);
        if (!$l) {
            throw new ApiError('Leg not found', 404);
        }
        return $l;
    }

    private function refuseSettled(array $p): void
    {
        if (in_array($p['status'], self::SETTLED, true)) {
            throw new ApiError('"' . $p['name'] . '" is settled: its legs can no longer change', 409);
        }
    }

    private function refuseSameMarket(int $parlayId, array $leg): void
    {
        $q = $this->db->prepare('SELECT 1 FROM parlay_legs WHERE parlay_id = ? AND player_id = ? AND market = ?');
        $q->execute([$parlayId, $leg['player_id'], $leg['market']]);
        if ($q->fetchColumn()) {
            throw new ApiError("This parlay already has a {$leg['player_name']} leg for that market", 409);
        }
    }

    /** The same open prop in another unsettled parlay needs an explicit "add anyway". */
    private function refuseDuplicate(array $leg, ?int $exceptParlay): void
    {
        $q = $this->db->prepare(
            "SELECT p.name FROM parlay_legs l JOIN parlays p ON p.id = l.parlay_id
              WHERE p.owner = ? AND p.status IN ('open','pending') AND l.player_id = ? AND l.market = ? AND l.side = ?
                AND l.result = 'pending' AND p.id <> ? LIMIT 1"
        );
        $q->execute([$this->owner, $leg['player_id'], $leg['market'], $leg['side'], $exceptParlay ?? 0]);
        $name = $q->fetchColumn();
        if ($name !== false) {
            throw new ApiError("DUPLICATE:{$leg['player_name']} is already in \"$name\"", 409);
        }
    }

    /**
     * Resolve a submitted leg against canonical data before it is stored. Never trust the client:
     * - the player must exist in the canonical player list for the submitted league (404-style 422
     *   for an unknown id, 422 for a real player under another league);
     * - name and team are always the canonical values, never what the client sent;
     * - whether the leg is demo data is decided by the server's data mode, not the client;
     * - on a live-data server the game must be verified, and event id, opponent and start time are
     *   always the server's (see verifiedGame). A leg whose game cannot be verified is rejected:
     *   nothing the client says about the matchup or its time is ever stored.
     */
    /**
     * The leg with its player and game confirmed by the server. A live-data leg whose game has
     * started (server start time, never the client's) is refused: lines are closed. With
     * $historical (an explicit "log it anyway" from the app) it is kept as a late leg, shown but
     * never counted in the record (its parlay is excluded from the stats).
     */
    private function verifiedPlayer(array $leg, bool $historical = false): array
    {
        $leg = $this->verifiedPlayerAndGame($leg);
        $leg['late'] = 0;
        if (!$leg['demo'] && $leg['starts_at'] !== null && strtotime($leg['starts_at'] . ' UTC') <= $this->now()) {
            if (!$historical) {
                throw new ApiError('LATE:' . $leg['player_name'] . "'s game started at " . gmdate('H:i', (int) strtotime($leg['starts_at'] . ' UTC'))
                    . ' UTC, so lines are closed. You can still log it as a historical pick (not counted in your record).', 422);
            }
            $leg['late'] = 1;
        }
        return $leg;
    }

    private function verifiedPlayerAndGame(array $leg): array
    {
        $player = $this->directory !== null ? ($this->directory)($leg['player_id'], $leg['sport']) : $this->canonicalPlayer($leg['player_id'], $leg['sport']);
        if ($player === null) {
            $elsewhere = $this->directory === null ? $this->db->prepare('SELECT sport FROM players WHERE id = ? LIMIT 1') : null;
            $other = null;
            if ($elsewhere !== null) {
                $elsewhere->execute([$leg['player_id']]);
                $other = $elsewhere->fetchColumn() ?: null;
            }
            throw new ApiError(
                $other !== null
                    ? 'That player is listed under ' . $other . ', not ' . $leg['sport'] . '. Refresh and add the leg again.'
                    : 'That player could not be verified for ' . $leg['sport'] . '. Refresh the player list and try again.',
                422
            );
        }
        $leg['player_name'] = mb_substr($player['name'], 0, 96);
        $leg['team'] = mb_substr($player['team'], 0, 8);
        $leg['demo'] = $this->demoData ? 1 : 0;
        if ($this->demoData) {
            // Demo data has no canonical games table; demo legs never settle against real results.
            return $leg;
        }
        return $this->verifiedGame($leg, $player);
    }

    /**
     * The leg's game, from the server's own data. Two canonical sources, both written by the odds sync:
     *  1. `games` (event id → teams, start): the player's team must be one of the two teams (fighter
     *     name for UFC); the opponent and start come from it.
     *  2. the player's own next game (`players.next_event_id`, `next_game_at`, `next_opponent`) when
     *     `games` does not list the event (yet).
     * A leg without an event id is accepted only when the player's next game on the server starts
     * within 3 hours of the submitted time; the server's event id, opponent and start are then used.
     * Anything else is refused with 422, so a client cannot attach a leg to an invented game, move its
     * start time (which decides when a parlay locks) or label it with another opponent.
     */
    private function verifiedGame(array $leg, array $player): array
    {
        $clientStart = $leg['starts_at'];
        $leg['opponent'] = '';
        $leg['starts_at'] = null;
        $next = $this->nextGame($leg['player_id'], $leg['sport']);
        $game = null;
        if ($leg['event_id'] !== null) {
            $g = $this->db->prepare('SELECT home_team, away_team, home_abbr, away_abbr, commence_time FROM games WHERE sport = ? AND event_id = ? LIMIT 1');
            $g->execute([$leg['sport'], $leg['event_id']]);
            $game = $g->fetch(PDO::FETCH_ASSOC) ?: null;
        } elseif ($next !== null && $clientStart !== null && abs(strtotime($next['at'] . ' UTC') - strtotime($clientStart . ' UTC')) <= 3 * 3600) {
            $leg['event_id'] = $next['eventId'];
        }
        $sameAsNext = $next !== null && $leg['event_id'] !== null && $next['eventId'] === $leg['event_id'];
        if ($game !== null) {
            $leg['starts_at'] = (string) $game['commence_time'];
            if ($leg['sport'] === 'UFC') {
                $name = mb_strtolower(trim($player['name']));
                $home = mb_strtolower(trim((string) $game['home_team']));
                $away = mb_strtolower(trim((string) $game['away_team']));
                if ($name !== '' && ($name === $home || $name === $away)) {
                    $leg['opponent'] = mb_substr((string) ($name === $home ? $game['away_team'] : $game['home_team']), 0, 64);
                } elseif ($sameAsNext) {
                    $leg['opponent'] = $next['opponent'];
                } else {
                    throw new ApiError($leg['player_name'] . ' is not on the card for ' . $game['away_team'] . ' vs ' . $game['home_team'] . '. Refresh and add the leg again.', 422);
                }
                return $leg;
            }
            $team = strtoupper($leg['team']);
            $home = strtoupper((string) $game['home_abbr']);
            $away = strtoupper((string) $game['away_abbr']);
            if ($team !== '' && $home !== '' && $away !== '') {
                if ($team !== $home && $team !== $away) {
                    throw new ApiError($leg['player_name'] . ' (' . $leg['team'] . ') is not playing in ' . $game['away_team'] . ' @ ' . $game['home_team'] . '. Refresh and add the leg again.', 422);
                }
                $leg['opponent'] = mb_substr((string) ($team === $home ? $game['away_team'] : $game['home_team']), 0, 64);
            } elseif ($sameAsNext) {
                // Team abbreviation unknown for this game: the sync's own record of the player's game decides.
                $leg['opponent'] = $next['opponent'];
            } else {
                throw new ApiError('Could not confirm that ' . $leg['player_name'] . ' plays in ' . $game['away_team'] . ' @ ' . $game['home_team'] . '. Refresh and add the leg again.', 422);
            }
            return $leg;
        }
        if ($sameAsNext) {
            $leg['starts_at'] = $next['at'];
            $leg['opponent'] = $next['opponent'];
            return $leg;
        }
        throw new ApiError($leg['player_name'] . "'s game could not be verified yet. Refresh the board and add the leg again once the game is listed.", 422);
    }

    /** @return ?array{eventId: string, at: string, opponent: string} the player's next game as the odds sync stored it */
    private function nextGame(string $id, string $sport): ?array
    {
        $q = $this->db->prepare('SELECT next_event_id, next_game_at, next_opponent, next_opponent_name FROM players WHERE id = ? AND sport = ? LIMIT 1');
        $q->execute([$id, $sport]);
        $r = $q->fetch(PDO::FETCH_ASSOC);
        if (!$r || empty($r['next_event_id']) || empty($r['next_game_at'])) {
            return null;
        }
        $opp = (string) ($r['next_opponent_name'] ?: $r['next_opponent'] ?: '');
        return ['eventId' => (string) $r['next_event_id'], 'at' => (string) $r['next_game_at'], 'opponent' => mb_substr($opp, 0, 64)];
    }

    /** @return ?array{name: string, team: string} */
    private function canonicalPlayer(string $id, string $sport): ?array
    {
        $q = $this->db->prepare('SELECT full_name, team FROM players WHERE id = ? AND sport = ? LIMIT 1');
        $q->execute([$id, $sport]);
        $p = $q->fetch(PDO::FETCH_ASSOC);
        return $p ? ['name' => (string) $p['full_name'], 'team' => (string) $p['team']] : null;
    }

    /** A directory over the demo dataset's players (MockRepository::players()). */
    public static function directoryOf(array $players): Closure
    {
        $byKey = [];
        foreach ($players as $p) {
            $byKey[$p['sport'] . ':' . $p['id']] = ['name' => (string) ($p['name'] ?? ''), 'team' => (string) ($p['team'] ?? '')];
        }
        return static fn (string $id, string $sport): ?array => $byKey[$sport . ':' . $id] ?? null;
    }

    private function insertLeg(int $parlayId, array $l): int
    {
        // P1: link the leg to the prediction frozen before it was saved (same game, player, market
        // and line). Never computed here: a missing prediction stays null rather than being made up
        // after the fact. Demo and custom-threshold legs have none.
        if (empty($l['demo']) && empty($l['custom']) && !empty($l['event_id'])) {
            require_once __DIR__ . '/predictions.php';
            try {
                $l['prediction_id'] = Predictions::forLeg($this->db, (string) $l['sport'], (string) $l['event_id'], (string) $l['player_id'], (string) $l['market'], (float) $l['line'], $this->now());
            } catch (PDOException $e) {
                error_log('[PropPulse] prediction link: ' . $e->getMessage());
            }
        }
        $cols = array_keys($l);
        $this->db->prepare(
            'INSERT INTO parlay_legs (parlay_id, ' . implode(', ', $cols) . ', created_at) VALUES (?, ' . implode(', ', array_fill(0, count($cols), '?')) . ', ?)'
        )->execute([$parlayId, ...array_values($l), gmdate('Y-m-d H:i:s')]);
        return (int) $this->db->lastInsertId();
    }

    private static function intId(mixed $v): int
    {
        if (!is_int($v) && !(is_string($v) && preg_match('/^\d{1,10}$/', $v))) {
            throw new ApiError('Invalid id');
        }
        return (int) $v;
    }

    private static function name(mixed $v): string
    {
        $name = is_string($v) ? trim(preg_replace('/\s+/u', ' ', $v) ?? '') : '';
        if ($name === '' || mb_strlen($name) > self::MAX_NAME) {
            throw new ApiError('Give the parlay a name of 1 to ' . self::MAX_NAME . ' characters');
        }
        return $name;
    }

    /**
     * A leg from the app, validated: a player, a market of that league, a side, a line and the game.
     * @return array<string, mixed> parlay_legs columns
     */
    public static function leg(mixed $in): array
    {
        if (!is_array($in)) {
            throw new ApiError('Each leg needs a player and a prop');
        }
        $str = fn (string $k, int $max) => is_string($in[$k] ?? null) ? mb_substr(trim($in[$k]), 0, $max) : '';
        $sport = strtoupper($str('sport', 3));
        $playerId = $str('playerId', 64);
        $market = $str('market', 24);
        if (!preg_match('/^[a-z0-9_-]{1,64}$/', $playerId) || $str('playerName', 96) === '') {
            throw new ApiError('A leg needs a player');
        }
        if (!in_array($sport, PP_SPORTS, true) || !in_array($market, PP_MARKETS[$sport], true)) {
            throw new ApiError('Pick a prop (market) for ' . $str('playerName', 96));
        }
        $side = $in['side'] ?? null;
        if ($side !== 'over' && $side !== 'under') {
            throw new ApiError('Pick over or under for ' . $str('playerName', 96));
        }
        $line = $in['line'] ?? null;
        if ((!is_int($line) && !is_float($line)) || $line < 0 || $line > 99999) {
            throw new ApiError('Pick a line for ' . $str('playerName', 96));
        }
        $odds = $in['odds'] ?? null;
        if ($odds !== null && (!is_int($odds) || abs($odds) < 100 || abs($odds) > 30000)) {
            throw new ApiError('Odds must be American odds such as -110 or +150');
        }
        $book = $in['book'] ?? null;
        if ($book !== null && (!is_string($book) || !preg_match('/^[a-z0-9_]{1,16}$/', $book))) {
            throw new ApiError('Unknown sportsbook');
        }
        $eventId = $in['eventId'] ?? null;
        if ($eventId !== null && (!is_string($eventId) || !preg_match('/^[A-Za-z0-9_-]{1,32}$/', $eventId))) {
            throw new ApiError('Invalid game id');
        }
        $startsAt = null;
        if (is_string($in['startsAt'] ?? null) && $in['startsAt'] !== '') {
            $t = strtotime($in['startsAt']);
            if ($t === false) {
                throw new ApiError('Invalid game time');
            }
            $startsAt = gmdate('Y-m-d H:i:s', $t);
        }
        if ($eventId === null && $startsAt === null) {
            throw new ApiError($str('playerName', 96) . ' has no upcoming game to attach this leg to');
        }
        return [
            'player_id' => $playerId,
            'player_name' => $str('playerName', 96),
            'sport' => $sport,
            'team' => $str('team', 8),
            'opponent' => $str('opponent', 64),
            'market' => $market,
            'side' => $side,
            'line' => round((float) $line, 1),
            'odds' => $odds,
            'book' => $book,
            'custom' => !empty($in['custom']) ? 1 : 0,
            'event_id' => $eventId,
            'starts_at' => $startsAt,
            'demo' => !empty($in['demo']) ? 1 : 0,
        ];
    }

    /** API shape of one parlay with its legs and their games. */
    private function present(array $p, array $legs, array $events): array
    {
        $iso = fn (?string $t) => $t ? gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($t . ' UTC')) : null;
        return [
            'id' => (int) $p['id'],
            'name' => $p['name'],
            'status' => $p['status'],
            'legsTotal' => (int) $p['legs_total'],
            'legsResolved' => (int) $p['legs_resolved'],
            'demo' => (bool) (int) $p['demo'],
            'late' => (bool) (int) ($p['late'] ?? 0),
            'createdAt' => $iso($p['created_at']),
            'settledAt' => $iso($p['settled_at']),
            'legs' => array_map(function (array $l) use ($events, $iso): array {
                $ev = $l['event_id'] ? ($events[$l['sport'] . ':' . $l['event_id']] ?? null) : null;
                $value = $l['result_value'] !== null ? (float) $l['result_value'] : null;
                if ($ev !== null && $l['result'] === 'pending') {
                    $value = self::legVerdict($l, $ev)['value'];
                }
                return [
                    'id' => (int) $l['id'],
                    'playerId' => $l['player_id'],
                    'playerName' => $l['player_name'],
                    'sport' => $l['sport'],
                    'team' => $l['team'],
                    'opponent' => $l['opponent'],
                    'market' => $l['market'],
                    'side' => $l['side'],
                    'line' => (float) $l['line'],
                    'odds' => $l['odds'] !== null ? (int) $l['odds'] : null,
                    'book' => $l['book'],
                    'custom' => (bool) (int) $l['custom'],
                    'eventId' => $l['event_id'],
                    'startsAt' => $iso($l['starts_at']),
                    'demo' => (bool) (int) $l['demo'],
                    'result' => $l['result'],
                    'resultSource' => $l['result_source'],
                    'settleBasis' => $l['settle_basis'] ?? null,
                    'settleNote' => $l['settle_note'] ?? null,
                    'late' => (bool) (int) ($l['late'] ?? 0),
                    'predictionId' => isset($l['prediction_id']) ? (int) $l['prediction_id'] : null,
                    'prediction' => ($pr = $this->predictions[(int) ($l['prediction_id'] ?? 0)] ?? null) === null ? null : [
                        'modelVersion' => $pr['model_version'],
                        'capturedAt' => $iso($pr['captured_at']),
                        // The probability for this leg's side, exactly as frozen before the game.
                        'probability' => ($v = $l['side'] === 'over' ? $pr['prob_over'] : $pr['prob_under']) !== null ? (float) $v : null,
                        'anchor' => $pr['anchor_source'],
                        'edgeScore' => ($e = $l['side'] === 'over' ? $pr['edge_over'] : $pr['edge_under']) !== null ? (int) $e : null,
                        'edgeLabel' => $pr['edge_side'] === $l['side'] ? $pr['edge_label'] : null,
                    ],
                    'value' => $value,
                    'settledAt' => $iso($l['settled_at']),
                    'game' => $ev === null ? null : [
                        'status' => $ev['status'],
                        'homeTeam' => $ev['homeTeam'],
                        'awayTeam' => $ev['awayTeam'],
                        'homeScore' => $ev['homeScore'],
                        'awayScore' => $ev['awayScore'],
                    ],
                ];
            }, $legs),
        ];
    }
}
