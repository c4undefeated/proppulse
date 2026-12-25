<?php
/**
 * First-touch marketing attribution regression tests.
 * Runs only against the explicitly disposable local MySQL database configured by CI.
 */
declare(strict_types=1);

$host = (string) getenv('PP_DB_HOST');
if (getenv('PP_DB_DISPOSABLE') !== '1' || !in_array($host, ['127.0.0.1', 'localhost', '::1'], true)) {
    fwrite(STDERR, "refusing: attribution tests require PP_DB_DISPOSABLE=1 and a local throwaway database\n");
    exit(2);
}
putenv('PP_USE_MOCK_DATA=false');
putenv('PP_SESSION_SECRET=' . str_repeat('a', 64));
require __DIR__ . '/../api/lib/bootstrap.php';
require_once __DIR__ . '/../api/lib/marketing-attribution.php';

$db = pp_db();
pp_marketing_attribution_schema($db);
$fails = 0;
$ran = 0;
$check = static function (string $name, bool $ok) use (&$fails, &$ran): void {
    $ran++;
    echo ($ok ? 'ok   ' : 'FAIL ') . $name . "\n";
    $fails += $ok ? 0 : 1;
};
$user = 'user_test' . bin2hex(random_bytes(5));
$clickA = bin2hex(random_bytes(16));
$clickB = bin2hex(random_bytes(16));
$eventA = 'evt_' . bin2hex(random_bytes(8));
$eventB = 'evt_' . bin2hex(random_bytes(8));
try {
    $db->prepare("INSERT INTO marketing_clicks (id,content_id,campaign,clicked_at,landing_path) VALUES (?,101,'education',UTC_TIMESTAMP(),'/')")->execute([$clickA]);
    $db->prepare("INSERT INTO marketing_clicks (id,content_id,campaign,clicked_at,landing_path) VALUES (?,202,'trial_offer',UTC_TIMESTAMP(),'/')")->execute([$clickB]);

    // Payment webhook can be processed before the OAuth callback establishes attribution.
    pp_marketing_paid_conversion($db, $eventA, $user);
    $q = $db->prepare('SELECT COUNT(*) FROM marketing_paid_events WHERE whop_user_id=?');
    $q->execute([$user]);
    $check('payment event is retained before registration attribution exists', (int) $q->fetchColumn() === 1);

    $_COOKIE['pp_marketing_click'] = pp_sign('pp_marketing_click', ['id' => $clickA, 'exp' => time() + 3600]);
    pp_marketing_attribute_user($db, $user);
    $q = $db->prepare('SELECT click_id,content_id,campaign,paid_events,first_paid_at FROM marketing_attributions WHERE whop_user_id=?');
    $q->execute([$user]);
    $first = $q->fetch(PDO::FETCH_ASSOC) ?: [];
    $check('OAuth attribution attaches the first click to immutable Whop identity',
        ($first['click_id'] ?? '') === $clickA && (int) ($first['content_id'] ?? 0) === 101 && ($first['campaign'] ?? '') === 'education');
    $check('out-of-order payment is reconciled onto the new attribution',
        (int) ($first['paid_events'] ?? 0) === 1 && !empty($first['first_paid_at']));
    $check('attribution cookie is cleared after successful attachment', !isset($_COOKIE['pp_marketing_click']));

    // A later click must not overwrite first touch.
    $_COOKIE['pp_marketing_click'] = pp_sign('pp_marketing_click', ['id' => $clickB, 'exp' => time() + 3600]);
    pp_marketing_attribute_user($db, $user);
    $q->execute([$user]);
    $second = $q->fetch(PDO::FETCH_ASSOC) ?: [];
    $check('later campaign click cannot overwrite first-touch attribution', ($second['click_id'] ?? '') === $clickA && ($second['campaign'] ?? '') === 'education');

    // Repeated webhook delivery ID is idempotent; a distinct payment event increments once.
    pp_marketing_paid_conversion($db, $eventA, $user);
    $q->execute([$user]);
    $duplicate = $q->fetch(PDO::FETCH_ASSOC) ?: [];
    $check('duplicate payment webhook ID does not increment conversions', (int) ($duplicate['paid_events'] ?? -1) === 1);
    pp_marketing_paid_conversion($db, $eventB, $user);
    $q->execute([$user]);
    $distinct = $q->fetch(PDO::FETCH_ASSOC) ?: [];
    $check('distinct payment webhook ID increments conversion event count once', (int) ($distinct['paid_events'] ?? -1) === 2);

    // Invalid identity or invalid signed cookie must not create attribution.
    $invalidUser = 'not-a-whop-user';
    $_COOKIE['pp_marketing_click'] = pp_sign('pp_marketing_click', ['id' => $clickB, 'exp' => time() + 3600]);
    pp_marketing_attribute_user($db, $invalidUser);
    $q2 = $db->prepare('SELECT COUNT(*) FROM marketing_attributions WHERE whop_user_id=?');
    $q2->execute([$invalidUser]);
    $check('invalid Whop identity is rejected', (int) $q2->fetchColumn() === 0);
    $_COOKIE['pp_marketing_click'] = 'tampered.invalid';
    pp_marketing_attribute_user($db, 'user_invalid' . bin2hex(random_bytes(3)));
    $q2->execute(['user_invalid']);
    $check('tampered signed click cookie is rejected', (int) $q2->fetchColumn() === 0);
} finally {
    unset($_COOKIE['pp_marketing_click']);
    $db->prepare('DELETE FROM marketing_attributions WHERE whop_user_id=?')->execute([$user]);
    $db->prepare('DELETE FROM marketing_paid_events WHERE whop_user_id=?')->execute([$user]);
    $db->prepare('DELETE FROM marketing_clicks WHERE id IN (?,?)')->execute([$clickA, $clickB]);
}
echo "\nmarketing attribution tests: $ran ran\n";
echo $fails ? "\n$fails FAILED\n" : "\nall passed\n";
exit($fails ? 1 : 0);
