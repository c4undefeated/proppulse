<?php
/**
 * Shared bootstrap for every endpoint: config, JSON responses, CORS, errors, PDO, input helpers.
 */
declare(strict_types=1);

require_once __DIR__ . '/settings.php';
require_once __DIR__ . '/analytics.php';
require_once __DIR__ . '/search.php';
require_once __DIR__ . '/repository.php';
require_once __DIR__ . '/auto-migrate.php';

// After a deploy, the first request applies the new database schema (see auto-migrate.php).
pp_auto_migrate();

const PP_SPORTS = ['NFL', 'NBA', 'MLB', 'NHL', 'EPL', 'UFC'];
const PP_MARKETS = [
    'NFL' => ['pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds', 'rush_rec_yds', 'pass_rush_yds'],
    'NBA' => ['pts', 'reb', 'ast', 'threes', 'pra'],
    'MLB' => ['total_bases', 'hits', 'rbis', 'strikeouts', 'outs', 'hits_allowed'],
    'NHL' => ['sog', 'points', 'nhl_ast'],
    'EPL' => ['sot', 'shots', 'goals'],
    'UFC' => ['sig_strikes', 'takedowns'],
];
/**
 * Combined markets: not stored as columns, summed from their parts in every game log.
 * A part the box score lacks counts as 0 (a receiver with no carries has 0 rushing yards);
 * a game with none of the parts has no value.
 */
const PP_COMBOS = [
    'pra' => ['pts', 'reb', 'ast'],
    'rush_rec_yds' => ['rush_yds', 'rec_yds'],
    'pass_rush_yds' => ['pass_yds', 'rush_yds'],
];

/** Adds the combined stats of a sport to a game log's stats map. */
function pp_add_combo_stats(string $sport, array $stats): array
{
    foreach (PP_COMBOS as $combo => $parts) {
        if (isset($stats[$combo]) || !in_array($combo, PP_MARKETS[$sport] ?? [], true)) {
            continue;
        }
        $have = array_filter($parts, fn ($p) => isset($stats[$p]));
        if ($have) {
            $stats[$combo] = array_sum(array_map(fn ($p) => $stats[$p] ?? 0, $parts));
        }
    }
    return $stats;
}

/**
 * Combined markets a player gets in the Lab even before a book prices them, from the markets
 * books already post for him: Rush + Rec Yds for a non-QB with rushing or receiving yards,
 * Pass + Rush Yds for a player with passing yards.
 */
function pp_add_combo_markets(string $sport, string $position, array $markets): array
{
    if ($sport !== 'NFL') {
        return $markets;
    }
    if ($position !== 'QB' && (in_array('rush_yds', $markets, true) || in_array('rec_yds', $markets, true))) {
        $markets[] = 'rush_rec_yds';
    }
    if (in_array('pass_yds', $markets, true)) {
        $markets[] = 'pass_rush_yds';
    }
    return array_values(array_unique($markets));
}

/** Box-score columns of player_game_logs (every market except the combined ones in PP_COMBOS). */
const PP_STAT_COLUMNS = [
    'pass_yds', 'pass_tds', 'rush_yds', 'rec_yds', 'receptions', 'tds',
    'pts', 'reb', 'ast', 'threes',
    'total_bases', 'hits', 'rbis', 'strikeouts', 'outs', 'hits_allowed',
    'sog', 'points', 'nhl_ast',
    'sot', 'shots', 'goals',
    'sig_strikes', 'takedowns',
];
/** Default label of the league-wide "wo-keydef" split when a player has no stored override. */
const PP_KEY_SPLIT_LABEL = [
    'NFL' => 'W/O Key Defender',
    'NBA' => 'W/O Key Defender',
    'MLB' => 'vs Bullpen Game',
    'NHL' => 'vs Backup Goalie',
    'EPL' => 'W/O Key Defender',
    'UFC' => '5-Round Fights',
];

final class ApiError extends RuntimeException
{
    public function __construct(string $message, public int $status = 400)
    {
        parent::__construct($message);
    }
}

function pp_is_cli(): bool
{
    return PHP_SAPI === 'cli';
}

/** Emit a JSON response and stop. */
function pp_json(array $payload, int $status = 200, bool $cacheable = true): void
{
    if (!headers_sent()) {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('X-Content-Type-Options: nosniff');
        if ($cacheable && $status === 200 && CACHE_SECONDS > 0 && !pp_live_preview()) {
            header('Cache-Control: public, max-age=' . (int) CACHE_SECONDS);
        } else {
            header('Cache-Control: no-store');
        }
    }
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION | JSON_THROW_ON_ERROR);
    exit;
}

