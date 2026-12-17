<?php
/**
 * Create the PropPulse schema in a DISPOSABLE test database (CI's MySQL service container, or a
 * local throwaway server), so the database-backed tests in tests/parlays.php actually run.
 *
 *   PP_DB_DISPOSABLE=1 PP_DB_HOST=127.0.0.1 PP_DB_NAME=proppulse_test PP_DB_USER=… PP_DB_PASS=… php tests/setup-db.php
 *
 * Refuses to touch anything that is not explicitly marked disposable and on the local machine,
 * so it can never run against the production database.
 */
declare(strict_types=1);

putenv('PP_USE_MOCK_DATA=false');
$host = (string) getenv('PP_DB_HOST');
if (getenv('PP_DB_DISPOSABLE') !== '1' || !in_array($host, ['127.0.0.1', 'localhost', '::1'], true)) {
    fwrite(STDERR, "refusing: set PP_DB_DISPOSABLE=1 and point PP_DB_HOST at a local throwaway server\n");
    exit(2);
}
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/schema-sync.php';

$r = pp_schema_sync(pp_db(), (string) file_get_contents(__DIR__ . '/../database/schema.sql'));
echo 'schema ready: ' . count($r['tables']) . ' tables (' . count($r['created']) . " created)\n";
exit(count($r['tables']) > 0 ? 0 : 1);
