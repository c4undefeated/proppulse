<?php
/**
 * Sync pipeline used by api/sync-props.php (cron) — providers + writers.
 *
 *   SportsDataIO  → player_game_logs (+ league-wide players) → absences → team_defense_rankings
 *   The Odds API  → prop_odds_snapshots + line_movements + players.next_* (upcoming matchup)
 *   PropLine      → same as The Odds API, from a normalized JSON feed (optional)
 */
declare(strict_types=1);

require_once __DIR__ . '/teams.php';

final class SyncLogger
{
    public function __construct(private bool $quiet = false)
    {
    }

    public function info(string $msg): void
    {
        if (!$this->quiet) {
            echo '[' . gmdate('H:i:s') . "] $msg\n";
        }
    }

    public function warn(string $msg): void
    {
        echo '[' . gmdate('H:i:s') . "] WARN $msg\n";
    }
}

// =============================================================================================
// HTTP
// =============================================================================================
final class HttpClient
{
    public int $requests = 0;
    /** @var array<string,string> last response headers (lower-case keys) */
    public array $lastHeaders = [];

    /** GET JSON with one retry on 429/5xx. */
    public function getJson(string $url, array $headers = [], int $timeout = 20)
    {
        $attempt = 0;
        while (true) {
            $attempt++;
            $this->requests++;
            $this->lastHeaders = [];
            $ch = curl_init($url);
            curl_setopt_array($ch, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_FOLLOWLOCATION => true,
                CURLOPT_TIMEOUT => $timeout,
                CURLOPT_CONNECTTIMEOUT => 8,
                CURLOPT_HTTPHEADER => array_merge(['Accept: application/json', 'User-Agent: PropPulse-Sync/1.0'], $headers),
                CURLOPT_HEADERFUNCTION => function ($ch, string $line): int {
                    $parts = explode(':', $line, 2);
                    if (count($parts) === 2) {
                        $this->lastHeaders[strtolower(trim($parts[0]))] = trim($parts[1]);
                    }
                    return strlen($line);
                },
            ]);
            $body = curl_exec($ch);
            $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
            $err = curl_error($ch);
            curl_close($ch);

            if ($body === false) {
                if ($attempt < 2) {
                    sleep(2);
                    continue;
                }
                throw new RuntimeException("HTTP error for " . self::redact($url) . ": $err");
            }
            if (($status === 429 || $status >= 500) && $attempt < 2) {
                sleep(3);
                continue;
            }
            if ($status < 200 || $status >= 300) {
                throw new RuntimeException("HTTP $status for " . self::redact($url) . ': ' . substr((string) $body, 0, 300));
            }
            return json_decode((string) $body, true, 512, JSON_THROW_ON_ERROR);
        }
    }

    /** Never print API keys in logs. */
    public static function redact(string $url): string
    {
        return (string) preg_replace('/(apiKey|key)=[^&]+/i', '$1=***', $url);
    }
}

// =============================================================================================
// Run bookkeeping
// =============================================================================================
final class SyncRun
{
    private int $id;

    public function __construct(private PDO $db, string $sport, string $provider)
    {
        $stmt = $db->prepare('INSERT INTO sync_runs (started_at, sport, provider) VALUES (UTC_TIMESTAMP(), ?, ?)');
        $stmt->execute([$sport, $provider]);
        $this->id = (int) $db->lastInsertId();
    }

    public function finish(string $status, int $requests, int $rows, ?string $message = null, ?int $quota = null): void
    {
        $this->db->prepare(
            'UPDATE sync_runs SET finished_at = UTC_TIMESTAMP(), status = ?, requests = ?, rows_written = ?, message = ?, quota_remaining = ? WHERE id = ?'
        )->execute([$status, $requests, $rows, $message, $quota, $this->id]);
    }
}

// =============================================================================================
// Odds writer — shared by The Odds API and PropLine
// =============================================================================================
final class OddsWriter
{
    /** @var array<string, string> normalized name → player id (tracked players only) */
    private array $nameIndex = [];

    public function __construct(private PDO $db, private string $sport, private SyncLogger $log)
    {
        $stmt = $db->prepare('SELECT id, full_name, odds_api_name FROM players WHERE sport = ? AND is_tracked = 1');
        $stmt->execute([$sport]);
        foreach ($stmt->fetchAll() as $p) {
            $this->nameIndex[pp_normalize_name($p['odds_api_name'] ?: $p['full_name'])] = $p['id'];
            $this->nameIndex[pp_normalize_name($p['full_name'])] = $p['id'];
        }
    }

