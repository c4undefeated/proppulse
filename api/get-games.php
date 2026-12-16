<?php
/**
 * GET /api/get-games.php
 *
 * The Games tab: games from 18 hours ago to 8 days ahead with their status / score and the
 * moneyline, spread and total each book quotes (with the line's open). Live data only: in demo
 * mode the list is empty and `source` says so, never simulated game lines.
 *
 *   ?sport=all|NFL|NBA|MLB|NHL|EPL|UFC     (default all)
 *
 * 200 → { ok, source, generatedAt, games: [{ sport, eventId, home, away, homeAbbr, awayAbbr, startsAt,
 *         status, homeScore, awayScore, period, clock, scoresAt, linesAt, lines: [{ book, market, side, point, price, openPoint, openPrice }],
 *         form: { home: [{ date, opp, home, pf, pa, spread, total }], away: [...] },   (last 10 finals, newest first)
 *         h2h: [{ date, home, away, homeScore, awayScore }] }] }                      (last 6 meetings)
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $sport = pp_sport_param();
    if (USE_MOCK_DATA) {
        return ['ok' => true, 'source' => 'mock', 'generatedAt' => null, 'games' => []];
    }
    $db = pp_db();
    $iso = fn (?string $utc) => $utc === null ? null : gmdate('c', strtotime($utc . ' UTC'));
    $args = [];
    $where = 'commence_time BETWEEN UTC_TIMESTAMP() - INTERVAL 18 HOUR AND UTC_TIMESTAMP() + INTERVAL 8 DAY';
    if ($sport !== null) {
        $where .= ' AND sport = ?';
        $args[] = $sport;
    }
    $q = $db->prepare("SELECT * FROM games WHERE $where ORDER BY commence_time, sport, event_id LIMIT 400");
    $q->execute($args);
    $games = [];
    foreach ($q->fetchAll() as $g) {
        $games[$g['sport'] . ':' . $g['event_id']] = [
            'sport' => $g['sport'],
            'eventId' => (string) $g['event_id'],
            'home' => $g['home_team'],
            'away' => $g['away_team'],
            'homeAbbr' => $g['home_abbr'],
            'awayAbbr' => $g['away_abbr'],
            'startsAt' => $iso($g['commence_time']),
            'status' => $g['status'],
            'homeScore' => $g['home_score'] === null ? null : (int) $g['home_score'],
            'awayScore' => $g['away_score'] === null ? null : (int) $g['away_score'],
            'period' => $g['period'] ?? null,
            'clock' => $g['clock'] ?? null,
            'scoresAt' => $iso($g['scores_at'] ?? null),
            'linesAt' => $iso($g['lines_at']),
            'lines' => [],
        ];
    }
    if ($games) {
        $l = $db->prepare("SELECT l.* FROM game_lines l JOIN games g ON g.sport = l.sport AND g.event_id = l.event_id WHERE " . str_replace('commence_time', 'g.commence_time', str_replace('sport = ?', 'g.sport = ?', $where)));
        $l->execute($args);
        foreach ($l->fetchAll() as $r) {
            $k = $r['sport'] . ':' . $r['event_id'];
            if (!isset($games[$k])) {
                continue;
            }
            $games[$k]['lines'][] = [
                'book' => $r['book'],
                'market' => $r['market'],
                'side' => $r['side'],
                'point' => $r['point'] === null ? null : (float) $r['point'],
                'price' => (int) $r['price'],
                'openPoint' => $r['open_point'] === null ? null : (float) $r['open_point'],
                'openPrice' => (int) $r['open_price'],
            ];
        }
    }
    // Form (each team's last 10 finals) and head-to-head (their last 6 meetings), with the closing
    // spread / total where we stored the game's lines.
    $teamKey = fn (string $abbr, string $name) => $abbr !== '' ? $abbr : strtolower($name);
    $bySport = [];
    foreach ($games as $g) {
        $bySport[$g['sport']][$teamKey($g['homeAbbr'], $g['home'])] = true;
        $bySport[$g['sport']][$teamKey($g['awayAbbr'], $g['away'])] = true;
    }
    $past = [];   // sport => list of finals, newest first
    foreach ($bySport as $sp => $_) {
        $f = $db->prepare("SELECT event_id, home_team, away_team, home_abbr, away_abbr, commence_time, home_score, away_score
            FROM games WHERE sport = ? AND status = 'final' AND home_score IS NOT NULL AND commence_time < UTC_TIMESTAMP() ORDER BY commence_time DESC LIMIT 6000");
        $f->execute([$sp]);
        $past[$sp] = $f->fetchAll();
    }
    $form = [];   // "sport|team" => rows
    $pick = [];   // event ids whose closing lines we need
    foreach ($past as $sp => $rows) {
        foreach ($rows as $r) {
            foreach ([[true, $teamKey($r['home_abbr'], $r['home_team'])], [false, $teamKey($r['away_abbr'], $r['away_team'])]] as [$isHome, $k]) {
                if (!isset($bySport[$sp][$k]) || count($form["$sp|$k"] ?? []) >= 11) {
                    continue;
                }
                $form["$sp|$k"][] = [$r, $isHome];
                $pick[$sp][$r['event_id']] = true;
            }
        }
    }
    $h2h = [];
    foreach ($games as $key => $g) {
        $a = $teamKey($g['homeAbbr'], $g['home']);
        $b = $teamKey($g['awayAbbr'], $g['away']);
        foreach ($past[$g['sport']] ?? [] as $r) {
            $h = $teamKey($r['home_abbr'], $r['home_team']);
            $w = $teamKey($r['away_abbr'], $r['away_team']);
            if ((($h === $a && $w === $b) || ($h === $b && $w === $a)) && $r['event_id'] !== $g['eventId']) {
                $h2h[$key][] = $r;
                $pick[$g['sport']][$r['event_id']] = true;
                if (count($h2h[$key]) >= 6) {
                    break;
                }
            }
        }
    }
    // Closing lines: the point most books had (home spread, total) per past game.
    $close = [];
    foreach ($pick as $sp => $ids) {
        foreach (array_chunk(array_keys($ids), 500) as $chunk) {
            $c = $db->prepare("SELECT event_id, market, point FROM game_lines WHERE sport = ? AND market IN ('spreads', 'totals') AND side IN ('home', 'over')
                AND event_id IN (" . implode(',', array_fill(0, count($chunk), '?')) . ')');
            $c->execute(array_merge([$sp], array_map('strval', $chunk)));
            $votes = [];
            foreach ($c->fetchAll() as $x) {
                $votes[$x['event_id']][$x['market']][(string) (float) $x['point']] = ($votes[$x['event_id']][$x['market']][(string) (float) $x['point']] ?? 0) + 1;
            }
            foreach ($votes as $id => $m) {
                foreach ($m as $market => $pts) {
                    arsort($pts);
                    $close[$sp][$id][$market] = (float) array_key_first($pts);
                }
            }
        }
    }
    $row = function (string $sp, array $r, bool $isHome) use ($iso, $close, $teamKey): array {
        $spread = $close[$sp][$r['event_id']]['spreads'] ?? null;
        return [
            'date' => $iso($r['commence_time']),
            'opp' => $isHome ? ($r['away_abbr'] ?: $r['away_team']) : ($r['home_abbr'] ?: $r['home_team']),
            'home' => $isHome,
            'pf' => (int) ($isHome ? $r['home_score'] : $r['away_score']),
            'pa' => (int) ($isHome ? $r['away_score'] : $r['home_score']),
            'spread' => $spread === null ? null : ($isHome ? $spread : -$spread),   // the team's own closing spread
            'total' => $close[$sp][$r['event_id']]['totals'] ?? null,
        ];
    };
    // 11 kept per team so a finished game shown on its own card can leave itself out and still have 10.
    $formOf = function (array $g, string $k) use ($form, $row): array {
        $rows = array_filter($form[$g['sport'] . '|' . $k] ?? [], fn ($x) => $x[0]['event_id'] !== $g['eventId']);
        return array_map(fn ($x) => $row($g['sport'], $x[0], $x[1]), array_slice(array_values($rows), 0, 10));
    };
    foreach ($games as $key => &$g) {
        $g['form'] = [
            'home' => $formOf($g, $teamKey($g['homeAbbr'], $g['home'])),
            'away' => $formOf($g, $teamKey($g['awayAbbr'], $g['away'])),
        ];
        $g['h2h'] = array_map(fn ($r) => [
            'date' => $iso($r['commence_time']),
            'home' => $r['home_abbr'] ?: $r['home_team'],
            'away' => $r['away_abbr'] ?: $r['away_team'],
            'homeScore' => (int) $r['home_score'],
            'awayScore' => (int) $r['away_score'],
        ], $h2h[$key] ?? []);
    }
    unset($g);

    $latest = $db->query('SELECT MAX(lines_at) FROM games')->fetchColumn();
    return ['ok' => true, 'source' => 'mysql', 'generatedAt' => $iso($latest ?: null), 'games' => array_values($games)];
});
