<?php
/** GET /api/ — health check + endpoint index. */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $db = 'not checked (mock mode)';
    if (!USE_MOCK_DATA) {
        try {
            pp_db()->query('SELECT 1');
            $db = 'ok';
        } catch (Throwable $e) {
            $db = 'error';
        }
    }
    return [
        'ok' => true,
        'app' => 'PropPulse API',
        'php' => PHP_VERSION,
        'mode' => USE_MOCK_DATA ? 'mock' : 'mysql',
        'database' => $db,
        // Data endpoints need an active membership, the owner's session or X-Sync-Token.
        'endpoints' => [
            'get-props.php' => '?sport=all|NFL|NBA|MLB|NHL|EPL|UFC&market=&player_id=',
            'search-players.php' => '?q=<name|team|position|league>&sport=&limit=',
            'get-player-logs.php' => '?player_id=<id>|all&market=&split=&line=&side=&limit=',
            'get-leaders.php' => '?sport=&market=&side=best|over|under&sort=edge|l10|l20|streak|move&limit=',
            'status.php' => 'data mode, newest odds snapshot, provider integration status',
            'live-stats.php' => '?events=SPORT:eventId,… (live / final box scores for slip and pick legs)',
            'get-games.php' => '?sport=all|NFL|… (games tab: schedule, scores, moneyline / spread / total per book)',
            'live-scores.php' => '?sport=NBA (games tab: live score, period and clock; members only)',
            'coverage.php' => 'public: upcoming prop / game counts per league (landing page)',
            'parlays.php' => 'your named parlays with their legs, settlement and parlay record (members only)',
            'parlay-save.php' => 'POST: create / rename / delete a parlay, add / remove / move a leg, set a leg result (members only)',
            'me.php' => 'who is signed in (subscriber / owner), membership status, checkout link',
            'whop-login.php' => 'start Sign in with Whop (OAuth 2.1 + PKCE); whop-callback.php finishes it',
            'logout.php' => 'sign out',
            'whop-webhook.php' => 'POST: Whop membership / payment webhooks (signed)',
            'admin-login.php' => 'POST: owner sign-in for /admin; admin-me.php, admin-update.php',
            'admin-backtest.php' => 'owner only: model backtest (Brier, calibration, Edge buckets) ?days=30&sport=NBA',
            'live-check.php' => 'operator go-live report (X-Sync-Token header required)',
            'sync-props.php' => 'CLI cron: php sync-props.php --sport=all [--odds] [--stats] [--defense] [--propline]',
        ],
    ];
});
