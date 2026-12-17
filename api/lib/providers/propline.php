<?php
/**
 * PropLine (https://prop-line.com): production source for player-prop odds.
 *
 * Built from PropLine's official reference (https://prop-line.com/llms-full.txt, Dec 2026):
 *   base      https://api.prop-line.com, every path under /v1/
 *   auth      header  X-API-Key: <key>   (server-side only; never sent to the browser)
 *   endpoint  GET /v1/sports/{sport_key}/odds?markets=a,b&bookmakers=x,y
 *   event     {id, sport_key, home_team, away_team, commence_time (ISO UTC "…Z"), live, completed,
 *              bookmakers: [{key, title, markets: [{key, line_type?, outcomes: [
 *                  {name: "Over"|"Under"|"Yes"|"No"|<player>|"3+ …", description: <player>,
 *                   price: <American int>, point: <float|null>} ]}]}]}
 *   quota     X-Daily-Remaining response header; errors as {"detail": {"error", "message"}}
 *
 * Not documented, so handled defensively: the envelope of the bulk /odds response (a bare array
 * of events is expected; {data|events|odds: [...]} and a single event object are also accepted,
 * anything else throws), and the exact Yes/No naming of anytime-TD / goalscorer markets.
 *
 * What is ingested: main lines only. Milestone rungs ("3+ Strikeouts", point null), alternate
 * lines, suspended outcomes, live and completed events are skipped. When a book quotes several
 * points for the same player without a line_type, the most balanced over/under pair is kept.
 * For Yes/No markets a missing "No" is derived with a 5% hold — the same rule the Odds API sync
 * uses — and a book that quotes neither side is skipped.
 */
declare(strict_types=1);

require_once __DIR__ . '/provider.php';

final class PropLineProvider implements OddsProvider
{
    /** PropPulse sport → PropLine sport_key */
    public const SPORTS = [
        'NFL' => 'football_nfl',
        'NBA' => 'basketball_nba',
        'MLB' => 'baseball_mlb',
        'NHL' => 'hockey_nhl',
        'EPL' => 'soccer_epl',
        'UFC' => 'mma_ufc',
    ];