    public function trackedCount(): int
    {
        return count(array_unique($this->nameIndex));
    }

    /**
     * @param array<int, array{eventId:string, commence:string, player:string, market:string, book:string, line:float, over:int, under:int}> $rows
     *        commence = UTC "Y-m-d H:i:s"
     */
    public function write(array $rows, string $source, string $capturedAt): int
    {
        $insert = $this->db->prepare(
            'INSERT INTO prop_odds_snapshots (player_id, market, book, event_id, commence_time, line, over_odds, under_odds, captured_at, source)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE line = VALUES(line), over_odds = VALUES(over_odds), under_odds = VALUES(under_odds)'
        );
        $written = 0;
        $series = [];
        $unmatched = [];
        foreach ($rows as $r) {
            $pid = $this->nameIndex[pp_normalize_name($r['player'])] ?? null;
            if ($pid === null) {
                $unmatched[$r['player']] = true;
                continue;
            }
            $insert->execute([$pid, $r['market'], $r['book'], $r['eventId'], $r['commence'], $r['line'], $r['over'], $r['under'], $capturedAt, $source]);
            $written++;
            $series["$pid|{$r['market']}|{$r['eventId']}"][] = ['book' => $r['book'], 'line' => (float) $r['line'], 'over' => (int) $r['over'], 'under' => (int) $r['under']];
        }
        if ($unmatched) {
            $this->log->info('  ' . count($unmatched) . ' untracked players skipped (track them in `players` to ingest).');
        }
        $this->writeMovements($series, $capturedAt);
        return $written;
    }

    /** Append a consensus point to line_movements when the line or sharp price changed. */
    private function writeMovements(array $series, string $capturedAt): void
    {
        $last = $this->db->prepare(
            'SELECT line, over_odds, under_odds FROM line_movements WHERE player_id = ? AND market = ? AND event_id = ? ORDER BY captured_at DESC LIMIT 1'
        );
        $ins = $this->db->prepare(
            'INSERT IGNORE INTO line_movements (player_id, market, event_id, captured_at, line, over_odds, under_odds, book_count) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        );
        foreach ($series as $key => $books) {
            [$pid, $market, $eventId] = explode('|', $key, 3);
            $line = MysqlRepository::consensusLine($books);
            $atLine = array_values(array_filter($books, fn ($b) => $b['line'] === $line));
            $sharp = null;
            foreach ($atLine as $b) {
                if ($b['book'] === 'pinnacle') {
                    $sharp = $b;
                }
            }
            if ($sharp) {
                $over = $sharp['over'];
                $under = $sharp['under'];
            } else {
                // Median of the books at the consensus line, re-expressed as American odds
                $po = array_map(fn ($b) => pp_american_to_prob($b['over']), $atLine);
                $pu = array_map(fn ($b) => pp_american_to_prob($b['under']), $atLine);
                $over = pp_prob_to_american(pp_median($po));
                $under = pp_prob_to_american(pp_median($pu));
            }
            $last->execute([$pid, $market, $eventId]);
            $prev = $last->fetch();
            if ($prev && (float) $prev['line'] === $line && (int) $prev['over_odds'] === $over && (int) $prev['under_odds'] === $under) {
                continue;
            }
            $ins->execute([$pid, $market, $eventId, $capturedAt, $line, $over, $under, count($books)]);
        }
    }
}

// =============================================================================================
// The Odds API (https://the-odds-api.com) — player prop odds
// =============================================================================================
final class OddsApiSync
{
    /** Leagues with player-prop coverage at The Odds API. UFC props are not offered there (use PropLine). */
    public const SPORT_KEYS = ['NFL' => 'americanfootball_nfl', 'NBA' => 'basketball_nba', 'MLB' => 'baseball_mlb', 'NHL' => 'icehockey_nhl', 'EPL' => 'soccer_epl'];
    public const MARKETS = [
        'NFL' => [
            'player_pass_yds' => 'pass_yds',
            'player_pass_tds' => 'pass_tds',
            'player_rush_yds' => 'rush_yds',
            'player_reception_yds' => 'rec_yds',
            'player_receptions' => 'receptions',
            'player_anytime_td' => 'tds',
        ],
        'NBA' => [
            'player_points' => 'pts',
            'player_rebounds' => 'reb',
            'player_assists' => 'ast',
            'player_threes' => 'threes',
            'player_points_rebounds_assists' => 'pra',
        ],
        'MLB' => [
            'batter_total_bases' => 'total_bases',
            'batter_hits' => 'hits',
            'batter_rbis' => 'rbis',
            'pitcher_strikeouts' => 'strikeouts',
            'pitcher_outs' => 'outs',
            'pitcher_hits_allowed' => 'hits_allowed',
        ],
        'NHL' => [
            'player_shots_on_goal' => 'sog',
            'player_points' => 'points',
            'player_assists' => 'nhl_ast',
        ],
        'EPL' => [
            'player_shots_on_target' => 'sot',
            'player_shots' => 'shots',
            'player_goal_scorer_anytime' => 'goals',
        ],
    ];
    /** Yes/No markets (no point): a missing "No" is derived with a standard hold. */
    private const YES_NO_MARKETS = ['tds', 'goals'];
    /** Bookmaker key at The Odds API → PropPulse book key */
    public const BOOKS = [
        'fanduel' => 'fanduel', 'draftkings' => 'draftkings', 'betmgm' => 'betmgm',
        'fanatics' => 'fanatics', 'bet365' => 'bet365', 'pinnacle' => 'pinnacle',
    ];

