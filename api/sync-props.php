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
 *   --propline            PropLine → prop_odds_snapshots + line_movements + next game (1 request per league).
 *                         Runs --roster first. A league with no upcoming events is re-polled at most every
 *                         PROPLINE_IDLE_MINUTES (unless --sport names it); polling stops when PropLine reports
 *                         PROPLINE_DAILY_RESERVE or fewer requests left today.
 *                         Every player PropLine prices is added automatically (PROPLINE_AUTO_TRACK). Also
 *                         refreshes game logs (one request per player, each at most every
 *                         PROPLINE_STATS_HOURS, PROPLINE_LOGS_PER_RUN per league per run, players with a
 *                         game in the next 36 h first) and positions from PropLine lineups. Once a game
 *                         should be over, one free /scores request per league says if it is final; the
 *                         players of both teams then get their new box score in that run (post-game
 *                         catch-up), not at their next 12 h refresh. Also reads each league's injury
 *                         report (players.status), at most every PROPLINE_INJURY_MINUTES.
 *   --gamelogs            PropLine game logs (and positions) only
 *   --roster              add / flag the tracked players from database/tracked-players.json
 *   (no task flags = run every task that has credentials configured)
 *   --weeks=N             NFL: re-pull the last N completed weeks (default 1)
 *   --dry-run             fetch + parse, write nothing (no players, odds or sync_runs rows)
 *   --quiet               only warnings
 *
 * HTTP trigger (only if your plan lacks CLI cron): set SYNC_ALLOW_HTTP = true and SYNC_TOKEN, then
 *   curl -H "X-Sync-Token: <SYNC_TOKEN>" "https://example.com/api/sync-props.php?propline&sport=NBA"
 */
declare(strict_types=1);

// PropLine's bulk odds payloads can decode into a much larger PHP array than their wire size.
// Raise the CLI worker limit before loading the application; leave web requests unchanged.
if (PHP_SAPI === 'cli') {
    @ini_set('memory_limit', '512M');
}

require __DIR__ . '/lib/bootstrap.php';
require __DIR__ . '/lib/sync.php';

// The cron run may take several minutes while game logs backfill (the lock stops overlaps);
// an HTTP-triggered run stays short.
@set_time_limit(pp_is_cli() ? 840 : 300);

if (!pp_is_cli()) {
    // Off in production (SYNC_ALLOW_HTTP false; the StackCP cron runs the CLI). When enabled, the
    // token is read from the X-Sync-Token header only, never from the URL (kept out of access logs).
    $token = (string) ($_SERVER['HTTP_X_SYNC_TOKEN'] ?? '');
    if (!SYNC_ALLOW_HTTP || strlen((string) SYNC_TOKEN) < 16 || $token === '' || !hash_equals((string) SYNC_TOKEN, $token)) {
        pp_json(['ok' => false, 'error' => 'Forbidden'], 403, false);
    }
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    $opts = ['sport' => $_GET['sport'] ?? 'all'];
    foreach (['odds', 'stats', 'defense', 'propline', 'gamelogs', 'roster', 'dry-run', 'quiet'] as $flag) {
        if (isset($_GET[$flag])) {
            $opts[$flag] = false;
        }
    }
    if (isset($_GET['weeks'])) {
        $opts['weeks'] = $_GET['weeks'];
    }
} else {
    $opts = getopt('', ['sport::', 'odds', 'stats', 'defense', 'propline', 'gamelogs', 'roster', 'dry-run', 'quiet', 'weeks::', 'help']) ?: [];
    if (isset($opts['help'])) {
        echo preg_replace('/^ \* ?/m', '', explode('*/', explode('/**', (string) file_get_contents(__FILE__), 2)[1], 2)[0]);
        exit(0);
    }
}

$sportOpt = strtoupper((string) ($opts['sport'] ?? 'all'));
$explicitSport = $sportOpt !== 'ALL'; // a single-league run always calls PropLine (no idle backoff)
$sports = $sportOpt === 'ALL' ? PP_SPORTS : [$sportOpt];
if (array_diff($sports, PP_SPORTS)) {
    fwrite(STDERR, 'Invalid --sport. Use all, ' . implode(', ', PP_SPORTS) . ".\n");
    exit(2);
}
$explicit = array_intersect(['odds', 'stats', 'defense', 'propline', 'gamelogs', 'roster'], array_keys($opts));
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
$log->info('PropPulse sync · ' . (realpath(__FILE__) ?: __FILE__) . ' · PHP ' . PHP_VERSION . ' · memory ' . (ini_get('memory_limit') ?: 'unknown') . ($dryRun ? ' · DRY RUN: nothing is written' : ''));

