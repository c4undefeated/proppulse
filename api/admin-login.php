<?php
/**
 * POST /api/admin-login.php  { email, password } — the owner's sign-in for /admin.
 *
 * Only row id = 1 of admin_users can sign in. After 5 failed attempts the login locks for
 * 15 minutes. Failures always answer the same generic 401.
 * 200 → { ok: true, email } and the HTTP-only pp_admin cookie (24 hours).
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $in = pp_json_body();
    $email = strtolower(trim((string) ($in['email'] ?? '')));
    $password = (string) ($in['password'] ?? '');
    $db = pp_db();
    $row = pp_admin_row($db);
    $invalid = new ApiError('Invalid credentials', 401);

    if ($row === null) {
        // No owner configured: same answer, same work, nothing to lock.
        password_verify($password, '$2y$12$' . str_repeat('a', 53));
        throw $invalid;
    }
    if ($row['locked_until'] !== null && strtotime($row['locked_until'] . ' UTC') > time()) {
        throw new ApiError('Too many attempts. Try again in a few minutes.', 429);
    }
    $ok = password_verify($password, $row['password_hash']);   // always run: no timing hint about the email
    if (!$ok || $email === '' || !hash_equals(strtolower($row['email']), $email)) {
        $fails = (int) $row['failed_attempts'] + 1;
        if ($fails >= PP_ADMIN_MAX_FAILS) {
            $db->prepare('UPDATE admin_users SET failed_attempts = 0, locked_until = UTC_TIMESTAMP() + INTERVAL ' . PP_ADMIN_LOCK_MINUTES . ' MINUTE WHERE id = 1')->execute();
        } else {
            $db->prepare('UPDATE admin_users SET failed_attempts = ? WHERE id = 1')->execute([$fails]);
        }
        throw $invalid;
    }
    if (password_needs_rehash($row['password_hash'], PASSWORD_BCRYPT)) {
        $row['password_hash'] = password_hash($password, PASSWORD_BCRYPT);
        $db->prepare('UPDATE admin_users SET password_hash = ? WHERE id = 1')->execute([$row['password_hash']]);
    }
    $db->prepare('UPDATE admin_users SET failed_attempts = 0, locked_until = NULL WHERE id = 1')->execute();
    pp_issue_admin($row);
    return ['ok' => true, 'email' => strtolower($row['email'])];
}, 'POST', false);