function pp_cors(): void
{
    $origin = $_SERVER['HTTP_ORIGIN'] ?? '';
    $allowed = array_filter(array_map('trim', explode(',', (string) CORS_ORIGINS)));
    if ($origin !== '' && in_array($origin, $allowed, true)) {
        header('Access-Control-Allow-Origin: ' . $origin);
        header('Vary: Origin');
        header('Access-Control-Allow-Methods: GET, OPTIONS');
        header('Access-Control-Allow-Headers: Accept, Content-Type');
    }
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

/** Wrap an endpoint: method check, CORS, uniform error JSON. */
function pp_run(callable $handler): void
{
    try {
        if (!pp_is_cli()) {
            pp_cors();
            $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
            if ($method !== 'GET') {
                throw new ApiError('Method not allowed', 405);
            }
        }
        pp_json($handler());
    } catch (ApiError $e) {
        pp_json(['ok' => false, 'error' => $e->getMessage()], $e->status, false);
    } catch (Throwable $e) {
        error_log('[PropPulse] ' . $e::class . ': ' . $e->getMessage() . ' @ ' . $e->getFile() . ':' . $e->getLine());
        pp_json(['ok' => false, 'error' => DEBUG ? $e->getMessage() : 'Internal server error'], 500, false);
    }
}

// ------------------------------------------------------------------------------- input
function pp_param(string $name, ?string $default = null): ?string
{
    $v = $_GET[$name] ?? null;
    if ($v === null || is_array($v)) {
        return $default;
    }
    $v = trim((string) $v);
    return $v === '' ? $default : $v;
}

function pp_sport_param(): ?string
{
    $s = strtoupper(pp_param('sport', 'all'));
    if ($s === 'ALL') {
        return null;
    }
    if (!in_array($s, PP_SPORTS, true)) {
        throw new ApiError('sport must be one of: all, ' . implode(', ', PP_SPORTS));
    }
    return $s;
}

function pp_market_param(): ?string
{
    $m = pp_param('market');
    if ($m === null) {
        return null;
    }
    $all = array_merge(...array_values(PP_MARKETS));
    if (!in_array($m, $all, true)) {
        throw new ApiError('Unknown market. Valid: ' . implode(', ', $all));
    }
    return $m;
}

function pp_player_id_param(bool $required = false): ?string
{
    $id = pp_param('player_id');
    if ($id === null) {
        if ($required) {
            throw new ApiError('player_id is required');
        }
        return null;
    }
    if ($id !== 'all' && !preg_match('/^[a-z0-9_-]{1,64}$/', $id)) {
        throw new ApiError('player_id must match [a-z0-9_-]{1,64}');
    }
    return $id;
}

function pp_int_param(string $name, int $default, int $min, int $max): int
{
    $v = pp_param($name);
    if ($v === null) {
        return $default;
    }
    if (!preg_match('/^-?\d+$/', $v)) {
        throw new ApiError("$name must be an integer");
    }
    return max($min, min($max, (int) $v));
}

// ------------------------------------------------------------------------------- database
function pp_db(): PDO
{
    static $pdo = null;
    if ($pdo instanceof PDO) {
        return $pdo;
    }
    $dsn = sprintf('mysql:host=%s;port=%d;dbname=%s;charset=%s', DB_HOST, (int) DB_PORT, DB_NAME, DB_CHARSET);
    $pdo = new PDO($dsn, DB_USER, DB_PASS, [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        PDO::ATTR_EMULATE_PREPARES => false,
        PDO::ATTR_STRINGIFY_FETCHES => false,
    ]);
    $pdo->exec("SET time_zone = '+00:00'");
    return $pdo;
}

/**
 * Operator-only live preview: while the public site still serves demo data, a request carrying
 * X-Preview-Token = SYNC_TOKEN reads the MySQL (live) data instead, so synced data can be
 * checked through the real endpoints before USE_MOCK_DATA is turned off. Never cached.
 */
function pp_live_preview(): bool
{
    static $on = null;
    if ($on === null) {
        $token = (string) ($_SERVER['HTTP_X_PREVIEW_TOKEN'] ?? '');
        $on = USE_MOCK_DATA && !pp_is_cli() && SYNC_TOKEN !== '' && strlen((string) SYNC_TOKEN) >= 16
            && $token !== '' && hash_equals((string) SYNC_TOKEN, $token);
    }
    return $on;
}

/** Repository for the configured data source. */
function pp_repo(): Repository
{
    static $repo = null;
    if ($repo === null) {
        $repo = USE_MOCK_DATA && !pp_live_preview() ? new MockRepository(MOCK_DATA_FILE) : new MysqlRepository(pp_db());
    }
    return $repo;
}