// ------------------------------------------------------------ tracked roster (once per run)
// PropLine prices are matched to tracked players by name, so make sure the roster exists first.
if ($want('roster') || $want('propline') || $want('gamelogs')) {
    try {
        (new RosterSync($db, $log))->run($dryRun);
    } catch (Throwable $e) {
        $log->warn('  roster failed: ' . $e->getMessage());
        $exit = 1;
    }
}

// PropLine quota guard: per-league idle backoff + a daily reserve (see docs/DATA_PROVIDERS.md).
$plStateFile = sys_get_temp_dir() . '/proppulse-propline-state.json';
$plState = is_file($plStateFile) ? (json_decode((string) file_get_contents($plStateFile), true) ?: []) : [];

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
            $run = new SyncRun($db, $sport, 'sportsdataio', $dryRun);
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
            $run = new SyncRun($db, $sport, 'oddsapi', $dryRun);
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

    // ------------------------------------------------------------ PropLine (one bulk request per league)
    if ($want('propline')) {
        $provider = new PropLineProvider($http, $log);
        $reason = $provider->notReadyReason();
        $idle = $plState['idle'][$sport] ?? 0;
        $remaining = $plState['remaining'] ?? null;
        $remainingDay = $plState['remainingDay'] ?? null;
        if ($reason !== null) {
            $log->info("  propline: skipped ($reason)");
        } elseif ($remaining !== null && $remainingDay === gmdate('Y-m-d') && $remaining <= (int) PROPLINE_DAILY_RESERVE) {
            $log->warn("  propline: skipped (only $remaining requests left today; keeping " . PROPLINE_DAILY_RESERVE . ' in reserve)');
            // Recorded, so the owner panel and the data-quality audit see that odds stopped updating.
            (new SyncRun($db, $sport, 'propline', $dryRun))->finish('skipped', 0, 0, "quota reserve: only $remaining requests left today", (int) $remaining);
        } elseif (!$explicitSport && $idle && time() - $idle < (int) PROPLINE_IDLE_MINUTES * 60) {
            $log->info('  propline: skipped (no upcoming ' . $sport . ' events at ' . gmdate('H:i', $idle) . ' UTC; rechecking every ' . PROPLINE_IDLE_MINUTES . ' min)');
        } else {
            $run = new SyncRun($db, $sport, 'propline', $dryRun);
            $before = $http->requests;
            try {
                $rows = (new ProviderOddsSync($db, $provider, $log))->run($sport, $dryRun);
                $run->finish('ok', $http->requests - $before, $rows, null, $provider->quotaRemaining);
                // Game lines (moneyline / spread / total) came in the same response.
                try {
                    $gls = (new GameLinesSync($db, $log))->store($sport, $provider->games(), $dryRun);
                    $log->info("  game lines: {$gls['games']} upcoming games · {$gls['lines']} lines" . ($dryRun ? ' (dry run: nothing written)' : ''));
                } catch (Throwable $e) {
                    $log->warn('  game lines failed: ' . $e->getMessage());
                }
                // Remember each game, so its players' box scores can be read as soon as it is over.
                foreach ($provider->upcomingEvents() as $ev) {
                    $ts = strtotime($ev['commence_time']);
                    if ($ev['id'] !== null && $ts !== false && !isset($plState['games'][$sport][$ev['id']]['done'])) {
                        $plState['games'][$sport][$ev['id']] = [$ts, $ev['home_team'], $ev['away_team']];
                    }
                }
                if ($provider->upcomingEvents()) {
                    unset($plState['idle'][$sport]);
                } else {
                    $plState['idle'][$sport] = time();
                }
            } catch (Throwable $e) {
                $log->warn('  propline failed: ' . $e->getMessage());
                $run->finish('error', $http->requests - $before, 0, $e->getMessage(), $provider->quotaRemaining);
                $exit = 1;
            }
            if ($provider->quotaRemaining !== null) {
                $plState['remaining'] = $provider->quotaRemaining;
                $plState['remainingDay'] = gmdate('Y-m-d');
            }
            $dryRun || @file_put_contents($plStateFile, json_encode($plState));
        }
    }

    // ------------------------------------------------------------ PropLine positions + game logs
    $logsForced = in_array('gamelogs', $explicit, true);
    if ($want('propline') || $logsForced) {
        $provider ??= new PropLineProvider($http, $log);
        $reason = $provider->notReadyReason();
        $remaining = $plState['remaining'] ?? null;
        $remainingDay = $plState['remainingDay'] ?? null;
        if ($reason !== null) {
            $log->info("  game logs: skipped ($reason)");
        } elseif ($remaining !== null && $remainingDay === gmdate('Y-m-d') && $remaining <= (int) PROPLINE_DAILY_RESERVE) {
            $log->warn("  game logs: skipped (only $remaining PropLine requests left today)");
        } else {
            $gl = new PropLineGameLogs($db, $http, $log);

            // Positions of auto-added players from today's / tomorrow's lineups (NBA, NFL, NHL).
            if (!$dryRun && PROPLINE_AUTO_TRACK && time() - (int) ($plState['lineupsAt'][$sport] ?? 0) >= (int) PROPLINE_LINEUP_HOURS * 3600) {
                try {
                    $base = rtrim((string) PROPLINE_BASE, '/');
                    $n = (new PropLinePlayers($db, $log))->positions($sport, fn (string $path) => (array) $http->getJson($base . $path, ['X-API-Key: ' . PROPLINE_API_KEY]));
                    if ($n) {
                        $log->info("  positions set for $n players from PropLine lineups");
                    }
                    $plState['lineupsAt'][$sport] = time();
                } catch (Throwable $e) {
                    $log->warn('  lineups failed: ' . $e->getMessage());
                }
            }

            // Injury report (one free request per league, every PROPLINE_INJURY_MINUTES; 3 h while
            // the league has no games listed).
            if (in_array($sport, PropLineInjuries::SPORTS, true)) {
                $every = (int) PROPLINE_INJURY_MINUTES * (isset($plState['idle'][$sport]) ? 6 : 1) * 60;
                if ($dryRun || $logsForced || time() - (int) ($plState['injuriesAt'][$sport] ?? 0) >= $every - 60) {
                    $irun = new SyncRun($db, $sport, 'propline-injuries', $dryRun);
                    $before = $http->requests;
                    try {
                        $inj = (new PropLineInjuries($db, $http, $log))->run($sport, $dryRun);
                        $log->info("  injuries: {$inj['listed']} on the report · {$inj['matched']} of our players ({$inj['out']} out)"
                            . ($dryRun ? ' (dry run: nothing written)' : " · {$inj['changed']} changed"));
                        $irun->finish('ok', $http->requests - $before, $inj['matched']);
                        $plState['injuriesAt'][$sport] = time();
                    } catch (Throwable $e) {
                        $log->warn('  injuries failed: ' . $e->getMessage());
                        $irun->finish('error', $http->requests - $before, 0, $e->getMessage());
                    }
                }
            }

            // Past results for the Games tab (one-time backfill a few ranges per run, then once a day).
            if (!$dryRun && isset(GameHistory::SEASON_START[$sport])) {
                $hist = (new GameHistory($db, $http, $log))->run($sport, (array) ($plState['history'][$sport] ?? []), $dryRun);
                $plState['history'][$sport] = $hist['state'];
                if ($hist['requests']) {
                    $log->info("  results: {$hist['finals']} final games read ({$hist['requests']} request(s))"
                        . (($hist['state']['next'] ?? '') !== '' && $hist['state']['next'] <= gmdate('Y-m-d') ? ' · backfill continues from ' . $hist['state']['next'] : ''));
                }
            }

            $before = $http->requests;

            // Games that should be over by now and are not read yet: one free /scores request says
            // which are final; those teams' players get their new box score this run.
            $now = time();
            $games = array_filter($plState['games'][$sport] ?? [], fn ($g) => is_array($g) && ($g[0] ?? 0) > $now - 2 * 86400);
            // Games under way (scores for the Games tab) or due to end: one /scores request covers all.
            $waiting = array_filter($games, fn ($g) => !isset($g['done']) && $g[0] < $now && $g[0] > $now - 30 * 3600);
            if ($waiting) {
                try {
                    $key = PropLineProvider::SPORTS[$sport];
                    $json = $http->getJson(rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$key/scores?days_from=2", ['X-API-Key: ' . PROPLINE_API_KEY]);
                    $fin = PropLineGameLogs::finishedGames($sport, $json, $waiting);
                    (new GameLinesSync($db, $log))->scores($sport, $json, $dryRun);
                    foreach ($fin['final'] as $id => $teams) {
                        foreach ($teams as $t) {
                            if ($t !== '') {
                                $plState['postGame'][$sport][$t] = $now;
                            }
                        }
                        $games[$id]['done'] = $now;
                    }
                    foreach ($fin['closed'] as $id) {
                        $games[$id]['done'] = $now;
                    }
                    if ($fin['final']) {
                        $log->info('  scores: ' . count($fin['final']) . ' game(s) just went final · reading those players\' box scores now');
                    }
                } catch (Throwable $e) {
                    $log->warn('  scores failed: ' . $e->getMessage());
                }
            }
            $plState['games'][$sport] = $games;
            // A team stays queued for a day; each of its players is read once after the final.
            $postGame = array_filter($plState['postGame'][$sport] ?? [], fn ($t) => $t > $now - 86400);
            $plState['postGame'][$sport] = $postGame;
            $postGame = array_map(fn ($t) => gmdate('Y-m-d H:i:s', $t), $postGame);

            try {
                $perRun = (int) PROPLINE_LOGS_PER_RUN * ($postGame ? 3 : 1);
                $res = $gl->run($sport, $dryRun, $dryRun ? 3 : (pp_is_cli() ? $perRun : min(10, $perRun)), $postGame);
                if ($res['players'] + $res['failed'] + $res['skipped'] + $res['notFound'] === 0) {
                    $log->info('  game logs: up to date (each player refreshed every ' . PROPLINE_STATS_HOURS . ' h)');
                } else {
                    $left = max(0, $res['due'] - $res['players'] - $res['failed'] - $res['skipped']);
                    $log->info("  game logs: {$res['games']} final games for {$res['players']} players"
                        . ($res['failed'] ? " · {$res['failed']} failed" : '') . ($res['notFound'] ? " · {$res['notFound']} not found on PropLine" : '') . ($res['skipped'] ? " · {$res['skipped']} skipped (name shared by several players)" : '') . ($left && !$dryRun ? " · $left more queued for the next runs" : '')
                        . ($dryRun ? ' (dry run: nothing written)' : ''));
                    if ($dryRun && $gl->sample) {
                        $log->info('    sample ' . $gl->sample['player'] . ' · stat types: ' . implode(', ', $gl->sample['stat_types']));
                        $log->info('    first row: ' . json_encode(array_filter((array) $gl->sample['first_row'], fn ($v) => $v !== null && $v !== '')));
                    }
                    $run = new SyncRun($db, $sport, 'propline-logs', $dryRun);
                    // Some players failing is an incomplete run, not a clean one.
                    $status = $res['failed'] ? ($res['players'] ? 'partial' : 'error') : 'ok';
                    // The message names the failure categories (HTTP status / network), so the audit
                    // and the alerts can say why, not only how many.
                    $run->finish($status, $http->requests - $before, $res['games'], PropLineGameLogs::failureSummary($res), $gl->quotaRemaining);
                    if ($status === 'error') {
                        $exit = 1;
                    }
                }
            } catch (Throwable $e) {
                $log->warn('  game logs failed: ' . $e->getMessage());
                (new SyncRun($db, $sport, 'propline-logs', $dryRun))->finish('error', $http->requests - $before, 0, $e->getMessage());
                $exit = 1;
            }
            if ($gl->quotaRemaining !== null) {
                $plState['remaining'] = $gl->quotaRemaining;
                $plState['remainingDay'] = gmdate('Y-m-d');
            }
            $dryRun || @file_put_contents($plStateFile, json_encode($plState));
        }

        // The production StackCP cron runs --propline (not the full --stats/--defense pipeline).
        // Keep matchup rankings current from the league-wide game logs that PropLine refreshes;
        // otherwise the matchup matrix stays permanently empty even while player logs are live.
        if (!$dryRun) {
            try {
                $ranked = $derive->recomputeDefense($sport);
                $log->info("  defense rankings: $ranked rows refreshed from current game logs");
            } catch (Throwable $e) {
                $log->warn('  defense rankings failed: ' . $e->getMessage());
                $exit = 1;
            }
        }
    }
}