    public ?int $quotaRemaining = null;

    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    public function run(string $sport, bool $dryRun): int
    {
        $sportKey = self::SPORT_KEYS[$sport];
        $base = rtrim((string) ODDS_API_BASE, '/');
        $events = $this->http->getJson("$base/sports/$sportKey/events?" . http_build_query(['apiKey' => ODDS_API_KEY, 'dateFormat' => 'iso']));
        $this->trackQuota();

        $trackedTeams = $this->trackedTeams($sport);
        $now = time();
        $horizon = $now + (int) ODDS_API_LOOKAHEAD_HOURS * 3600;
        $events = array_values(array_filter($events, function ($e) use ($trackedTeams, $now, $horizon, $sport) {
            $t = strtotime($e['commence_time']);
            $home = pp_team_abbr($sport, $e['home_team']);
            $away = pp_team_abbr($sport, $e['away_team']);
            return $t > $now - 3 * 3600 && $t < $horizon && (isset($trackedTeams[$home]) || isset($trackedTeams[$away]));
        }));
        usort($events, fn ($a, $b) => strcmp($a['commence_time'], $b['commence_time']));
        $events = array_slice($events, 0, (int) ODDS_API_MAX_EVENTS);
        $this->log->info("  The Odds API: " . count($events) . " $sport event(s) with tracked players in the next " . ODDS_API_LOOKAHEAD_HOURS . 'h');

        $this->updateNextGames($sport, $events, $dryRun);

        $writer = new OddsWriter($this->db, $sport, $this->log);
        $capturedAt = gmdate('Y-m-d H:i:s');
        $total = 0;
        foreach ($events as $e) {
            $url = "$base/sports/$sportKey/events/{$e['id']}/odds?" . http_build_query([
                'apiKey' => ODDS_API_KEY,
                'markets' => implode(',', array_keys(self::MARKETS[$sport])),
                'bookmakers' => ODDS_API_BOOKMAKERS,
                'oddsFormat' => 'american',
                'dateFormat' => 'iso',
            ]);
            try {
                $odds = $this->http->getJson($url);
            } catch (Throwable $ex) {
                $this->log->warn('  ' . $ex->getMessage());
                continue;
            }
            $this->trackQuota();
            $rows = $this->normalize($sport, $e, $odds);
            $this->log->info("  {$e['away_team']} @ {$e['home_team']}: " . count($rows) . ' priced lines');
            if (!$dryRun) {
                $total += $writer->write($rows, 'oddsapi', $capturedAt);
            }
        }
        return $total;
    }

    private function trackQuota(): void
    {
        if (isset($this->http->lastHeaders['x-requests-remaining'])) {
            $this->quotaRemaining = (int) $this->http->lastHeaders['x-requests-remaining'];
        }
    }

