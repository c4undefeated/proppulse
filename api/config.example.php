<?php
/**
 * PropPulse — api/config.php template.
 *
 * In production this file is generated on every deploy by .github/workflows/deploy.yml from
 * the repository's GitHub Secrets (DB_HOST, DB_NAME, DB_USER, DB_PASS, MIGRATE_TOKEN), so
 * you normally never edit it by hand. For local development, copy it to api/config.php
 * (gitignored) and fill in your own values, or skip it entirely: every constant has a
 * default in api/lib/settings.php and can also come from a PP_<NAME> environment variable.
 *
 * Each value is wrapped in `defined() ||` so a hand-made api/config.local.php on the server
 * (loaded first) can still override anything. Any other constant from api/lib/settings.php
 * (ODDS_API_KEY, SPORTSDATAIO_NFL_KEY, SYNC_TOKEN, …) can be added the same way.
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

// Shared secret for api/migrate.php?token=… (at least 16 characters; e.g. `openssl rand -hex 32`)
defined('MIGRATE_TOKEN') || define('MIGRATE_TOKEN', 'change-me-to-a-long-random-string');