    /** PropLine market key → PropPulse StatKey, per sport (verbatim keys from PropLine's market lists) */
    public const MARKETS = [
        'NFL' => [
            'player_pass_yds' => 'pass_yds',
            'player_pass_tds' => 'pass_tds',
            'player_rush_yds' => 'rush_yds',
            'player_reception_yds' => 'rec_yds',
            'player_receptions' => 'receptions',
            'player_anytime_td' => 'tds',
            'player_rush_reception_yds' => 'rush_rec_yds',   // combo, documented in llms-full.txt
            'player_pass_rush_yds' => 'pass_rush_yds',       // combo, documented in llms-full.txt
        ],
        'NBA' => [
            'player_points' => 'pts',
            'player_rebounds' => 'reb',
            'player_assists' => 'ast',
            'player_threes' => 'threes',
            'player_points_rebounds_assists' => 'pra',
            'player_points_rebounds' => 'pts_reb',
            'player_points_assists' => 'pts_ast',
            'player_rebounds_assists' => 'reb_ast',
            'player_steals' => 'stl',
            'player_blocks' => 'blk',
            'player_blocks_steals' => 'stocks',
            'player_turnovers' => 'tov',
            'player_double_double' => 'dbl_dbl',
            'player_triple_double' => 'trp_dbl',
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
        // PropLine lists no player-level shots / shots-on-target markets for soccer.
        'EPL' => [
            'anytime_goal_scorer' => 'goals',
        ],
        'UFC' => [
            'player_significant_strikes' => 'sig_strikes',
            'player_takedowns' => 'takedowns',
        ],
    ];

    /** PropLine bookmaker key → PropPulse BookKey (verbatim keys from PropLine's bookmaker table) */
    public const BOOKS = [
        'fanduel' => 'fanduel',
        'draftkings' => 'draftkings',
        'betmgm' => 'betmgm',
        'fanatics' => 'fanatics',
        'caesars' => 'caesars',
        'bet365' => 'bet365',
        'pinnacle' => 'pinnacle',
    ];

    /** Single-outcome markets: one Yes price per player, line fixed at 0.5. */
    private const YES_NO_MARKETS = ['tds', 'goals', 'dbl_dbl', 'trp_dbl'];

    /** Game-line markets per sport (PropLine keys; UFC fights have a moneyline only). */
    public const GAME_MARKETS = [
        'NFL' => ['h2h', 'spreads', 'totals'],
        'NBA' => ['h2h', 'spreads', 'totals'],
        'MLB' => ['h2h', 'spreads', 'totals'],
        'NHL' => ['h2h', 'spreads', 'totals'],
        'EPL' => ['h2h', 'spreads', 'totals'],
        'UFC' => ['h2h'],
    ];

    public ?int $quotaRemaining = null;

    /** @var array{events: array<int, array<string, mixed>>, lines: array<int, array<string, mixed>>} */
    private array $games = ['events' => [], 'lines' => []];

    /** @var array<int, array{home_team:string, away_team:string, commence_time:string}> */
    private array $events = [];

    public function __construct(private HttpClient $http, private SyncLogger $log)
    {
    }

    public function key(): string
    {
        return 'propline';
    }

    public function notReadyReason(): ?string
    {
        if (PROPLINE_API_KEY === '') {
            return 'PROPLINE_API_KEY not set';
        }
        if (PROPLINE_BASE === '') {
            return 'PROPLINE_BASE not set';
        }
        return null;
    }

    public function fetchQuotes(string $sport): array
    {
        $reason = $this->notReadyReason();
        if ($reason !== null) {
            throw new ProviderNotReady($reason);
        }
        if (!isset(self::SPORTS[$sport])) {
            return [];
        }
        $url = rtrim((string) PROPLINE_BASE, '/') . '/v1/sports/' . self::SPORTS[$sport] . '/odds?' . http_build_query([
            // Game lines ride along in the same request (no extra quota): moneyline, spread, total.
            'markets' => implode(',', array_merge(array_keys(self::MARKETS[$sport]), self::GAME_MARKETS[$sport] ?? [])),
            'bookmakers' => implode(',', array_keys(self::BOOKS)),
        ]);
        $json = $this->http->getJson($url, ['X-API-Key: ' . PROPLINE_API_KEY]);
        $remaining = $this->http->lastHeaders['x-daily-remaining'] ?? null;
        $this->quotaRemaining = is_numeric($remaining) ? (int) $remaining : null;

        $quotes = self::parse($sport, $json);
        $this->events = self::upcoming($json);
        $this->games = self::gameLines($sport, $json);
        // Keep only the normalized data needed by the sync pipeline, not the full upstream
        // event/bookmaker/outcome tree, while database writes and game-log work continue.
        unset($json);
        $this->log->info('  PropLine: ' . count($quotes) . " normalized $sport quotes"
            . ($this->quotaRemaining !== null ? " · {$this->quotaRemaining} requests left today" : ''));
        return $quotes;
    }

    /**
     * Turn a decoded /odds response into normalized quotes. Public and static so it can be
     * tested against recorded fixtures without network access.
     *
     * @return array<int, array{eventId:string, commence:string, player:string, market:string, book:string, line:float, over:int, under:int}>
     */
    public static function parse(string $sport, mixed $json): array
    {
        $quotes = [];
        foreach (self::events($json) as $ev) {
            if (!is_array($ev) || !isset($ev['id'], $ev['commence_time']) || !is_array($ev['bookmakers'] ?? null)) {
                throw new RuntimeException('PropLine: event without id / commence_time / bookmakers — response shape changed?');
            }
            if (($ev['live'] ?? false) === true || ($ev['completed'] ?? false) === true) {
                continue;
            }
            $ts = strtotime((string) $ev['commence_time']);
            if ($ts === false) {
                continue;
            }
            $eventId = (string) $ev['id'];
            $commence = gmdate('Y-m-d H:i:s', $ts);

            foreach ($ev['bookmakers'] as $bm) {
                $book = self::BOOKS[$bm['key'] ?? ''] ?? null;
                if ($book === null || !is_array($bm['markets'] ?? null)) {
                    continue;
                }
                foreach ($bm['markets'] as $mk) {
                    $market = self::MARKETS[$sport][$mk['key'] ?? ''] ?? null;
                    // Full-game props only: a period market (`period` "q1", "h1", …) is a different bet.
                    if ($market === null || !is_array($mk['outcomes'] ?? null) || !empty($mk['period'])) {
                        continue;
                    }
                    if (isset($mk['line_type']) && $mk['line_type'] !== 'main') {
                        continue;
                    }
                    foreach (self::pairs($market, $mk['outcomes']) as $pair) {
                        $quotes[] = [
                            'eventId' => $eventId,
                            'commence' => $commence,
                            'player' => $pair['player'],
                            'market' => $market,
                            'book' => $book,
                            'line' => $pair['line'],
                            'over' => $pair['over'],
                            'under' => $pair['under'],
                            'plId' => $pair['plId'],      // PropLine's stable player id, e.g. "nba:1641709" (may be null)
                            'plTeam' => self::eventTeam($sport, $pair['plTeam'], $ev),  // full team name when known
                        ];
                    }
                }
            }
        }
        return $quotes;
    }

    /**
     * PropLine sometimes names a player's team by city only ("Colorado" for the Colorado Avalanche,
     * seen on NHL props). Resolve it against the two teams of the event.
     */
    private static function eventTeam(string $sport, ?string $team, array $ev): ?string
    {
        if ($team === null || pp_team_abbr($sport, $team) !== null) {
            return $team;
        }
        foreach ([$ev['home_team'] ?? null, $ev['away_team'] ?? null] as $full) {
            if (is_string($full) && (strcasecmp($full, $team) === 0 || stripos($full, $team . ' ') === 0)) {
                return $full;
            }
        }
        return $team;
    }

    public function upcomingEvents(): array
    {
        return $this->events;
    }

    /** Game lines from the last fetchQuotes() (see gameLines()). */
    public function games(): array
    {
        return $this->games;
    }

    /**
     * Moneyline / spread / total per book for every game not yet started. Public and static for tests.
     * A spread or total quoted at several points by one book keeps its most balanced pair (its main
     * line); alternate line_types are skipped. Live and completed events are skipped (their last
     * pre-game lines stay stored as the closing line).
     *
     * @return array{events: array<int, array{id:string, home:string, away:string, commence:string}>,
     *               lines: array<int, array{eventId:string, book:string, market:string, side:string, point:?float, price:int}>}
     */
    public static function gameLines(string $sport, mixed $json): array
    {
        $out = ['events' => [], 'lines' => []];
        $want = self::GAME_MARKETS[$sport] ?? [];
        foreach (self::events($json) as $ev) {
            if (!is_array($ev) || !isset($ev['id'], $ev['commence_time'], $ev['home_team'], $ev['away_team'])
                || ($ev['live'] ?? false) === true || ($ev['completed'] ?? false) === true) {
                continue;
            }
            $ts = strtotime((string) $ev['commence_time']);
            if ($ts === false) {
                continue;
            }
            $id = (string) $ev['id'];
            $home = (string) $ev['home_team'];
            $away = (string) $ev['away_team'];
            $out['events'][] = ['id' => $id, 'home' => $home, 'away' => $away, 'commence' => gmdate('Y-m-d H:i:s', $ts)];
            foreach ((array) ($ev['bookmakers'] ?? []) as $bm) {
                $book = self::BOOKS[$bm['key'] ?? ''] ?? null;
                if ($book === null || !is_array($bm['markets'] ?? null)) {
                    continue;
                }
                foreach ($bm['markets'] as $mk) {
                    $key = (string) ($mk['key'] ?? '');
                    // A team total shares key "totals" with the game total; PropLine names the team in the
                    // market's `team` field (null on the game total). Period lines carry `period`.
                    if (!in_array($key, $want, true) || !is_array($mk['outcomes'] ?? null) || (isset($mk['line_type']) && $mk['line_type'] !== 'main')
                        || !empty($mk['team']) || !empty($mk['period'])) {
                        continue;
                    }
                    // side => point => price
                    $by = [];
                    foreach ($mk['outcomes'] as $o) {
                        if (!is_array($o) || !is_numeric($o['price'] ?? null)) {
                            continue;
                        }
                        $name = (string) ($o['name'] ?? '');
                        $side = $key === 'totals'
                            ? (strcasecmp($name, 'Over') === 0 ? 'over' : (strcasecmp($name, 'Under') === 0 ? 'under' : null))
                            : (in_array($o['side'] ?? null, ['home', 'away', 'draw'], true) ? $o['side']
                                : (strcasecmp($name, $home) === 0 ? 'home' : (strcasecmp($name, $away) === 0 ? 'away' : (strcasecmp($name, 'Draw') === 0 ? 'draw' : null))));
                        if ($side === null) {
                            continue;
                        }
                        $point = $key === 'h2h' ? null : (is_numeric($o['point'] ?? null) ? (float) $o['point'] : null);
                        if ($key !== 'h2h' && $point === null) {
                            continue;
                        }
                        $by[$side][$point === null ? 'ml' : self::pk($point)] = (int) $o['price'];
                    }
                    foreach (self::mainLine($key, $by) as $side => [$point, $price]) {
                        $out['lines'][] = ['eventId' => $id, 'book' => $book, 'market' => $key, 'side' => $side, 'point' => $point, 'price' => $price];
                    }
                }
            }
        }
        return $out;
    }

    /**
     * One price per side. h2h: as quoted. Spreads: home at P pairs with away at -P; totals: over and
     * under at the same P; of several pairs the one closest to even money is the main line.
     *
     * @param array<string, array<string, int>> $by side => point|"ml" => price
     * @return array<string, array{0:?float, 1:int}>
     */
    private static function mainLine(string $key, array $by): array
    {
        if ($key === 'h2h') {
            $out = [];
            foreach ($by as $side => $pts) {
                $out[$side] = [null, (int) reset($pts)];
            }
            return isset($out['home'], $out['away']) ? $out : [];
        }
        [$a, $b] = $key === 'totals' ? ['over', 'under'] : ['home', 'away'];
        $best = null;
        foreach ($by[$a] ?? [] as $pt => $pa) {
            $other = self::pk($key === 'totals' ? (float) $pt : -(float) $pt);
            $pb = $by[$b][$other] ?? null;
            if ($pb === null) {
                continue;
            }
            $gap = abs(self::implied($pa) - self::implied($pb));
            if ($best === null || $gap < $best[0]) {
                $best = [$gap, (float) $pt, $pa, (float) $other, $pb];
            }
        }
        return $best === null ? [] : [$a => [$best[1], $best[2]], $b => [$best[3], $best[4]]];
    }

    /** Point as an array key ("-3.5", "0.0": never "-0"). */
    private static function pk(float $p): string
    {
        return sprintf('%.1f', $p == 0.0 ? 0.0 : $p);
    }

    private static function implied(int $american): float
    {
        return $american < 0 ? -$american / (-$american + 100) : 100 / ($american + 100);
    }

    /** @return array<int, array{home_team:string, away_team:string, commence_time:string, id:?string}> */
    public static function upcoming(mixed $json): array
    {
        $out = [];
        foreach (self::events($json) as $ev) {
            if (!is_array($ev) || ($ev['live'] ?? false) === true || ($ev['completed'] ?? false) === true) {
                continue;
            }
            if (is_string($ev['home_team'] ?? null) && is_string($ev['away_team'] ?? null) && is_string($ev['commence_time'] ?? null)) {
                $out[] = ['home_team' => $ev['home_team'], 'away_team' => $ev['away_team'], 'commence_time' => $ev['commence_time'],
                    'id' => isset($ev['id']) && is_scalar($ev['id']) ? (string) $ev['id'] : null];
            }
        }
        return $out;
    }

    /** array_is_list() for PHP 8.0 */
    private static function isList(array $a): bool
    {
        return $a === [] || array_keys($a) === range(0, count($a) - 1);
    }

    /** @return array<int, mixed> */
    private static function events(mixed $json): array
    {
        if (is_array($json) && self::isList($json)) {
            return $json;
        }
        if (is_array($json)) {
            foreach (['data', 'events', 'odds'] as $k) {
                if (isset($json[$k]) && is_array($json[$k]) && self::isList($json[$k])) {
                    return $json[$k];
                }
            }
            if (isset($json['bookmakers'])) {
                return [$json];
            }
            throw new RuntimeException('PropLine: unexpected /odds response (keys: ' . implode(', ', array_slice(array_keys($json), 0, 8)) . ')');
        }
        throw new RuntimeException('PropLine: /odds response is not JSON object/array');
    }

    /**
     * One main over/under pair per player for one book + market.
     *
     * @param array<int, mixed> $outcomes
     * @return array<int, array{player:string, line:float, over:int, under:int, plId:?string, plTeam:?string}>
     */
    private static function pairs(string $market, array $outcomes): array
    {
        $yesNo = in_array($market, self::YES_NO_MARKETS, true);
        /** @var array<string, array<string, array{over?:int, under?:int}>> $byIdentity identity → point → sides */
        $byIdentity = [];
        $meta = [];
        foreach ($outcomes as $o) {
            if (!is_array($o) || !empty($o['suspended_at']) || !is_numeric($o['price'] ?? null)) {
                continue;
            }
            $name = trim((string) ($o['name'] ?? ''));
            $player = trim((string) ($o['description'] ?? ''));
            $price = (int) $o['price'];
            $point = $o['point'] ?? null;
            if ($price === 0 || preg_match('/^\d+\+/', $name)) {
                continue; // milestone rung ("3+ Total Bases")
            }
            $lower = strtolower($name);
            if ($yesNo) {
                if ($player === '') {
                    $player = $name; // YES-only list: the player is the outcome name
                }
                $side = match ($lower) {
                    'yes', 'over' => 'over',
                    'no', 'under' => 'under',
                    default => strcasecmp($name, $player) === 0 ? 'over' : null,
                };
                $pointKey = '0.5';
            } else {
                $side = match ($lower) {
                    'over' => 'over',
                    'under' => 'under',
                    default => null,
                };
                if (!is_numeric($point)) {
                    continue;
                }
                $pointKey = (string) (float) $point;
            }
            if ($side === null || $player === '') {
                continue;
            }
            // Names are display labels, not unique player identifiers. Prefer PropLine's stable
            // player id; when it is absent, include the team in the fallback identity so same-name
            // players on opposing teams cannot have their prices combined.
            $plId = is_string($o['player_id'] ?? null) && $o['player_id'] !== '' ? $o['player_id'] : null;
            $plTeam = is_string($o['player_team'] ?? null) && $o['player_team'] !== '' ? $o['player_team'] : null;
            $identity = $plId !== null
                ? 'id:' . $plId
                : 'name:' . pp_normalize_name($player) . '|team:' . pp_normalize_name($plTeam ?? '');
            $byIdentity[$identity][$pointKey][$side] = $price;
            $meta[$identity]['player'] = $player;
            $meta[$identity]['plId'] ??= $plId;
            $meta[$identity]['plTeam'] ??= $plTeam;
        }

        $out = [];
        foreach ($byIdentity as $identity => $points) {
            $best = null;
            foreach ($points as $pointKey => $sides) {
                if (!isset($sides['over'])) {
                    continue;
                }
                if (!isset($sides['under'])) {
                    if (!$yesNo) {
                        continue;
                    }
                    $sides['under'] = pp_prob_to_american(max(0.02, 1 - pp_american_to_prob($sides['over']) + 0.05));
                }
                $gap = abs(pp_american_to_prob($sides['over']) - pp_american_to_prob($sides['under']));
                if ($best === null || $gap < $best['gap']) {
                    $best = ['line' => (float) $pointKey, 'over' => $sides['over'], 'under' => $sides['under'], 'gap' => $gap];
                }
            }
            if ($best !== null) {
                unset($best['gap']);
                $out[] = $best + [
                    'player' => $meta[$identity]['player'],
                    'plId' => $meta[$identity]['plId'] ?? null,
                    'plTeam' => $meta[$identity]['plTeam'] ?? null,
                ];
            }
        }
        return $out;
    }
}