    /** @return array<string, true> team abbreviations of tracked players */
    private function trackedTeams(string $sport): array
    {
        $stmt = $this->db->prepare('SELECT DISTINCT team FROM players WHERE sport = ? AND is_tracked = 1');
        $stmt->execute([$sport]);
        return array_fill_keys($stmt->fetchAll(PDO::FETCH_COLUMN), true);
    }

    private function updateNextGames(string $sport, array $events, bool $dryRun): void
    {
        if ($dryRun) {
            return;
        }
        $upd = $this->db->prepare(
            'UPDATE players SET next_opponent = ?, next_home = ?, next_game_at = ?
             WHERE sport = ? AND team = ? AND is_tracked = 1 AND (next_game_at IS NULL OR next_game_at < UTC_TIMESTAMP() OR next_game_at > ?)'
        );
        foreach ($events as $e) {
            $home = pp_team_abbr($sport, $e['home_team']);
            $away = pp_team_abbr($sport, $e['away_team']);
            if (!$home || !$away) {
                continue;
            }
            $at = gmdate('Y-m-d H:i:s', strtotime($e['commence_time']));
            $upd->execute([$away, 1, $at, $sport, $home, $at]);
            $upd->execute([$home, 0, $at, $sport, $away, $at]);
        }
    }

    /** Odds API event-odds payload → normalized rows (one per player × market × book). */
    private function normalize(string $sport, array $event, array $odds): array
    {
        $commence = gmdate('Y-m-d H:i:s', strtotime($event['commence_time']));
        $rows = [];
        foreach ($odds['bookmakers'] ?? [] as $bm) {
            $book = self::BOOKS[$bm['key']] ?? null;
            if ($book === null) {
                continue;
            }
            foreach ($bm['markets'] ?? [] as $mk) {
                $market = self::MARKETS[$sport][$mk['key']] ?? null;
                if ($market === null) {
                    continue;
                }
                // Group outcomes by player and line
                $byPlayer = [];
                foreach ($mk['outcomes'] ?? [] as $o) {
                    $player = $o['description'] ?? null;
                    if (!$player || !isset($o['price'])) {
                        continue;
                    }
                    $name = strtolower((string) $o['name']);
                    $point = isset($o['point']) ? (float) $o['point'] : 0.5; // anytime TD has no point
                    $side = in_array($name, ['over', 'yes'], true) ? 'over' : (in_array($name, ['under', 'no'], true) ? 'under' : null);
                    if ($side === null) {
                        continue;
                    }
                    $byPlayer[$player][(string) $point][$side] = (int) $o['price'];
                }
                foreach ($byPlayer as $player => $lines) {
                    // Main line = the one whose over price is closest to even money
                    $best = null;
                    foreach ($lines as $point => $p) {
                        if (!isset($p['over'])) {
                            continue;
                        }
                        if (!isset($p['under'])) {
                            if (!in_array($market, self::YES_NO_MARKETS, true)) {
                                continue;
                            }
                            // Many books only post "Yes" for anytime TD / goalscorer: derive "No" with a standard 5% hold.
                            $p['under'] = pp_prob_to_american(max(0.02, 1 - pp_american_to_prob($p['over']) + 0.05));
                        }
                        $dist = abs(pp_american_to_prob($p['over']) - 0.5);
                        if ($best === null || $dist < $best['dist']) {
                            $best = ['dist' => $dist, 'line' => (float) $point, 'over' => $p['over'], 'under' => $p['under']];
                        }
                    }
                    if ($best) {
                        $rows[] = [
                            'eventId' => (string) $event['id'],
                            'commence' => $commence,
                            'player' => (string) $player,
                            'market' => $market,
                            'book' => $book,
                            'line' => $best['line'],
                            'over' => $best['over'],
                            'under' => $best['under'],
                        ];
                    }
                }
            }
        }
        return $rows;
    }
}

// =============================================================================================
// PropLine adapter — any feed returning PropPulse-normalized props JSON:
//   GET {PROPLINE_BASE}/props?sport=nfl   (header X-API-Key: PROPLINE_API_KEY)
//   { "props": [ { "event_id", "commence_time" (ISO-8601), "player", "market", "book",
//                  "line", "over", "under" }, ... ] }
//   market may be a PropPulse key (rec_yds) or an Odds-API key (player_reception_yds).
// =============================================================================================
final class PropLineSync
{
    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    public function run(string $sport, bool $dryRun): int
    {
        $url = rtrim((string) PROPLINE_BASE, '/') . '/props?' . http_build_query(['sport' => strtolower($sport)]);
        $payload = $this->http->getJson($url, ['X-API-Key: ' . PROPLINE_API_KEY]);
        $map = OddsApiSync::MARKETS[$sport] ?? []; // PropLine may already use PropPulse keys (e.g. UFC sig_strikes)
        $valid = PP_MARKETS[$sport];
        $rows = [];
        foreach ($payload['props'] ?? [] as $p) {
            $market = $map[$p['market'] ?? ''] ?? ($p['market'] ?? '');
            $book = strtolower((string) ($p['book'] ?? ''));
            if (!in_array($market, $valid, true) || !isset(OddsApiSync::BOOKS[$book]) || !isset($p['over'], $p['under'], $p['line'], $p['player'], $p['event_id'])) {
                continue;
            }
            $rows[] = [
                'eventId' => (string) $p['event_id'],
                'commence' => gmdate('Y-m-d H:i:s', strtotime((string) ($p['commence_time'] ?? 'now'))),
                'player' => (string) $p['player'],
                'market' => $market,
                'book' => $book,
                'line' => (float) $p['line'],
                'over' => (int) $p['over'],
                'under' => (int) $p['under'],
            ];
        }
        $this->log->info('  PropLine: ' . count($rows) . " normalized $sport lines");
        if ($dryRun) {
            return 0;
        }
        return (new OddsWriter($this->db, $sport, $this->log))->write($rows, 'propline', gmdate('Y-m-d H:i:s'));
    }
}

// =============================================================================================
// SportsDataIO (https://sportsdata.io) — box scores → player_game_logs
// =============================================================================================
final class SportsDataIoSync
{
    private const NFL_POSITIONS = ['QB', 'RB', 'FB', 'WR', 'TE'];
    /** @var array<string, true> "Y-m-d" dates touched this run (for absence recompute) */
    public array $touchedDates = [];
    public ?int $season = null;

