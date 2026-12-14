<?php
/**
 * PropPulse data sync — StackCP cron-ready.
 *
 * StackCP → Scheduled Tasks (Cron), e.g. every 15 minutes:
 *   php /home/sites/<site-id>/public_html/api/sync-props.php --sport=all --quiet
 *
 * Options
 *   --sport=all|NFL|NBA|MLB|NHL|EPL|UFC   which league(s) to sync (default all)
 *                         Box scores: NFL/NBA via SportsDataIO. Odds: NFL/NBA/MLB/NHL/EPL via The Odds API.
 *                         PropLine: NFL/NBA/MLB/NHL/UFC props + EPL goalscorer (needs PROPLINE_API_KEY).
 *   --odds                The Odds API → prop_odds_snapshots + line_movements + next game
 *   --stats               SportsDataIO → player_game_logs (+ absences)
 *   --defense             recompute team_defense_rankings from logs
 *   --propline            PropLine → prop_odds_snapshots + line_movements (1 request per league)
 *   (no task flags = run every task that has credentials configured)
 *   --weeks=N             NFL: re-pull the last N completed weeks (default 1)
 *   --dry-run             fetch + parse, write nothing
 *   --quiet               only warnings
 *
 * HTTP trigger (only if your plan lacks CLI cron): set SYNC_ALLOW_HTTP = true and SYNC_TOKEN, then
 *   https://example.com/api/sync-props.php?token=<SYNC_TOKEN>&sport=NBA
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/sync.php';

@set_time_limit(300);

if (!pp_is_cli()) {
    $token = (string) ($_GET['token'] ?? '');
    if (!SYNC_ALLOW_HTTP || SYNC_TOKEN === '' || !hash_equals((string) SYNC_TOKEN, $token)) {
        pp_json(['ok' => false, 'error' => 'Forbidden'], 403, false);
    }
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    $opts = ['sport' => $_GET['sport'] ?? 'all'];
    foreach (['odds', 'stats', 'defense', 'propline', 'dry-run', 'quiet'] as $flag) {
        if (isset($_GET[$flag])) {
            $opts[$flag] = false;
        }
    }
    if (isset($_GET['weeks'])) {
        $opts['weeks'] = $_GET['weeks'];
    }
} else {
    $opts = getopt('', ['sport::', 'odds', 'stats', 'defense', 'propline', 'dry-run', 'quiet', 'weeks::', 'help']) ?: [];
    if (isset($opts['help'])) {
        echo preg_replace('/^ \* ?/m', '', explode('*/', explode('/**', (string) file_get_contents(__FILE__), 2)[1], 2)[0]);
        exit(0);
    }
}

$sportOpt = strtoupper((string) ($opts['sport'] ?? 'all'));
$sports = $sportOpt === 'ALL' ? PP_SPORTS : [$sportOpt];
if (array_diff($sports, PP_SPORTS)) {
    fwrite(STDERR, 'Invalid --sport. Use all, ' . implode(', ', PP_SPORTS) . ".\n");
    exit(2);
}
$explicit = array_intersect(['odds', 'stats', 'defense', 'propline'], array_keys($opts));
$want = fn (string $task) => !$explicit || in_array($task, $explicit, true);
$dryRun = isset($opts['dry-run']);
$weeks = max(1, min(4, (int) ($opts['weeks'] ?? 1)));
$log = new SyncLogger(isset($opts['quiet']));

// Prevent overlapping cron runs.
$lock = fopen(sys_get_temp_dir() . '/proppulse-sync.lock', 'c');
if (!$lock || !flock($lock, LOCK_EX | LOCK_NB)) {
    $log->warn('Another sync is running — exiting.');
    exit(0);
}

if (USE_MOCK_DATA) {
    $log->info('Note: USE_MOCK_DATA = true, so the endpoints keep serving mock data. The sync still writes to MySQL; set USE_MOCK_DATA = false in config.local.php to go live.');
}

try {
    $db = pp_db();
} catch (Throwable $e) {
    $log->warn('Database connection failed: ' . $e->getMessage());
    exit(1);
}

$http = new HttpClient();
$exit = 0;

foreach ($sports as $sport) {
    $log->info("== $sport ==");
    $derive = new Derivations($db, $log);

    // ------------------------------------------------------------ box scores
    $sdioKey = $sport === 'NFL' ? SPORTSDATAIO_NFL_KEY : ($sport === 'NBA' ? SPORTSDATAIO_NBA_KEY : '');
    $season = null;
    if ($want('stats')) {
        if (!in_array($sport, ['NFL', 'NBA'], true)) {
            $log->info("  stats: skipped ($sport box scores are not wired to a provider yet — load them into player_game_logs, e.g. via seed or a manual import)");
        } elseif ($sdioKey === '') {
            $log->info('  stats: skipped (no SPORTSDATAIO_' . $sport . '_KEY)');
        } else {
            $run = new SyncRun($db, $sport, 'sportsdataio');
            $before = $http->requests;
            try {
                $sdio = new SportsDataIoSync($db, $http, $log);
                $rows = $sdio->run($sport, $dryRun, $weeks);
                $season = $sdio->season;
                $changed = $dryRun ? 0 : $derive->recomputeAbsences($sport, $sdio->touchedDates);
                $log->info("  stats: $rows logs upserted, $changed absence sets updated");
                $run->finish('ok', $http->requests - $before, $rows);
            } catch (Throwable $e) {
                $log->warn('  stats failed: ' . $e->getMessage());
                $run->finish('error', $http->requests - $before, 0, $e->getMessage());
                $exit = 1;
            }
        }
    }

    // ------------------------------------------------------------ defense vs position
    if ($want('defense') && !$dryRun) {
        $run = new SyncRun($db, $sport, 'defense');
        try {
            $n = $derive->recomputeDefense($sport, $season);
            $run->finish($n ? 'ok' : 'skipped', 0, $n, $n ? null : 'no logs for season');
        } catch (Throwable $e) {
            $log->warn('  defense failed: ' . $e->getMessage());
            $run->finish('error', 0, 0, $e->getMessage());
            $exit = 1;
        }
    }

    // ------------------------------------------------------------ odds
    if ($want('odds')) {
        if (!isset(OddsApiSync::SPORT_KEYS[$sport])) {
            $log->info("  odds: skipped (The Odds API has no $sport player props — use PropLine)");
        } elseif (ODDS_API_KEY === '') {
            $log->info('  odds: skipped (no ODDS_API_KEY)');
        } else {
            $run = new SyncRun($db, $sport, 'oddsapi');
            $before = $http->requests;
            try {
                $odds = new OddsApiSync($db, $http, $log);
                $rows = $odds->run($sport, $dryRun);
                $log->info("  odds: $rows snapshots written" . ($odds->quotaRemaining !== null ? " · quota remaining {$odds->quotaRemaining}" : ''));
                $run->finish('ok', $http->requests - $before, $rows, null, $odds->quotaRemaining);
            } catch (Throwable $e) {
                $log->warn('  odds failed: ' . $e->getMessage());
                $run->finish('error', $http->requests - $before, 0, $e->getMessage());
                $exit = 1;
            }
        }
    }

    // ------------------------------------------------------------ PropLine (provider slot)
    if ($want('propline')) {
        $provider = new PropLineProvider($http, $log);
        $reason = $provider->notReadyReason();
        if ($reason !== null) {
            $log->info("  propline: skipped ($reason)");
        } else {
            $run = new SyncRun($db, $sport, 'propline');
            $before = $http->requests;
            try {
                $rows = (new ProviderOddsSync($db, $provider, $log))->run($sport, $dryRun);
                $run->finish('ok', $http->requests - $before, $rows, null, $provider->quotaRemaining);
            } catch (Throwable $e) {
                $log->warn('  propline failed: ' . $e->getMessage());
                $run->finish('error', $http->requests - $before, 0, $e->getMessage());
                $exit = 1;
            }
        }
    }
}

$log->info("Done · {$http->requests} HTTP request(s)");
flock($lock, LOCK_UN);
exit($exit);
