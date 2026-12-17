<?php
/**
 * Every player PropLine prices becomes a PropPulse player, not only the hand-picked roster in
 * database/tracked-players.json.
 *
 * From PropLine's official reference (https://prop-line.com/llms-full.txt, Dec 2026) and real
 * responses: each prop outcome on /odds carries `player_id` (stable, e.g. "nba:1641709"; null
 * until the player has been graded once) and `player_team` (full team name).
 * GET /v1/sports/{sport}/lineups (NBA, NFL, NHL; today's and tomorrow's games) lists
 * `games[].teams[].players[]` with `player_id` and `position`.
 *
 * - match: PropLine player_id first, then the name (only when the team agrees or is unknown), so
 *   two players sharing a name are never merged. A curated player gets his PropLine id this way.
 * - add: unknown players are inserted with auto_tracked = 1, team from player_team, colours
 *   copied from a curated player on the same team, markets from the quotes.
 * - expire: an auto-added player with no priced game in the last PROPLINE_AUTO_DAYS is unlisted
 *   (is_tracked = 0; his rows stay and he comes back when priced again). Curated players never are.
 * - positions: auto-added players get their position from PropLine lineups (NBA, NFL, NHL). An
 *   MLB player priced on pitcher markets is a starting pitcher ("SP"); other positions stay empty
 *   (shown as unknown; the matchup factor is then scored as neutral).
 */
declare(strict_types=1);

final class PropLinePlayers
{
    private const PITCHER_MARKETS = ['strikeouts', 'outs', 'hits_allowed'];
    private const NBA_POSITIONS = ['G' => 'SG', 'F' => 'SF', 'GF' => 'SF', 'FC' => 'PF', 'F-C' => 'PF', 'G-F' => 'SF', 'C-F' => 'C', 'F-G' => 'SF'];
    private const LINEUP_SPORTS = ['NBA', 'NFL', 'NHL'];

    public function __construct(private PDO $db, private SyncLogger $log)
    {
    }

