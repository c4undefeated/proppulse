<?php
/**
 * Data reliability: catches missing or stale data before it turns into misleading analytics.
 *
 * - pp_quote_filter() runs on every prop the API serves: a book's quote that has stopped
 *   refreshing (the book pulled the prop) or carries an impossible price is dropped, so it can
 *   never be the "best price", move the consensus line or feed Edge Score / EV.
 * - DataQuality::audit() checks the synced data as a whole: stale or missing odds, missing
 *   prices, props without a known game, players listed against a game their team is not in,
 *   missing box scores, failing / stuck / overdue syncs and PropLine quota. The owner panel shows
 *   every issue with examples; /api/status.php publishes the codes and counts, so the app can say
 *   which leagues' numbers are not trustworthy right now.
 */
declare(strict_types=1);

/** American odds a sportsbook can actually post (|odds| ≥ 100, within the parser's bounds). */
function pp_valid_american(mixed $odds): bool
{
    return is_numeric($odds) && abs((int) $odds) >= 100 && abs((int) $odds) <= 100000;
}

/**
 * Keep only the quotes that are trustworthy for one prop (all books, same event).
 * A quote captured more than $staleMinutes before the prop's freshest quote is a book that
 * stopped listing it ("pulled"); a quote with an impossible price is invalid. Both are dropped.
 *
 * @param array<int, array{book: string, captured_at: string, over: mixed, under: mixed}> $quotes
 * @return array{kept: array<int, array>, pulled: string[], invalid: string[]}
 */
function pp_quote_filter(array $quotes, int $staleMinutes): array
{
    $kept = $pulled = $invalid = [];
    $valid = [];
    foreach ($quotes as $q) {
        if (!pp_valid_american($q['over']) || !pp_valid_american($q['under'])) {
            $invalid[] = (string) $q['book'];
            continue;
        }
        $valid[] = $q;
    }
    if (!$valid) {
        return ['kept' => [], 'pulled' => [], 'invalid' => $invalid];
    }
    $freshest = max(array_map(fn ($q) => strtotime($q['captured_at'] . ' UTC'), $valid));
    foreach ($valid as $q) {
        if ($freshest - strtotime($q['captured_at'] . ' UTC') > $staleMinutes * 60) {
            $pulled[] = (string) $q['book'];
        } else {
            $kept[] = $q;
        }
    }
    return ['kept' => $kept, 'pulled' => $pulled, 'invalid' => $invalid];
}

final class DataQuality
{
    public const SEVERITY_ORDER = ['error' => 3, 'warn' => 2, 'info' => 1];

    private array $issues = [];

    public function __construct(private PDO $db)
    {
    }

    /**
     * @return array{checkedAt: string, level: string, issues: array<int, array{code: string, severity: string, sport: ?string, count: int, title: string, detail: string, examples: string[]}>}
     */
    public function audit(): array
    {
        $this->issues = [];
        $stale = (int) ODDS_STALE_MINUTES;
        $this->odds($stale);
        $this->prices($stale);
        $this->events();
        $this->teams();
        $this->logs();
        $this->syncs();
        $this->quota();
        usort($this->issues, fn ($a, $b) => self::SEVERITY_ORDER[$b['severity']] <=> self::SEVERITY_ORDER[$a['severity']] ?: strcmp((string) $a['sport'], (string) $b['sport']));
        $level = 'ok';
        foreach ($this->issues as $i) {
            if ($i['severity'] === 'error') {
                $level = 'error';
                break;
            }
            if ($i['severity'] === 'warn') {
                $level = 'warn';
            }
        }
        return ['checkedAt' => gmdate('Y-m-d\TH:i:s\Z'), 'level' => $level, 'issues' => $this->issues];
    }

    /** Public summary: codes, counts and titles only (no player names, no sync messages). */
    public static function publicSummary(array $audit): array
    {
        return [
            'checkedAt' => $audit['checkedAt'],
            'level' => $audit['level'],
            'issues' => array_values(array_map(
                fn ($i) => ['code' => $i['code'], 'severity' => $i['severity'], 'sport' => $i['sport'], 'count' => $i['count'], 'title' => $i['title']],
                array_filter($audit['issues'], fn ($i) => $i['severity'] !== 'info')
            )),
        ];
    }

