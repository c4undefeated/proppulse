<?php
/**
 * Accounts: signed session cookies, the single owner (/admin), Whop memberships, the data gate.
 *
 * Cookies (HTTP-only, Secure, SameSite=Lax, signed with HMAC-SHA256 over PP_SESSION_KEY):
 *   pp_session  subscriber   { uid: Whop user id, email, exp }
 *   pp_admin    owner        { adminId: 1, email, v: password fingerprint, exp }  (24 hours)
 *   pp_oauth    sign-in      { state, verifier, exp }                             (10 minutes)
 *
 * Access to the data endpoints (PP_GATED_ENDPOINTS) needs one of: the owner's session, a Whop
 * membership whose status grants access (active / trialing, still inside its period), the
 * operator token (X-Sync-Token = SYNC_TOKEN), or the PHP CLI.
 */
declare(strict_types=1);

/** Endpoints that serve PropPulse data: members, the owner and the operator token only. */
const PP_GATED_ENDPOINTS = ['get-props.php', 'get-player-logs.php', 'get-leaders.php', 'search-players.php', 'live-stats.php', 'get-games.php', 'live-scores.php', 'parlays.php', 'parlay-save.php', 'community.php'];

/** Whop membership statuses that grant access (https://docs.whop.com: "active and trialing memberships grant access"). */
const PP_ACCESS_STATUSES = ['active', 'trialing'];

/** A renewal webhook can land a little after the old period ends: keep access this long past it. */
const PP_PERIOD_GRACE_SECONDS = 6 * 3600;

const PP_ADMIN_HOURS = 24;
const PP_ADMIN_MAX_FAILS = 5;
const PP_ADMIN_LOCK_MINUTES = 15;

// ------------------------------------------------------------------------------- cookies

function pp_b64u_encode(string $bytes): string
{
    return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
}

function pp_b64u_decode(string $s): string|false
{
    return base64_decode(strtr($s, '-_', '+/') . str_repeat('=', (4 - strlen($s) % 4) % 4), true);
}

function pp_auth_ready(): bool
{
    return strlen((string) PP_SESSION_KEY) >= 32;
}