// ------------------------------------------------------------ retention
if (!$dryRun && ($want('propline') || $want('odds'))) {
    // Keep each prop's last pre-game prices for backtesting before raw quotes are pruned.
    // Never allowed to fail the sync.
    try {
        require_once __DIR__ . '/lib/backtest.php';
        (new ClosingLineArchive($db, $log))->run();
    } catch (Throwable $e) {
        $log->warn('  closing-line archive failed: ' . $e->getMessage());
    }
    try {
        (new OddsPruner($db, $log))->run();
    } catch (Throwable $e) {
        $log->warn('  pruning failed: ' . $e->getMessage());
    }
}

// ------------------------------------------------------------ scheduled jobs (api/lib/jobs.php)
// Membership reconciliation, parlay settlement, prediction capture and monitoring. They run on the
// scheduled sync: a full run (no task flags) or the PropLine run the deploy recommends for the
// StackCP cron (`--propline --quiet`). Not on dry runs or one-off tasks (--odds, --gamelogs, …).
// Each job has its own interval gate, so running them every 15 minutes is safe; never allowed to
// fail the sync.
if (!$dryRun && (!$explicit || in_array('propline', $explicit, true))) {
    $log->info('== jobs ==');
    require_once __DIR__ . '/lib/jobs.php';
    pp_run_jobs($db, $log, pp_default_jobs());
}

$log->info("Done · {$http->requests} HTTP request(s)");
flock($lock, LOCK_UN);
exit($exit);