    private function add(string $code, string $severity, ?string $sport, int $count, string $title, string $detail, array $examples = []): void
    {
        $this->issues[] = ['code' => $code, 'severity' => $severity, 'sport' => $sport, 'count' => $count, 'title' => $title, 'detail' => $detail, 'examples' => array_slice($examples, 0, 8)];
    }

    private function rows(string $sql, array $params = []): array
    {
        $q = $this->db->prepare($sql);
        $q->execute($params);
        return $q->fetchAll(PDO::FETCH_ASSOC);
    }

    /** Upcoming props whose prices have stopped updating, per league and per prop. */
    private function odds(int $stale): void
    {
        $cut = gmdate('Y-m-d H:i:s', time() - $stale * 60);
        foreach ($this->rows(
            "SELECT p.sport, MAX(c.captured_at) AS latest, COUNT(DISTINCT c.player_id, c.market) AS props
             FROM prop_odds_current c JOIN players p ON p.id = c.player_id AND p.is_tracked = 1
             WHERE c.commence_time > UTC_TIMESTAMP() GROUP BY p.sport"
        ) as $r) {
            if ($r['latest'] < $cut) {
                $this->add('odds_stale', 'error', $r['sport'], (int) $r['props'], 'Odds feed stale',
                    "No {$r['sport']} price has been captured since {$r['latest']} UTC (over {$stale} min) although games are upcoming. Hit rates still show; prices, Edge and EV are out of date.");
            }
        }
        $props = $this->rows(
            "SELECT p.sport, p.full_name, t.market, t.latest
             FROM (SELECT player_id, market, event_id, MAX(captured_at) AS latest FROM prop_odds_current
                   WHERE commence_time > UTC_TIMESTAMP() GROUP BY player_id, market, event_id) t
             JOIN players p ON p.id = t.player_id AND p.is_tracked = 1
             WHERE t.latest < ? ORDER BY t.latest",
            [$cut]
        );
        foreach ($this->bySport($props) as $sport => $list) {
            $this->add('props_stale', 'warn', $sport, count($list), 'Props with stale prices',
                "Upcoming props whose newest price is older than {$stale} min. They are marked stale and left out of Edge and EV rankings.",
                array_map(fn ($r) => "{$r['full_name']} {$r['market']} (last {$r['latest']} UTC)", $list));
        }
    }

