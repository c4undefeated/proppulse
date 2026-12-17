<?php
/**
 * The schema migration shared by api/migrate.php (HTTP with token, or CLI) and the post-deploy
 * auto-migration in api/lib/auto-migrate.php. Non-destructive and idempotent: see schema-sync.php.
 */
declare(strict_types=1);

require_once __DIR__ . '/settings.php';
require_once __DIR__ . '/schema-sync.php';

/**
 * Is this HTTP request allowed to run the migration? The token travels in the X-Migrate-Token
 * header or a POST body field, never in the URL (query strings end up in access and CDN logs).
 * A ?token= in the URL is refused even when it is right, so a leaked link stops working.
 * Returns null when authorised, otherwise the reason (never echoing the token).
 */
function pp_migrate_auth_error(string $expected, array $server, array $get, array $post): ?string
{
    if (strlen($expected) < 16) {
        return 'MIGRATE_TOKEN is not configured';
    }
    if (isset($get['token'])) {
        return 'Send the token in the X-Migrate-Token header or a POST body, not in the URL';
    }
    $token = $server['HTTP_X_MIGRATE_TOKEN'] ?? $post['token'] ?? null;
    if (!is_string($token) || $token === '' || !hash_equals($expected, $token)) {
        return 'Unauthorized';
    }
    return null;
}

/** Plain-English next step for the database errors people actually hit on shared hosting. */
function pp_migrate_hint(Throwable $e, string $stage): string
{
    $msg = $e->getMessage();
    $code = $e instanceof PDOException && isset($e->errorInfo[1]) ? (int) $e->errorInfo[1] : 0;
    if ($code === 0 && preg_match('/\[(\d{4})\]/', $msg, $m)) {
        $code = (int) $m[1];
    }
    if (stripos($msg, 'could not find driver') !== false) {
        return 'PHP has no pdo_mysql extension. In StackCP → PHP Version/Extensions, enable pdo_mysql.';
    }
    switch ($code) {
        case 2002: // socket / connection refused / unknown host
        case 2005:
        case 2006:
            return 'Cannot reach the MySQL server at DB_HOST. Set the DB_HOST secret to the exact host shown in '
                . 'StackCP → Manage Hosting → MySQL Databases (it looks like sdb-NN.hosting.stackcp.net or '
                . 'mdb-NN.cwp.stackcp.net), not "localhost" or the website domain.';
        case 1045:
            return 'MySQL rejected DB_USER / DB_PASS. Re-copy the user name and password from StackCP → MySQL '
                . 'Databases into the DB_USER and DB_PASS secrets. Reset the password there if unsure.';
        case 1044:
            return 'DB_USER cannot open DB_NAME: either the database name is misspelled (copy the exact name from '
                . 'StackCP → MySQL Databases; 20i names look like "proppulse-1a2b3c") or the user is not added to '
                . 'that database (add it there with all privileges).';
        case 1049:
            return 'Database DB_NAME does not exist. Copy the exact database name from StackCP → MySQL Databases '
                . '(20i names look like "proppulse-1a2b3c") into the DB_NAME secret.';
        case 1142:
        case 1227:
            return 'The DB_USER lacks a privilege the schema needs (CREATE/ALTER/INDEX/REFERENCES). Grant it all '
                . 'privileges on DB_NAME in StackCP → MySQL Databases.';
    }
    return $stage === 'connect'
        ? 'Check the DB_HOST, DB_NAME, DB_USER and DB_PASS secrets against StackCP → MySQL Databases.'
        : 'The database connection works; applying database/schema.sql failed. The message above names the statement.';
}

/**
 * Connect, take the MySQL migration lock, apply database/schema.sql.
 * @return array{0:int,1:array<string,mixed>} [HTTP-style status, JSON body]
 */
function pp_migrate_run(): array
{
    $schemaFile = null;
    foreach ([__DIR__ . '/../../database/schema.sql', __DIR__ . '/../database/schema.sql'] as $candidate) {
        if (is_file($candidate)) {
            $schemaFile = $candidate;
            break;
        }
    }
    if ($schemaFile === null) {
        return [500, ['status' => 'error', 'message' => 'database/schema.sql not found next to the api/ folder']];
    }

    @set_time_limit(120);



    $pdo = null;
    $lockHeld = false;
    $stage = 'connect';
    try {
        if (!extension_loaded('pdo_mysql')) {
            throw new RuntimeException('could not find driver (pdo_mysql is not loaded)');
        }
        $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=utf8mb4', DB_HOST, (int) DB_PORT, DB_NAME);
        $pdo = new PDO($dsn, DB_USER, DB_PASS, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            PDO::ATTR_EMULATE_PREPARES => false,
            PDO::ATTR_TIMEOUT => 15,
        ]);

        // One migration at a time (e.g. two deploys racing).
        $stage = 'lock';
        $lockHeld = (int) $pdo->query("SELECT GET_LOCK('proppulse_migrate', 30)")->fetchColumn() === 1;
        if (!$lockHeld) {
            throw new RuntimeException('Another migration is running; try again shortly');
        }

        $stage = 'schema';
        $report = pp_schema_sync($pdo, (string) file_get_contents($schemaFile));
        $status = 200;
        $body = [
            'status' => 'ok',
            'message' => 'Database schema synced successfully',
            'tables' => count($report['tables']),
            'created' => $report['created'],
            'changes' => $report['changes'],
        ];
    } catch (Throwable $e) {
        $status = 500;
        $body = [
            'status' => 'error',
            'message' => $e->getMessage(),
            'stage' => $stage,
            'hint' => pp_migrate_hint($e, $stage),
            'php' => PHP_VERSION,
        ];
    } finally {
        if ($lockHeld && $pdo !== null) {
            try {
                $pdo->query("SELECT RELEASE_LOCK('proppulse_migrate')");
            } catch (Throwable $e) {
                // connection already gone; MySQL releases the lock on disconnect anyway
            }
        }
    }

    return [$status, $body];
}
