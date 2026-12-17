<?php
/**
 * PropPulse — api/config.php template.
 *
 * In production this file is generated on every deploy by .github/workflows/deploy.yml from
 * the repository's GitHub Secrets (DB_HOST, DB_NAME, DB_USER, DB_PASS, MIGRATE_TOKEN, SYNC_TOKEN,
 * SESSION_SECRET), so
 * you normally never edit it by hand. For local development, copy it to api/config.php
 * (gitignored) and fill in your own values, or skip it entirely: every constant has a
 * default in api/lib/settings.php and can also come from a PP_<NAME> environment variable.
 *
 * Each value is wrapped in `defined() ||` so a hand-made api/config.local.php on the server
 * (loaded first) can still override anything. Any other constant from api/lib/settings.php
 * (ODDS_API_KEY, SPORTSDATAIO_NFL_KEY, …) can be added the same way.
 *
 * Never commit real credentials. api/.htaccess blocks config*.php from the web.
 */
declare(strict_types=1);

// true  → the API serves the bundled demo dataset (api/data/mock-data.json)
// false → the API reads MySQL (populate it with sync-props.php or database/seed-mock.php)
defined('USE_MOCK_DATA') || define('USE_MOCK_DATA', true);

// 20i StackCP → MySQL Databases shows these (host looks like mdb-xx.cwp.stackcp.net)
defined('DB_HOST') || define('DB_HOST', 'localhost');
defined('DB_NAME') || define('DB_NAME', 'proppulse');
defined('DB_USER') || define('DB_USER', 'proppulse');
defined('DB_PASS') || define('DB_PASS', 'change-me');

// Three independent secrets, each 32+ characters and all different (`openssl rand -hex 32`).
// MIGRATE_TOKEN: api/migrate.php, sent in the X-Migrate-Token header (never in the URL).
defined('MIGRATE_TOKEN') || define('MIGRATE_TOKEN', 'change-me-to-a-long-random-string');
// SYNC_TOKEN: X-Sync-Token header for live-check and staff reads.
defined('SYNC_TOKEN') || define('SYNC_TOKEN', 'change-me-to-another-long-random-string');
// SESSION_SECRET: signs session cookies. Sign-in is disabled while it is shorter than 32 characters.
defined('SESSION_SECRET') || define('SESSION_SECRET', 'change-me-to-a-third-long-random-string');
// Optional monitoring: heartbeat pinged after each cron sync; incoming webhook for alerts.
// defined('HEARTBEAT_URL') || define('HEARTBEAT_URL', 'https://hc-ping.com/your-check-uuid');
// defined('ALERT_WEBHOOK_URL') || define('ALERT_WEBHOOK_URL', 'https://hooks.slack.com/services/...');