    public function __construct(private PDO $db, private HttpClient $http, private SyncLogger $log)
    {
    }

    private function key(string $sport): string
    {
        return $sport === 'NFL' ? (string) SPORTSDATAIO_NFL_KEY : (string) SPORTSDATAIO_NBA_KEY;
    }

    private function get(string $sport, string $path)
    {
        $base = rtrim((string) SPORTSDATAIO_BASE, '/');
        return $this->http->getJson("$base/$path?" . http_build_query(['key' => $this->key($sport)]));
    }

    public function run(string $sport, bool $dryRun, int $weeksBack = 1): int
    {
        return $sport === 'NFL' ? $this->runNfl($dryRun, $weeksBack) : $this->runNba($dryRun);
    }

    // ---------------------------------------------------------------- NFL
    private function runNfl(bool $dryRun, int $weeksBack): int
    {
        $season = (int) $this->get('NFL', 'nfl/scores/json/CurrentSeason');
        $week = (int) $this->get('NFL', 'nfl/scores/json/LastCompletedWeek');
        $this->season = $season;
        $rows = 0;
        for ($w = max(1, $week - $weeksBack + 1); $w <= $week; $w++) {
            $seasonCode = $season . (string) SPORTSDATAIO_NFL_SEASON_TYPE;
            $scores = $this->get('NFL', "nfl/scores/json/ScoresByWeek/$seasonCode/$w");
            $results = [];
            foreach ($scores as $g) {
                $hs = $g['HomeScore'] ?? null;
                $as = $g['AwayScore'] ?? null;
                if ($hs === null || $as === null) {
                    continue;
                }
                $results[$g['HomeTeam']] = ($hs > $as ? 'W ' : ($hs < $as ? 'L ' : 'T ')) . "$hs-$as";
                $results[$g['AwayTeam']] = ($as > $hs ? 'W ' : ($as < $hs ? 'L ' : 'T ')) . "$as-$hs";
            }
            $stats = $this->get('NFL', "nfl/stats/json/PlayerGameStatsByWeek/$seasonCode/$w");
            $this->log->info("  SportsDataIO NFL $seasonCode week $w: " . count($stats) . ' player rows');
            foreach ($stats as $s) {
                $pos = (string) ($s['Position'] ?? '');
                if (!in_array($pos, self::NFL_POSITIONS, true) || empty($s['Played'])) {
                    continue;
                }
                $pos = $pos === 'FB' ? 'RB' : $pos;
                $team = pp_team_abbr('NFL', (string) $s['Team']) ?? (string) $s['Team'];
                $opp = pp_team_abbr('NFL', (string) $s['Opponent']) ?? (string) $s['Opponent'];
                $date = substr((string) ($s['GameDate'] ?? $s['Day'] ?? $s['Date'] ?? ''), 0, 10);
                if ($date === '') {
                    continue;
                }
                $teamSnaps = (int) ($s['OffensiveTeamSnaps'] ?? 0);
                $snaps = (int) ($s['OffensiveSnapsPlayed'] ?? 0);
                $log = [
                    'season' => $season, 'week' => $w, 'game_date' => $date, 'team' => $team, 'opponent' => $opp, 'position' => $pos,
                    'is_home' => strtoupper((string) ($s['HomeOrAway'] ?? '')) === 'HOME' ? 1 : 0,
                    'result' => $results[$s['Team']] ?? '',
                    'minutes' => null, 'snaps' => $snaps ?: null, 'snap_pct' => $teamSnaps ? (int) round($snaps / $teamSnaps * 100) : null,
                    'pass_yds' => (int) round((float) ($s['PassingYards'] ?? 0)),
                    'pass_tds' => (int) ($s['PassingTouchdowns'] ?? 0),
                    'rush_yds' => (int) round((float) ($s['RushingYards'] ?? 0)),
                    'rec_yds' => (int) round((float) ($s['ReceivingYards'] ?? 0)),
                    'receptions' => (int) ($s['Receptions'] ?? 0),
                    'tds' => (int) ($s['RushingTouchdowns'] ?? 0) + (int) ($s['ReceivingTouchdowns'] ?? 0),
                    'pts' => null, 'reb' => null, 'ast' => null, 'threes' => null,
                ];
                if (!$dryRun) {
                    $pid = $this->upsertPlayer('NFL', (int) $s['PlayerID'], (string) $s['Name'], $team, $pos);
                    $this->upsertLog($pid, 'NFL', $log);
                }
                $this->touchedDates[$date] = true;
                $rows++;
            }
        }
        return $rows;
    }