/** "<payload>.<signature>"; the cookie name is part of the signed text, so one cookie can't pose as another. */
function pp_sign(string $name, array $payload): string
{
    $body = pp_b64u_encode(json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
    return $body . '.' . pp_b64u_encode(hash_hmac('sha256', $name . '|' . $body, (string) PP_SESSION_KEY, true));
}

/** The verified, unexpired payload of a signed cookie, or null. */
function pp_read_signed(string $name): ?array
{
    $raw = $_COOKIE[$name] ?? null;
    if (!pp_auth_ready() || !is_string($raw) || strlen($raw) > 4096 || substr_count($raw, '.') !== 1) {
        return null;
    }
    [$body, $sig] = explode('.', $raw);
    $want = pp_b64u_encode(hash_hmac('sha256', $name . '|' . $body, (string) PP_SESSION_KEY, true));
    if (!hash_equals($want, $sig)) {
        return null;
    }
    $json = pp_b64u_decode($body);
    $data = $json === false ? null : json_decode($json, true);
    if (!is_array($data) || !is_int($data['exp'] ?? null) || $data['exp'] < time()) {
        return null;
    }
    return $data;
}

function pp_set_cookie(string $name, string $value, int $expires): void
{
    setcookie($name, $value, [
        'expires' => $expires,
        'path' => '/',
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
    $_COOKIE[$name] = $value;
}

function pp_clear_cookie(string $name): void
{
    setcookie($name, '', ['expires' => time() - 3600, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
    unset($_COOKIE[$name]);
}

function pp_issue_signed(string $name, array $payload, int $ttl): void
{
    if (!pp_auth_ready()) {
        throw new ApiError('Sign-in is not configured on this server', 503);
    }
    $exp = time() + $ttl;
    pp_set_cookie($name, pp_sign($name, $payload + ['exp' => $exp]), $exp);
}

// ------------------------------------------------------------------------------- owner

/**
 * Row id = 1 of admin_users. Created on first use from ADMIN_SEED_EMAIL / ADMIN_SEED_HASH (written
 * by the deploy from secrets); never re-seeded once it exists, so changes made in /admin stick.
 */
function pp_admin_row(PDO $db): ?array
{
    $row = $db->query('SELECT id, email, password_hash, failed_attempts, locked_until FROM admin_users WHERE id = 1')->fetch();
    if ($row) {
        return $row;
    }
    $email = strtolower(trim((string) ADMIN_SEED_EMAIL));
    $hash = (string) ADMIN_SEED_HASH;
    if (!filter_var($email, FILTER_VALIDATE_EMAIL) || !preg_match('/^\$2[aby]\$\d\d\$[.\/A-Za-z0-9]{53}$/', $hash)) {
        return null;
    }
    $db->prepare('INSERT IGNORE INTO admin_users (id, email, password_hash) VALUES (1, ?, ?)')->execute([$email, $hash]);
    return $db->query('SELECT id, email, password_hash, failed_attempts, locked_until FROM admin_users WHERE id = 1')->fetch() ?: null;
}

/** Ties an admin session to the current password: changing it signs out every other session. */
function pp_admin_fingerprint(array $row): string
{
    return substr(hash_hmac('sha256', 'admin|' . $row['password_hash'], (string) PP_SESSION_KEY), 0, 24);
}

function pp_issue_admin(array $row): void
{
    pp_issue_signed('pp_admin', ['adminId' => 1, 'email' => strtolower($row['email']), 'v' => pp_admin_fingerprint($row)], PP_ADMIN_HOURS * 3600);
}

/** The owner's row when the pp_admin cookie is valid and still matches row id = 1, else null. */
function pp_admin_session(): ?array
{
    static $cache = false;
    if ($cache !== false) {
        return $cache;
    }
    $cache = null;
    $c = pp_read_signed('pp_admin');
    if ($c === null || ($c['adminId'] ?? null) !== 1 || !is_string($c['email'] ?? null) || !is_string($c['v'] ?? null)) {
        return null;
    }
    try {
        $row = pp_admin_row(pp_db());
    } catch (Throwable $e) {
        error_log('[PropPulse] admin check: ' . $e->getMessage());
        return null;
    }
    if ($row && hash_equals(strtolower($row['email']), strtolower($c['email'])) && hash_equals(pp_admin_fingerprint($row), $c['v'])) {
        $cache = $row;
    }
    return $cache;
}

function pp_is_admin(): bool
{
    return pp_admin_session() !== null;
}

// ------------------------------------------------------------------------------- members

function pp_member_active(array $row): bool
{
    if (!in_array($row['status'] ?? '', PP_ACCESS_STATUSES, true)) {
        return false;
    }
    $end = $row['current_period_end'] ?? null;
    return $end === null || $end === '' || strtotime($end . ' UTC') + PP_PERIOD_GRACE_SECONDS > time();
}

/**
 * The signed-in person: the owner (always active), a Whop subscriber (active per their membership),
 * or null when nobody is signed in.
 * @return array{reconcile:?array, membershipCheckedAt:?string, membershipCheckFailed:bool, active:bool, isAdmin:bool, uid:?string, email:string, status:string, cancelAtPeriodEnd:bool, trialEndsAt:?string, currentPeriodEnd:?string}|null
 */
function pp_current_member(): ?array
{
    static $cache = false;
    if ($cache !== false) {
        return $cache;
    }
    $iso = fn (?string $t) => $t ? gmdate('Y-m-d\TH:i:s\Z', (int) strtotime($t . ' UTC')) : null;
    $admin = pp_admin_session();
    if ($admin !== null) {
        return $cache = ['reconcile' => null, 'membershipCheckedAt' => null, 'membershipCheckFailed' => false, 'active' => true, 'isAdmin' => true, 'uid' => null, 'email' => strtolower($admin['email']), 'status' => 'admin',
            'cancelAtPeriodEnd' => false, 'trialEndsAt' => null, 'currentPeriodEnd' => null];
    }
    $s = pp_read_signed('pp_session');
    if ($s === null || !is_string($s['uid'] ?? null) || $s['uid'] === '') {
        return $cache = null;
    }
    $reconcile = null;
    try {
        $db = pp_db();
        $read = function () use ($db, $s): ?array {
            $q = $db->prepare('SELECT * FROM whop_memberships WHERE whop_user_id = ?');
            $q->execute([$s['uid']]);
            return $q->fetch() ?: null;
        };
        $row = $read();
        // C1: never treat a signed-in member as lapsed on the stored row alone (a renewal webhook
        // may have been missed): ask Whop first, at most once per user per 10 minutes.
        if (($row === null || !pp_member_active($row)) && pp_whop_api_ready()) {
            $reconcile = pp_whop_reconcile($db, $s['uid']);
            if ($reconcile['checked']) {
                $row = $read();
            }
        }
    } catch (Throwable $e) {
        error_log('[PropPulse] member check: ' . $e->getMessage());
        $row = null;
    }
    return $cache = [
        'reconcile' => $reconcile,
        'membershipCheckedAt' => $iso($row['refreshed_at'] ?? null),
        'membershipCheckFailed' => ($row['refresh_error'] ?? null) !== null,
        'active' => $row !== null && pp_member_active($row),
        'isAdmin' => false,
        'uid' => $s['uid'],
        'email' => $row['email'] ?? (string) ($s['email'] ?? ''),
        'status' => $row['status'] ?? 'inactive',
        'cancelAtPeriodEnd' => (bool) ($row['cancel_at_period_end'] ?? false),
        'trialEndsAt' => $iso($row['trial_ends_at'] ?? null),
        'currentPeriodEnd' => $iso($row['current_period_end'] ?? null),
    ];
}

/** True for the cron (CLI) and for requests carrying the operator token. */
function pp_operator(): bool
{
    if (pp_is_cli()) {
        return true;
    }
    $token = (string) ($_SERVER['HTTP_X_SYNC_TOKEN'] ?? $_SERVER['HTTP_X_PREVIEW_TOKEN'] ?? '');
    return strlen((string) SYNC_TOKEN) >= 16 && $token !== '' && hash_equals((string) SYNC_TOKEN, $token);
}

/** Is this request for one of the paid data endpoints? */
function pp_gated_request(): bool
{
    return !pp_is_cli() && in_array(basename((string) ($_SERVER['SCRIPT_FILENAME'] ?? '')), PP_GATED_ENDPOINTS, true);
}

/** Stop with 401 unless the caller may read PropPulse data. */
function pp_require_member(): void
{
    if (pp_operator()) {
        return;
    }
    $m = pp_current_member();
    if ($m === null) {
        throw new ApiError('Sign in to PropPulse to see this data', 401);
    }
    if (!$m['active']) {
        throw new ApiError('Your PropPulse membership is not active', 401);
    }
}

// ------------------------------------------------------------------------------- Whop API

/**
 * JSON over HTTPS for the Whop calls. Returns [status, decoded body]. Never logs secrets.
 * @param array<int, string> $headers
 */
function pp_whop_http(string $method, string $url, array $headers = [], ?array $body = null, int $timeout = 15): array
{
    $ch = curl_init($url);
    $headers[] = 'Accept: application/json';
    if ($body !== null) {
        $headers[] = 'Content-Type: application/json';
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR));
    }
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_TIMEOUT => $timeout,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_USERAGENT => 'PropPulse/1.0',
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($raw === false) {
        throw new RuntimeException('Whop request failed: ' . $err);
    }
    $json = json_decode((string) $raw, true);
    return [$status, is_array($json) ? $json : []];
}

function pp_whop_api(string $path, array $query = []): array
{
    if ((string) WHOP_API_KEY === '') {
        throw new RuntimeException('WHOP_API_KEY is not set');
    }
    $url = rtrim((string) WHOP_BASE, '/') . '/api/v1' . $path . ($query ? '?' . http_build_query($query) : '');
    [$status, $json] = pp_whop_http('GET', $url, ['Authorization: Bearer ' . WHOP_API_KEY]);
    if ($status < 200 || $status >= 300) {
        throw new RuntimeException("Whop API $path → HTTP $status");
    }
    return $json;
}

/** UTC "Y-m-d H:i:s" from an ISO 8601 string, or null. */
function pp_utc(mixed $iso): ?string
{
    if (!is_string($iso) || $iso === '' || ($t = strtotime($iso)) === false) {
        return null;
    }
    return gmdate('Y-m-d H:i:s', $t);
}

/**
 * The membership that decides a user's access: one that grants access first (the latest period
 * end wins), else the most recently created. Public and static-free for tests.
 * @param array<int, array<string, mixed>> $memberships Whop Membership objects
 */
function pp_pick_membership(array $memberships): ?array
{
    $best = null;
    $rank = function (array $m): array {
        $grants = pp_member_active([
            'status' => (string) ($m['status'] ?? ''),
            'current_period_end' => pp_utc($m['current_period_end'] ?? null),
        ]);
        // Granting access: the latest period end. Otherwise the newest membership (its status is
        // the one to show: a fresh cancellation, not a years-old expiry).
        return [$grants ? 1 : 0, $grants ? (string) ($m['current_period_end'] ?? '9999') : (string) ($m['created_at'] ?? $m['updated_at'] ?? '')];
    };
    foreach ($memberships as $m) {
        if (is_array($m) && is_string($m['id'] ?? null) && ($best === null || $rank($m) > $rank($best))) {
            $best = $m;
        }
    }
    return $best;
}

/** A user's memberships with the business (company API key), newest first. */
function pp_whop_user_memberships(string $userId): array
{
    $json = pp_whop_api('/memberships', ['user_id' => $userId, 'first' => 50, 'order' => 'created_at', 'direction' => 'desc']);
    return is_array($json['data'] ?? null) ? $json['data'] : [];
}

/**
 * Write a user's access row from a Whop Membership object (or none: inactive). Email and name are
 * kept when the new values are empty (membership webhooks carry no email).
 */
function pp_store_membership(PDO $db, string $userId, ?array $m, string $email = '', string $name = ''): void
{
    $status = $m ? substr((string) ($m['status'] ?? 'inactive'), 0, 32) : 'inactive';
    $end = $m ? pp_utc($m['current_period_end'] ?? null) : null;
    $db->prepare(
        'INSERT INTO whop_memberships (whop_user_id, membership_id, email, name, status, plan_id, cancel_at_period_end, trial_ends_at, current_period_end)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE membership_id = VALUES(membership_id),
            email = IF(VALUES(email) = \'\', email, VALUES(email)), name = IF(VALUES(name) = \'\', name, VALUES(name)),
            status = VALUES(status), plan_id = VALUES(plan_id), cancel_at_period_end = VALUES(cancel_at_period_end),
            trial_ends_at = IF(VALUES(status) = \'trialing\', VALUES(trial_ends_at), trial_ends_at), current_period_end = VALUES(current_period_end)'
    )->execute([
        $userId,
        $m['id'] ?? null,
        mb_substr(strtolower(trim($email)), 0, 160),
        mb_substr(trim($name), 0, 120),
        $status,
        isset($m['variant_id']) ? (string) $m['variant_id'] : (isset($m['plan']['id']) ? (string) $m['plan']['id'] : null),
        !empty($m['cancel_at_period_end']) ? 1 : 0,
        $status === 'trialing' ? $end : null,   // a trial's period ends when the trial does
        $end,
    ]);
}

/** Re-read a user's memberships from Whop and store the one that decides access. */
function pp_whop_refresh_user(PDO $db, string $userId, string $email = '', string $name = ''): ?array
{
    $m = pp_pick_membership(pp_whop_user_memberships($userId));
    pp_store_membership($db, $userId, $m, $email, $name);
    return $m;
}

// ------------------------------------------------------------------------------- JSON POST helpers

/** The JSON body of a same-origin POST (Content-Type must be JSON: a plain cross-site form can't send that). */
function pp_json_body(): array
{
    $type = (string) ($_SERVER['CONTENT_TYPE'] ?? '');
    if (!str_starts_with(strtolower($type), 'application/json')) {
        throw new ApiError('Expected a JSON body', 415);
    }
    $origin = (string) ($_SERVER['HTTP_ORIGIN'] ?? '');
    if ($origin !== '' && parse_url($origin, PHP_URL_HOST) !== parse_url('//' . ($_SERVER['HTTP_HOST'] ?? ''), PHP_URL_HOST)) {
        throw new ApiError('Cross-site request refused', 403);
    }
    $raw = (string) file_get_contents('php://input');
    $data = strlen($raw) <= 8192 ? json_decode($raw, true) : null;
    if (!is_array($data)) {
        throw new ApiError('Invalid JSON body');
    }
    return $data;
}

/** Redirect and stop (the OAuth endpoints). */
function pp_redirect(string $url): never
{
    header('Cache-Control: no-store');
    header('Location: ' . $url, true, 302);
    exit;
}

require_once __DIR__ . '/membership.php';