    /** Book quotes that are impossible or were pulled, and props without a sharp (no-vig) price. */
    private function prices(int $stale): void
    {
        foreach ($this->rows(
            "SELECT p.sport, COUNT(*) AS n FROM prop_odds_current c JOIN players p ON p.id = c.player_id
             WHERE c.commence_time > UTC_TIMESTAMP() AND (ABS(c.over_odds) < 100 OR ABS(c.under_odds) < 100) GROUP BY p.sport"
        ) as $r) {
            $this->add('invalid_prices', 'warn', $r['sport'], (int) $r['n'], 'Missing or invalid prices',
                'Book quotes with a missing side or an impossible price (|odds| < 100). They are dropped before any calculation.');
        }
        foreach ($this->rows(
            "SELECT p.sport, COUNT(*) AS n FROM prop_odds_current c
             JOIN (SELECT player_id, market, event_id, MAX(captured_at) AS latest FROM prop_odds_current
                   WHERE commence_time > UTC_TIMESTAMP() GROUP BY player_id, market, event_id) t
               ON t.player_id = c.player_id AND t.market = c.market AND t.event_id = c.event_id
             JOIN players p ON p.id = c.player_id
             WHERE c.captured_at < t.latest - INTERVAL ? MINUTE GROUP BY p.sport",
            [$stale]
        ) as $r) {
            $this->add('book_quotes_pulled', 'info', $r['sport'], (int) $r['n'], 'Book quotes no longer refreshed',
                "A book stopped listing these props (its quote is over {$stale} min older than the other books'). The old price is not used for best price, consensus line, Edge or EV.");
        }
        foreach ($this->rows(
            "SELECT p.sport, COUNT(*) AS n FROM (
                SELECT player_id, market, event_id, MAX(book = 'pinnacle') AS sharp FROM prop_odds_current
                WHERE commence_time > UTC_TIMESTAMP() GROUP BY player_id, market, event_id) t
             JOIN players p ON p.id = t.player_id AND p.is_tracked = 1 WHERE t.sharp = 0 GROUP BY p.sport"
        ) as $r) {
            $this->add('no_sharp_price', 'info', $r['sport'], (int) $r['n'], 'Props without a Pinnacle price',
                'No no-vig fair price for these props: they get no EV, and the slip anchors on the bet price\'s implied probability.');
        }
    }

    /** Props whose game is unknown, and leagues with props but no upcoming games listed. */
    private function events(): void
    {
        $rows = $this->rows(
            "SELECT p.sport, p.full_name, c.event_id, MIN(c.commence_time) AS at FROM prop_odds_current c
             JOIN players p ON p.id = c.player_id AND p.is_tracked = 1
             LEFT JOIN games g ON g.sport = p.sport AND g.event_id = c.event_id
             WHERE c.commence_time > UTC_TIMESTAMP() AND g.event_id IS NULL AND p.sport <> 'UFC'
             GROUP BY p.sport, p.full_name, c.event_id"
        );
        foreach ($this->bySport($rows) as $sport => $list) {
            $events = count(array_unique(array_column($list, 'event_id')));
            $this->add('props_without_game', 'warn', $sport, $events, 'Upcoming events missing from the schedule',
                'Props are priced for these events but the game list (from the same odds feed) does not have them, so the opponent and team cannot be cross-checked.',
                array_map(fn ($r) => "event {$r['event_id']} ({$r['full_name']}, {$r['at']} UTC)", $list));
        }
        foreach ($this->rows(
            "SELECT p.sport FROM prop_odds_current c JOIN players p ON p.id = c.player_id
             WHERE c.commence_time > UTC_TIMESTAMP() - INTERVAL 3 DAY GROUP BY p.sport
             HAVING SUM(c.commence_time > UTC_TIMESTAMP()) = 0"
        ) as $r) {
            $this->add('no_upcoming_events', 'info', $r['sport'], 0, 'No upcoming events',
                "{$r['sport']} had props in the last 3 days but none are listed for upcoming games (off day, or the feed has not posted them yet).");
        }
    }

    /** Players priced for a game their (canonical) team is not playing in; logs under another team. */
    private function teams(): void
    {
        $rows = $this->rows(
            "SELECT DISTINCT p.sport, p.full_name, p.team, g.home_abbr, g.away_abbr FROM prop_odds_current c
             JOIN players p ON p.id = c.player_id AND p.is_tracked = 1
             JOIN games g ON g.sport = p.sport AND g.event_id = c.event_id
             WHERE c.commence_time > UTC_TIMESTAMP() AND p.sport <> 'UFC' AND p.team <> '' AND g.home_abbr <> '' AND g.away_abbr <> ''
               AND p.team NOT IN (g.home_abbr, g.away_abbr)"
        );
        foreach ($this->bySport($rows) as $sport => $list) {
            $this->add('team_mismatch', 'warn', $sport, count($list), 'Player listed against the wrong game',
                'The player\'s team is not one of the two teams of the game his prop is priced for (a trade, or a wrong player match). These props are flagged and left out of Edge and EV rankings.',
                array_map(fn ($r) => "{$r['full_name']} ({$r['team']}) in {$r['away_abbr']} @ {$r['home_abbr']}", $list));
        }
        $rows = $this->rows(
            "SELECT p.sport, p.full_name, p.team, l.team AS log_team, l.game_date FROM players p
             JOIN (SELECT player_id, MAX(game_date) AS d FROM player_game_logs GROUP BY player_id) last ON last.player_id = p.id
             JOIN player_game_logs l ON l.player_id = p.id AND l.game_date = last.d
             WHERE p.is_tracked = 1 AND p.sport <> 'UFC' AND l.team <> '' AND p.team <> '' AND l.team <> p.team
               AND p.id IN (SELECT DISTINCT player_id FROM prop_odds_current WHERE commence_time > UTC_TIMESTAMP())"
        );
        foreach ($this->bySport($rows) as $sport => $list) {
            $this->add('log_team_differs', 'info', $sport, count($list), 'Latest game log under another team',
                'The player\'s most recent box score is for a different team than his current one (usually a trade): his history mixes two teams.',
                array_map(fn ($r) => "{$r['full_name']}: now {$r['team']}, last log {$r['log_team']} on {$r['game_date']}", $list));
        }
    }

    /** Priced players with no box scores, or whose team played after their latest box score. */
    private function logs(): void
    {
        $rows = $this->rows(
            "SELECT p.sport, p.full_name FROM players p
             WHERE p.is_tracked = 1 AND p.id IN (SELECT DISTINCT player_id FROM prop_odds_current WHERE commence_time > UTC_TIMESTAMP())
               AND NOT EXISTS (SELECT 1 FROM player_game_logs l WHERE l.player_id = p.id)"
        );
        foreach ($this->bySport($rows) as $sport => $list) {
            $this->add('no_game_logs', 'warn', $sport, count($list), 'Priced players with no game logs',
                'These players have upcoming props but no box scores yet: they show no hit rate and no Edge Score until logs sync.',
                array_column($list, 'full_name'));
        }
        // The player's team finished a game (2+ days after his last box score) that has no box score for him.
        $rows = $this->rows(
            "SELECT p.sport, p.full_name, p.team, last.d AS last_log, MAX(DATE(g.commence_time)) AS team_played
             FROM players p
             JOIN (SELECT player_id, MAX(game_date) AS d FROM player_game_logs GROUP BY player_id) last ON last.player_id = p.id
             JOIN games g ON g.sport = p.sport AND g.status = 'final' AND p.team IN (g.home_abbr, g.away_abbr)
               AND g.commence_time > UTC_TIMESTAMP() - INTERVAL 10 DAY AND g.commence_time < UTC_TIMESTAMP() - INTERVAL 12 HOUR
             WHERE p.is_tracked = 1 AND p.sport <> 'UFC' AND p.team <> ''
               AND p.id IN (SELECT DISTINCT player_id FROM prop_odds_current WHERE commence_time > UTC_TIMESTAMP())
             GROUP BY p.sport, p.full_name, p.team, last.d
             HAVING team_played > last.d + INTERVAL 1 DAY"
        );
        foreach ($this->bySport($rows) as $sport => $list) {
            $this->add('missing_recent_logs', 'warn', $sport, count($list), 'Recent box scores missing',
                'The player\'s team has finished a game since his latest box score. Either he did not play, or the box score has not synced: L5 / L10 may be missing his latest game.',
                array_map(fn ($r) => "{$r['full_name']} ({$r['team']}): last log {$r['last_log']}, team played {$r['team_played']}", $list));
        }
    }

    /** Failed, stuck and overdue sync runs. */
    private function syncs(): void
    {
        $last = $this->rows(
            "SELECT s.provider, s.sport, s.status, s.started_at, s.finished_at, s.message FROM sync_runs s
             JOIN (SELECT provider, sport, MAX(id) AS id FROM sync_runs WHERE started_at > UTC_TIMESTAMP() - INTERVAL 7 DAY GROUP BY provider, sport) m ON m.id = s.id"
        );
        foreach ($last as $r) {
            if ($r['status'] === 'error') {
                $this->add('sync_error', 'error', $r['sport'], 1, 'Last sync failed',
                    "{$r['provider']} · {$r['sport']} failed at " . ($r['finished_at'] ?? $r['started_at']) . ' UTC: ' . mb_substr((string) $r['message'], 0, 200));
            } elseif ($r['status'] === 'partial') {
                $this->add('sync_partial', 'warn', $r['sport'], 1, 'Last sync incomplete',
                    "{$r['provider']} · {$r['sport']} finished partially at " . ($r['finished_at'] ?? $r['started_at']) . ' UTC: ' . mb_substr((string) $r['message'], 0, 200));
            } elseif ($r['status'] === 'running' && strtotime($r['started_at'] . ' UTC') < time() - 30 * 60) {
                $this->add('sync_stuck', 'error', $r['sport'], 1, 'Sync never finished',
                    "{$r['provider']} · {$r['sport']} started at {$r['started_at']} UTC and never recorded a result (timed out or crashed).");
            }
        }
        $fails = $this->rows("SELECT provider, sport, COUNT(*) AS n FROM sync_runs WHERE status = 'error' AND started_at > UTC_TIMESTAMP() - INTERVAL 24 HOUR GROUP BY provider, sport HAVING n >= 3");
        foreach ($fails as $r) {
            $this->add('sync_failures_24h', 'warn', $r['sport'], (int) $r['n'], 'Repeated sync failures',
                "{$r['provider']} · {$r['sport']} failed {$r['n']} times in the last 24 h.");
        }
        // Leagues with upcoming props whose odds sync has not succeeded recently.
        $okAt = [];
        foreach ($this->rows("SELECT sport, MAX(finished_at) AS at FROM sync_runs WHERE provider IN ('propline','oddsapi') AND status IN ('ok','partial') GROUP BY sport") as $r) {
            $okAt[$r['sport']] = $r['at'];
        }
        foreach ($this->rows("SELECT DISTINCT p.sport FROM prop_odds_current c JOIN players p ON p.id = c.player_id WHERE c.commence_time > UTC_TIMESTAMP()") as $r) {
            $at = $okAt[$r['sport']] ?? null;
            $limit = max(60, 2 * (int) PROPLINE_IDLE_MINUTES);
            if ($at === null || strtotime($at . ' UTC') < time() - $limit * 60) {
                $this->add('sync_overdue', 'error', $r['sport'], 1, 'Odds sync overdue',
                    "No successful {$r['sport']} odds sync " . ($at ? "since $at UTC" : 'on record') . " (expected at least every {$limit} min while games are upcoming). Check the cron job.");
            }
        }
    }

    /** PropLine's daily request quota. */
    private function quota(): void
    {
        $r = $this->rows("SELECT quota_remaining, started_at FROM sync_runs WHERE provider LIKE 'propline%' AND quota_remaining IS NOT NULL ORDER BY id DESC LIMIT 1")[0] ?? null;
        if ($r !== null && gmdate('Y-m-d', strtotime($r['started_at'] . ' UTC')) === gmdate('Y-m-d')) {
            $left = (int) $r['quota_remaining'];
            $reserve = (int) PROPLINE_DAILY_RESERVE;
            if ($left <= $reserve) {
                $this->add('quota_exhausted', 'error', null, $left, 'PropLine quota used up',
                    "Only {$left} PropLine requests left today (reserve {$reserve}): odds syncing has paused until the quota resets, so prices will go stale.");
            } elseif ($left <= 3 * $reserve + (int) LIVE_STATS_RESERVE) {
                $this->add('quota_low', 'warn', null, $left, 'PropLine quota low', "{$left} PropLine requests left today.");
            }
        }
        $skips = $this->rows("SELECT sport, COUNT(*) AS n FROM sync_runs WHERE provider = 'propline' AND status = 'skipped' AND message LIKE 'quota%' AND started_at > UTC_TIMESTAMP() - INTERVAL 24 HOUR GROUP BY sport");
        foreach ($skips as $s) {
            $this->add('quota_skips', 'warn', $s['sport'], (int) $s['n'], 'Syncs skipped for quota', "{$s['sport']} odds syncs skipped {$s['n']} time(s) in the last 24 h to keep the request reserve.");
        }
    }

    /** @return array<string, array<int, array>> */
    private function bySport(array $rows): array
    {
        $out = [];
        foreach ($rows as $r) {
            $out[$r['sport']][] = $r;
        }
        return $out;
    }
}