    // ---------------------------------------------------------------- NBA
    private function runNba(bool $dryRun): int
    {
        $rows = 0;
        $days = max(1, (int) SPORTSDATAIO_NBA_DAYS_BACK);
        for ($d = $days; $d >= 1; $d--) {
            $ts = strtotime("-$d day");
            $sdioDate = strtoupper(date('Y-M-d', $ts)); // e.g. 2026-DEC-13
            $date = date('Y-m-d', $ts);
            $games = $this->get('NBA', "nba/scores/json/GamesByDate/$sdioDate");
            $results = [];
            foreach ($games as $g) {
                $hs = $g['HomeTeamScore'] ?? null;
                $as = $g['AwayTeamScore'] ?? null;
                if ($hs === null || $as === null) {
                    continue;
                }
                $results[$g['HomeTeam']] = ($hs > $as ? 'W ' : 'L ') . "$hs-$as";
                $results[$g['AwayTeam']] = ($as > $hs ? 'W ' : 'L ') . "$as-$hs";
            }
            $stats = $this->get('NBA', "nba/stats/json/PlayerGameStatsByDate/$sdioDate");
            $this->log->info("  SportsDataIO NBA $date: " . count($stats) . ' player rows');
            foreach ($stats as $s) {
                $minutes = (float) ($s['Minutes'] ?? 0) + ((float) ($s['Seconds'] ?? 0)) / 60;
                if ($minutes <= 0) {
                    continue;
                }
                $this->season = (int) ($s['Season'] ?? date('Y'));
                $team = pp_team_abbr('NBA', (string) $s['Team']) ?? (string) $s['Team'];
                $opp = pp_team_abbr('NBA', (string) $s['Opponent']) ?? (string) $s['Opponent'];
                $pos = (string) ($s['Position'] ?? 'SF');
                $pos = ['G' => 'SG', 'F' => 'SF', 'GF' => 'SF', 'FC' => 'PF'][$pos] ?? $pos;
                $log = [
                    'season' => $this->season, 'week' => null, 'game_date' => $date, 'team' => $team, 'opponent' => $opp, 'position' => $pos,
                    'is_home' => strtoupper((string) ($s['HomeOrAway'] ?? '')) === 'HOME' ? 1 : 0,
                    'result' => $results[$s['Team']] ?? '',
                    'minutes' => round($minutes, 1), 'snaps' => null, 'snap_pct' => null,
                    'pass_yds' => null, 'pass_tds' => null, 'rush_yds' => null, 'rec_yds' => null, 'receptions' => null, 'tds' => null,
                    'pts' => (int) round((float) ($s['Points'] ?? 0)),
                    'reb' => (int) round((float) ($s['Rebounds'] ?? 0)),
                    'ast' => (int) round((float) ($s['Assists'] ?? 0)),
                    'threes' => (int) round((float) ($s['ThreePointersMade'] ?? 0)),
                ];
                if (!$dryRun) {
                    $pid = $this->upsertPlayer('NBA', (int) $s['PlayerID'], (string) $s['Name'], $team, $pos);
                    $this->upsertLog($pid, 'NBA', $log);
                }
                $this->touchedDates[$date] = true;
                $rows++;
            }
        }
        return $rows;
    }

