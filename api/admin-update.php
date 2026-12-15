<?php
/**
 * POST /api/admin-update.php  { currentPassword, newEmail?, newPassword? } — owner only.
 *
 * Changes the owner's email and/or password (row id = 1). The current password is required.
 * The pp_admin cookie is re-issued for the new values; every other admin session stops working.
 * 200 → { ok: true, email }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $row = pp_admin_session();
    if ($row === null) {
        throw new ApiError('Sign in as the owner first', 401);
    }
    $in = pp_json_body();
    if (!password_verify((string) ($in['currentPassword'] ?? ''), $row['password_hash'])) {
        throw new ApiError('Current password is incorrect', 403);
    }
    $email = strtolower(trim((string) ($in['newEmail'] ?? '')));
    $password = (string) ($in['newPassword'] ?? '');
    if ($email === '' && $password === '') {
        throw new ApiError('Nothing to change');
    }
    if ($email !== '' && (!filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 160)) {
        throw new ApiError('Enter a valid email address');
    }
    if ($password !== '' && (strlen($password) < 12 || strlen($password) > 72)) {
        throw new ApiError('Use a password of 12 to 72 characters');
    }
    $row['email'] = $email !== '' ? $email : $row['email'];
    $row['password_hash'] = $password !== '' ? password_hash($password, PASSWORD_BCRYPT) : $row['password_hash'];
    pp_db()->prepare('UPDATE admin_users SET email = ?, password_hash = ?, failed_attempts = 0, locked_until = NULL WHERE id = 1')
        ->execute([$row['email'], $row['password_hash']]);
    pp_issue_admin($row);
    return ['ok' => true, 'email' => strtolower($row['email'])];
}, 'POST', false);
