<?php
/**
 * GET /api/me.php — who is signed in (never cached).
 *
 * 200 → { ok, authenticated, active, isAdmin, email, status, cancelAtPeriodEnd, trialEndsAt,
 *         currentPeriodEnd, checkoutUrl, manageUrl, signInAvailable, membershipCheckedAt,
 *         membershipCheckFailed, reconciled }
 *
 * A signed-in member whose stored membership looks inactive is re-checked with Whop first (at
 * most once per user per 10 minutes, api/lib/membership.php), so a missed renewal webhook never
 * sends a paying customer to checkout. reconciled: whether Whop was asked during this request.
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
        'membershipCheckedAt' => $m['membershipCheckedAt'] ?? null,
        'membershipCheckFailed' => (bool) ($m['membershipCheckFailed'] ?? false),
        'reconciled' => (bool) ($m['reconcile']['checked'] ?? false),
        'refreshAvailable' => $m !== null && !($m['isAdmin'] ?? false) && pp_whop_api_ready(),
    ];
}, 'GET', false);