    /**
     * Give each quote's player a PropPulse id, adding unknown players. Returns the quotes with a
     * `playerId` key (null when the player could not be placed).
     *
     * @param array<int, array<string, mixed>> $rows quotes from PropLineProvider::parse
     * @return array{rows: array<int, array<string, mixed>>, added: int}
     */
    public function resolve(string $sport, array $rows, bool $add): array
    {
        $byPl = [];
        $byName = [];
        $stmt = $this->db->prepare('SELECT id, full_name, odds_api_name, team, propline_id, auto_tracked, is_tracked, markets FROM players WHERE sport = ?');
        $stmt->execute([$sport]);
        foreach ($stmt->fetchAll() as $p) {
            if ($p['propline_id']) {
                $byPl[$p['propline_id']] = $p;
            }
            foreach (array_unique(array_filter([$p['full_name'], $p['odds_api_name']])) as $n) {
                $byName[pp_normalize_name((string) $n)][] = $p;
            }
        }

        // One entry per player in this feed: PropLine id (or name), team, markets.
        $seen = [];
        foreach ($rows as $r) {
            $key = $r['plId'] ?? ('name:' . pp_normalize_name($r['player']) . '|team:' . pp_normalize_name((string) ($r['plTeam'] ?? '')));
            $seen[$key] ??= ['plId' => $r['plId'] ?? null, 'name' => $r['player'], 'team' => $r['plTeam'] ?? null, 'markets' => []];
            $seen[$key]['markets'][$r['market']] = true;
        }

        $ids = [];
        $added = 0;
        $setPl = $this->db->prepare('UPDATE players SET propline_id = ? WHERE id = ? AND propline_id IS NULL');
        $refreshTeam = $this->db->prepare('UPDATE players SET team = ?, team_name = ? WHERE id = ?');
        $relist = $this->db->prepare('UPDATE players SET is_tracked = 1, markets = ?, team = IF(? = \'\', team, ?), team_name = IF(? = \'\', team_name, ?) WHERE id = ?');
        foreach ($seen as $key => $s) {
            $team = $s['team'] !== null ? (pp_team_abbr($sport, $s['team']) ?? '') : '';
            if ($team === '' && $sport === 'NFL') {
                $team = pp_dst_team($s['name']) ?? ''; // PropLine sends no team for "SF 49ers D/ST"
            }
            $p = $s['plId'] !== null ? ($byPl[$s['plId']] ?? null) : null;
            $ambiguous = false;
            if ($p === null) {
                // Name is only a fallback identity. Prefer one exact team match; if the feed omits
                // the team, accept a name only when it identifies exactly one eligible player.
                // De-duplicate aliases (full_name / odds_api_name) by PropPulse player id.
                $eligible = [];
                foreach ($byName[pp_normalize_name($s['name'])] ?? [] as $cand) {
                    $idOk = !$cand['propline_id'] || ($s['plId'] !== null && $cand['propline_id'] === $s['plId']);
                    if ($idOk) {
                        $eligible[$cand['id']] = $cand;
                    }
                }
                $exact = [];
                $unknown = [];
                if ($team !== '') {
                    foreach ($eligible as $cand) {
                        if ($cand['team'] === $team) {
                            $exact[$cand['id']] = $cand;
                        } elseif ($cand['team'] === '') {
                            $unknown[$cand['id']] = $cand;
                        }
                    }
                    if (count($exact) === 1) {
                        $p = reset($exact);
                    } elseif (count($exact) > 1) {
                        $ambiguous = true;
                    } elseif (count($unknown) === 1) {
                        $p = reset($unknown);
                    } elseif (count($unknown) > 1) {
                        $ambiguous = true;
                    }
                } elseif (count($eligible) === 1) {
                    $p = reset($eligible);
                } elseif (count($eligible) > 1) {
                    $ambiguous = true;
                }
                if ($p !== null && $s['plId'] !== null && !$p['propline_id'] && $add) {
                    $setPl->execute([$s['plId'], $p['id']]);
                    $p['propline_id'] = $s['plId'];
                }
            }
            // A stable provider id is authoritative across trades. Refresh the roster team even
            // for curated players; previously only auto-tracked players received team updates.
            if ($p !== null && $add && $s['plId'] !== null && ($p['propline_id'] ?? null) === $s['plId'] && $team !== '') {
                $teamName = PP_TEAMS[$sport][$team] ?? (string) $s['team'];
                $refreshTeam->execute([$team, $teamName, $p['id']]);
                $p['team'] = $team;
            }
            if ($p === null && !$ambiguous && $add && PROPLINE_AUTO_TRACK) {
                $p = $this->insert($sport, $s, $team);
                $added++;
            } elseif ($p !== null && $add && (int) $p['auto_tracked'] === 1) {
                // Keep the markets already listed: early in the week books may post only one market
                // (anytime TD) for a game, and that must not take the player's other tabs away.
                $have = array_filter(explode(',', (string) ($p['markets'] ?? '')));
                $markets = implode(',', array_values(array_intersect(PP_MARKETS[$sport], array_merge($have, array_keys($s['markets'])))));
                $relist->execute([$markets, $team, $team, $team, $team !== '' ? (PP_TEAMS[$sport][$team] ?? $s['team']) : '', $p['id']]);
            }
            if ($p !== null && ($add || (int) $p['is_tracked'] === 1)) {
                $ids[$key] = $p['id'];
            }
        }

        foreach ($rows as &$r) {
            $key = $r['plId'] ?? ('name:' . pp_normalize_name($r['player']) . '|team:' . pp_normalize_name((string) ($r['plTeam'] ?? '')));
            $r['playerId'] = $ids[$key] ?? null;
        }
        unset($r);
        return ['rows' => $rows, 'added' => $added];
    }