    // ---------------------------------------------------------------- persistence
    private function upsertPlayer(string $sport, int $sdioId, string $name, string $team, string $pos): string
    {
        static $cache = [];
        $ck = "$sport:$sdioId";
        $find = $this->db->prepare('SELECT id FROM players WHERE sport = ? AND sdio_player_id = ?');
        $find->execute([$sport, $sdioId]);
        $id = $find->fetchColumn();
        if ($id) {
            if (!isset($cache[$ck])) {
                // Keep team current (trades); tracked players keep their curated position.
                $this->db->prepare('UPDATE players SET team = ?, team_name = ? WHERE id = ?')
                    ->execute([$team, PP_TEAMS[$sport][$team] ?? $team, $id]);
                $cache[$ck] = true;
            }
            return (string) $id;
        }
        $parts = preg_split('/\s+/', trim($name), 2) ?: [$name];
        $id = strtolower($sport) . '-' . $sdioId;
        $this->db->prepare(
            'INSERT INTO players (id, sport, first_name, last_name, full_name, team, team_name, position, sdio_player_id, is_tracked)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)'
        )->execute([$id, $sport, $parts[0], $parts[1] ?? '', $name, $team, PP_TEAMS[$sport][$team] ?? $team, $pos, $sdioId]);
        $cache[$ck] = true;
        return $id;
    }

    private function upsertLog(string $playerId, string $sport, array $l): void
    {
        $cols = ['player_id', 'sport', 'season', 'week', 'game_date', 'team', 'opponent', 'position', 'is_home', 'result', 'minutes', 'snaps', 'snap_pct',
            'pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'pts', 'reb', 'ast', 'threes'];
        $vals = array_merge(['player_id' => $playerId, 'sport' => $sport], $l);
        $updates = implode(', ', array_map(fn ($c) => "$c = VALUES($c)", array_slice($cols, 2))) . ', source = VALUES(source)';
        $sql = 'INSERT INTO player_game_logs (' . implode(', ', $cols) . ', source) VALUES (' . implode(', ', array_fill(0, count($cols), '?')) . ", 'sportsdataio')
                ON DUPLICATE KEY UPDATE $updates";
        $this->db->prepare($sql)->execute(array_map(fn ($c) => $vals[$c], $cols));
    }
}

// =============================================================================================
// Derived data
// =============================================================================================
final class Derivations
{
    public function __construct(private PDO $db, private SyncLogger $log)
    {
    }

