<?php
/**
 * GET /api/me.php — who is signed in (never cached).
 *
 * 200 → { ok, authenticated, active, isAdmin, email, status, cancelAtPeriodEnd, trialEndsAt,
 *         currentPeriodEnd, checkoutUrl, manageUrl, signInAvailable }
 */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $m = pp_current_member();
    return [
        'ok' => true,
        'authenticated' => $m !== null,
        'active' => (bool) ($m['active'] ?? false),
        'isAdmin' => (bool) ($m['isAdmin'] ?? false),
        'email' => $m['email'] ?? null,
        'status' => $m['status'] ?? null,
        'cancelAtPeriodEnd' => (bool) ($m['cancelAtPeriodEnd'] ?? false),
        'trialEndsAt' => $m['trialEndsAt'] ?? null,
        'currentPeriodEnd' => $m['currentPeriodEnd'] ?? null,
        'checkoutUrl' => (string) WHOP_CHECKOUT_URL !== '' ? (string) WHOP_CHECKOUT_URL : null,
        'manageUrl' => 'https://whop.com/hub',
        'signInAvailable' => (string) WHOP_CLIENT_ID !== '' && pp_auth_ready(),
    ];
}, 'GET', false);