    private function insert(string $sport, array $s, string $team): array
    {
        static $colors = [];
        $ck = "$sport:$team";
        if (!isset($colors[$ck])) {
            $c = $this->db->prepare("SELECT team_color, team_color_alt FROM players WHERE sport = ? AND team = ? AND auto_tracked = 0 AND team_color <> '#334155' LIMIT 1");
            $c->execute([$sport, $team]);
            $colors[$ck] = $c->fetch() ?: ['team_color' => '#334155', 'team_color_alt' => '#94A3B8'];
        }
        $name = trim((string) $s['name']);
        $parts = preg_split('/\s+/', $name, 2) ?: [$name];
        $slug = $s['plId'] !== null ? (string) $s['plId'] : pp_normalize_name($name);
        $id = substr('pl-' . strtolower($sport) . '-' . trim((string) preg_replace('/[^a-z0-9]+/', '-', strtolower($slug)), '-'), 0, 64);
        $markets = array_keys($s['markets']);
        $position = $sport === 'MLB' && array_intersect($markets, self::PITCHER_MARKETS) ? 'SP' : '';
        $this->db->prepare(
            'INSERT INTO players (id, sport, first_name, last_name, full_name, team, team_name, position, team_color, team_color_alt,
                                  markets, is_tracked, auto_tracked, sort_order, propline_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, 500, ?)
             ON DUPLICATE KEY UPDATE is_tracked = 1, markets = VALUES(markets)'
        )->execute([
            $id, $sport, mb_substr($parts[0], 0, 48), mb_substr($parts[1] ?? '', 0, 48), mb_substr($name, 0, 96), $team,
            mb_substr($team !== '' ? (PP_TEAMS[$sport][$team] ?? (string) $s['team']) : (string) ($s['team'] ?? ''), 0, 64),
            $position, $colors[$ck]['team_color'], $colors[$ck]['team_color_alt'], implode(',', $markets), $s['plId'],
        ]);
        return ['id' => $id, 'full_name' => $name, 'team' => $team, 'propline_id' => $s['plId'], 'auto_tracked' => 1, 'is_tracked' => 1, 'markets' => implode(',', $markets)];
    }

    /** Unlist auto-added players with no priced game in the last PROPLINE_AUTO_DAYS. */
    public function expire(string $sport): int
    {
        $stmt = $this->db->prepare(
            "UPDATE players p SET p.is_tracked = 0
              WHERE p.sport = ? AND p.auto_tracked = 1 AND p.is_tracked = 1
                AND NOT EXISTS (SELECT 1 FROM prop_odds_current s
                                 WHERE s.player_id = p.id AND s.source <> 'mock' AND s.commence_time >= UTC_TIMESTAMP() - INTERVAL ? DAY)"
        );
        $stmt->execute([$sport, (int) PROPLINE_AUTO_DAYS]);
        return $stmt->rowCount();
    }

    /**
     * Positions for auto-added players from PropLine lineups (one request). Returns how many were set.
     * @param callable(string): array $get  fetches a PropLine path and returns decoded JSON
     */
    public function positions(string $sport, callable $get): int
    {
        if (!in_array($sport, self::LINEUP_SPORTS, true)) {
            return 0;
        }
        $json = $get('/v1/sports/' . PropLineProvider::SPORTS[$sport] . '/lineups');
        $upd = $this->db->prepare("UPDATE players SET position = ? WHERE sport = ? AND propline_id = ? AND auto_tracked = 1 AND position <> ?");
        $n = 0;
        foreach ((array) ($json['games'] ?? []) as $g) {
            foreach ((array) ($g['teams'] ?? []) as $t) {
                foreach ((array) ($t['players'] ?? []) as $pl) {
                    $pid = $pl['player_id'] ?? null;
                    $pos = strtoupper(trim((string) ($pl['position'] ?? '')));
                    if (!is_string($pid) || $pid === '' || $pos === '') {
                        continue;
                    }
                    $pos = substr($sport === 'NBA' ? (self::NBA_POSITIONS[$pos] ?? $pos) : $pos, 0, 4);
                    $upd->execute([$pos, $sport, $pid, $pos]);
                    $n += $upd->rowCount();
                }
            }
        }
        return $n;
    }
}