    /**
     * Recompute "absences" CSV for tracked players' logs on the given dates. Teammate splits with a
     * teammate_player_id are derived from box scores; other split ids already present are kept
     * (they come from manual entry / injury feeds); wo-keydef mirrors opp_key_def_out.
     */
    public function recomputeAbsences(string $sport, array $dates): int
    {
        if (!$dates) {
            return 0;
        }
        $in = implode(',', array_fill(0, count($dates), '?'));
        $logs = $this->db->prepare(
            "SELECT l.id, l.player_id, l.game_date, l.absences, l.opp_key_def_out
             FROM player_game_logs l JOIN players p ON p.id = l.player_id AND p.is_tracked = 1
             WHERE l.sport = ? AND l.game_date IN ($in)"
        );
        $logs->execute(array_merge([$sport], array_keys($dates)));
        $splitStmt = $this->db->prepare("SELECT split_id, teammate_player_id FROM player_splits WHERE player_id = ? AND kind = 'teammate'");
        $played = $this->db->prepare(
            'SELECT 1 FROM player_game_logs WHERE player_id = ? AND game_date = ? AND (COALESCE(minutes, 0) > 0 OR COALESCE(snaps, 0) > 0) LIMIT 1'
        );
        $upd = $this->db->prepare('UPDATE player_game_logs SET absences = ? WHERE id = ?');
        $n = 0;
        foreach ($logs->fetchAll() as $l) {
            $splitStmt->execute([$l['player_id']]);
            $computable = [];
            $abs = [];
            foreach ($splitStmt->fetchAll() as $s) {
                if (!$s['teammate_player_id']) {
                    continue;
                }
                $computable[] = $s['split_id'];
                $played->execute([$s['teammate_player_id'], $l['game_date']]);
                if (!$played->fetchColumn()) {
                    $abs[] = $s['split_id'];
                }
            }
            foreach (array_filter(explode(',', (string) $l['absences'])) as $existing) {
                if ($existing !== 'wo-keydef' && !in_array($existing, $computable, true)) {
                    $abs[] = $existing;
                }
            }
            if ((int) $l['opp_key_def_out'] === 1) {
                $abs[] = 'wo-keydef';
            }
            $csv = implode(',', array_unique($abs));
            if ($csv !== $l['absences']) {
                $upd->execute([$csv, $l['id']]);
                $n++;
            }
        }
        return $n;
    }

    /**
     * Rank every defense vs. each position for each stat from league-wide logs of a season.
     * rank 1 = fewest allowed per game.
     */
    public function recomputeDefense(string $sport, ?int $season = null): int
    {
        if ($season === null) {
            $s = $this->db->prepare('SELECT MAX(season) FROM player_game_logs WHERE sport = ?');
            $s->execute([$sport]);
            $season = (int) $s->fetchColumn();
            if (!$season) {
                return 0;
            }
        }
        $stats = PP_MARKETS[$sport];
        $exprs = [];
        foreach ($stats as $st) {
            $exprs[] = $st === 'pra'
                ? 'SUM(COALESCE(pts,0) + COALESCE(reb,0) + COALESCE(ast,0)) AS pra'
                : "SUM(COALESCE($st,0)) AS $st";
        }
        $sql = 'SELECT opponent, position, game_date, ' . implode(', ', $exprs) . '
                FROM player_game_logs WHERE sport = ? AND season = ?
                GROUP BY opponent, position, game_date';
        $q = $this->db->prepare($sql);
        $q->execute([$sport, $season]);

        // opponent|position → stat → [sum, games]
        $agg = [];
        foreach ($q->fetchAll() as $r) {
            $k = $r['opponent'] . '|' . $r['position'];
            foreach ($stats as $st) {
                $agg[$k][$st][0] = ($agg[$k][$st][0] ?? 0) + (float) $r[$st];
                $agg[$k][$st][1] = ($agg[$k][$st][1] ?? 0) + 1;
            }
        }
        $byPosStat = [];
        foreach ($agg as $k => $perStat) {
            [$team, $pos] = explode('|', $k);
            // UFC "teams" are opponents (fighters), so any code is accepted there.
            if (PP_TEAMS[$sport] && !isset(PP_TEAMS[$sport][$team])) {
                continue;
            }
            foreach ($perStat as $st => [$sum, $games]) {
                $byPosStat["$pos|$st"][$team] = ['avg' => $sum / max(1, $games), 'games' => $games];
            }
        }
        $ins = $this->db->prepare(
            'INSERT INTO team_defense_rankings (sport, season, team, position, stat, allowed_per_game, games, rank_value)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE allowed_per_game = VALUES(allowed_per_game), games = VALUES(games), rank_value = VALUES(rank_value)'
        );
        $n = 0;
        foreach ($byPosStat as $k => $teams) {
            [$pos, $st] = explode('|', $k);
            uasort($teams, fn ($a, $b) => $a['avg'] <=> $b['avg']);
            $rank = 0;
            foreach ($teams as $team => $v) {
                $rank++;
                $ins->execute([$sport, $season, $team, $pos, $st, round($v['avg'], 2), $v['games'], $rank]);
                $n++;
            }
        }
        $this->log->info("  Defense rankings: $n rows for $sport $season");
        return $n;
    }
}
