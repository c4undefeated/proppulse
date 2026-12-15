<?php
/**
 * PropLine injury report → players.status + players.injury_* (the real Active / Questionable /
 * Doubtful / Out badge).
 *
 * From PropLine's official reference (https://prop-line.com/llms-full.txt, Dec 2026):
 *   GET /v1/sports/{sport}/injuries  (free, any key; NFL, NBA, NHL, MLB, EPL and others; other
 *   sports 404) → {sport, count, players: [{player_name, player_id, espn_athlete_id, team,
 *   team_abbr, position, status, status_code, injury_type, body_part, detail, side,
 *   expected_return, status_since, source_updated_at, status_source, source, …}]}
 *   status_code: out, out_first_half, doubtful, questionable, probable, game_time_decision,
 *   day_to_day, injured_list, suspended, other. Players cleared to play are not listed.
 *   NBA rows also carry the league's own report: official_status (Out, Doubtful, Questionable,
 *   Probable or Available), official_report_at. Source: ESPN every 10 min (EPL: Fantasy
 *   Premier League).
 *
 * One request per league per run, at most every PROPLINE_INJURY_MINUTES. A player of the league
 * who is not on the report is Active (the report lists everyone who is not).
 */
declare(strict_types=1);

final class PropLineInjuries
{
    /** Leagues PropLine has an injury report for (UFC has none). */
    public const SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'EPL'];

    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    /** @return array{listed:int, matched:int, out:int, changed:int} */
    public function run(string $sport, bool $dryRun): array
    {
        $key = PropLineProvider::SPORTS[$sport];
        $json = $this->http->getJson(rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/injuries", ['X-API-Key: ' . PROPLINE_API_KEY]);
        $rows = self::parse($sport, $json);
        $ids = self::match($rows, $this->players($sport));

        $byId = [];
        foreach ($rows as $i => $r) {
            if (isset($ids[$i])) {
                $byId[$ids[$i]] ??= $r; // the first row wins if a report lists a player twice
            }
        }
        $done = ['listed' => count($rows), 'matched' => count($byId), 'out' => 0, 'changed' => 0];
        foreach ($byId as $r) {
            $done['out'] += $r['status'] === 'Out' ? 1 : 0;
        }
        if ($dryRun) {
            return $done;
        }
        $this->db->beginTransaction();
        try {
            // Everyone off the report is Active again.
            $clear = $this->db->prepare(
                "UPDATE players SET status = 'Active', injury_label = NULL, injury_note = NULL, injury_return = NULL, injury_since = NULL, injury_source = NULL
                  WHERE sport = ? AND (status <> 'Active' OR injury_label IS NOT NULL)" . ($byId ? ' AND id NOT IN (' . implode(',', array_fill(0, count($byId), '?')) . ')' : '')
            );
            $clear->execute(array_merge([$sport], array_keys($byId)));
            $done['changed'] += $clear->rowCount();
            $set = $this->db->prepare(
                'UPDATE players SET status = ?, injury_label = ?, injury_note = ?, injury_return = ?, injury_since = ?, injury_source = ?
                  WHERE id = ? AND NOT (status <=> ? AND injury_label <=> ? AND injury_note <=> ? AND injury_return <=> ? AND injury_since <=> ? AND injury_source <=> ?)'
            );
            foreach ($byId as $id => $r) {
                $v = [$r['status'], $r['label'], $r['note'], $r['returns'], $r['since'], $r['source']];
                $set->execute(array_merge($v, [$id], $v));
                $done['changed'] += $set->rowCount();
            }
            $this->db->commit();
        } catch (Throwable $e) {
            $this->db->rollBack();
            throw $e;
        }
        return $done;
    }

    /** @return array<int, array{id:string, full_name:string, team:string, propline_id:?string}> */
    private function players(string $sport): array
    {
        $q = $this->db->prepare('SELECT id, full_name, team, propline_id FROM players WHERE sport = ?');
        $q->execute([$sport]);
        return $q->fetchAll(PDO::FETCH_ASSOC);
    }

    /**
     * Report rows → our status. Public and static so it can be tested against fixtures.
     *
     * @return array<int, array{name:string, plId:?string, espnId:?string, team:string, status:string, label:string,
     *                          note:?string, returns:?string, since:?string, source:?string}>
     */
    public static function parse(string $sport, mixed $json): array
    {
        if (!is_array($json) || !is_array($json['players'] ?? null)) {
            throw new RuntimeException('PropLine: injury report without a players list — response shape changed?');
        }
        $out = [];
        foreach ($json['players'] as $p) {
            $name = is_array($p) ? trim((string) ($p['player_name'] ?? '')) : '';
            if ($name === '') {
                continue;
            }
            $code = strtolower((string) ($p['status_code'] ?? ''));
            $label = trim((string) ($p['status'] ?? ''));
            $status = self::STATUS[$code] ?? 'Questionable';
            // NBA: the league's own designation, when it is there, is the one books go by.
            $official = trim((string) ($p['official_status'] ?? ''));
            if ($official !== '' && array_key_exists($official, self::OFFICIAL)) {
                $status = self::OFFICIAL[$official];
                $label = $official;
            }
            if ($status === null) {
                continue; // "Available": not injured
            }
            $parts = [];
            foreach (['injury_type', 'body_part', 'detail', 'side'] as $f) {
                $v = trim((string) ($p[$f] ?? ''));
                if ($v !== '' && strcasecmp($v, 'Other') !== 0 && !in_array(strtolower($v), array_map('strtolower', $parts), true)) {
                    $parts[] = $v;
                }
            }
            if ($official !== '' && trim((string) ($p['official_reason'] ?? '')) !== '' && !$parts) {
                $parts[] = trim((string) $p['official_reason']);
            }
            $ret = (string) ($p['expected_return'] ?? '');
            $since = strtotime((string) ($p['status_since'] ?? ''));
            $out[] = [
                'name' => $name,
                'plId' => is_scalar($p['player_id'] ?? null) && $p['player_id'] !== '' ? (string) $p['player_id'] : null,
                'espnId' => is_scalar($p['espn_athlete_id'] ?? null) && $p['espn_athlete_id'] !== '' ? (string) $p['espn_athlete_id'] : null,
                'team' => pp_team_abbr($sport, (string) ($p['team_abbr'] ?? $p['team'] ?? '')) ?? '',
                'status' => $status,
                'label' => mb_substr($label !== '' ? $label : $status, 0, 40),
                'note' => $parts ? mb_substr(implode(' · ', $parts), 0, 160) : null,
                'returns' => preg_match('/^\d{4}-\d{2}-\d{2}/', $ret) ? substr($ret, 0, 10) : null,
                'since' => $since !== false ? gmdate('Y-m-d H:i:s', $since) : null,
                'source' => isset($p['status_source']) || isset($p['source']) ? mb_substr((string) ($p['status_source'] ?? $p['source']), 0, 16) : null,
            ];
        }
        return $out;
    }

    /**
     * Join report rows to our players: PropLine id, then ESPN id, then name on the same team, then
     * a name only one of our players has. Public and static for tests.
     *
     * @param array<int, array{id:string, full_name:string, team:string, propline_id:?string}> $players
     * @return array<int, string> report row index => our player id
     */
    public static function match(array $rows, array $players): array
    {
        $byPl = $byNameTeam = $byName = [];
        foreach ($players as $p) {
            if (!empty($p['propline_id'])) {
                $byPl[(string) $p['propline_id']] = $p['id'];
            }
            // Ids like "pl-nfl-espn-4430539" carry the ESPN id PropLine uses.
            if (preg_match('/-espn-(\d+)$/', (string) $p['id'], $m)) {
                $byPl['espn:' . $m[1]] ??= $p['id'];
            }
            $n = pp_normalize_name((string) $p['full_name']);
            $byNameTeam[$n . '|' . $p['team']] = $p['id'];
            $byName[$n] = isset($byName[$n]) && $byName[$n] !== $p['id'] ? false : $p['id'];
        }
        $out = [];
        foreach ($rows as $i => $r) {
            $n = pp_normalize_name($r['name']);
            $id = ($r['plId'] !== null ? ($byPl[$r['plId']] ?? null) : null)
                ?? ($r['espnId'] !== null ? ($byPl['espn:' . $r['espnId']] ?? null) : null)
                ?? ($r['team'] !== '' ? ($byNameTeam[$n . '|' . $r['team']] ?? null) : null)
                ?? (($byName[$n] ?? false) ?: null);
            if ($id !== null) {
                $out[$i] = $id;
            }
        }
        return $out;
    }

    /** status_code → our badge (null = not injured). */
    private const STATUS = [
        'out' => 'Out',
        'injured_list' => 'Out',
        'suspended' => 'Out',
        'doubtful' => 'Doubtful',
        'questionable' => 'Questionable',
        'game_time_decision' => 'Questionable',
        'out_first_half' => 'Questionable',
        'day_to_day' => 'Questionable',
        'other' => 'Questionable',
        'probable' => 'Active',
    ];

    /** NBA official_status → our badge. */
    private const OFFICIAL = ['Out' => 'Out', 'Doubtful' => 'Doubtful', 'Questionable' => 'Questionable', 'Probable' => 'Active', 'Available' => null];
}
