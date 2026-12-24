<?php
/** Public campaign redirect; records a click and retains a signed first-touch token through Whop OAuth. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/marketing-attribution.php';
try {
    $id = filter_var($_GET['c'] ?? null, FILTER_VALIDATE_INT);
    if (!$id || $id < 1) { pp_redirect(rtrim((string)SITE_URL,'/').'/'); }
    $db = pp_db();
    pp_marketing_attribution_schema($db);
    $q = $db->prepare('SELECT id,campaign FROM marketing_content_queue WHERE id=?');
    $q->execute([$id]); $item=$q->fetch();
    if (!$item) { pp_redirect(rtrim((string)SITE_URL,'/').'/'); }
    $clickId=bin2hex(random_bytes(16));
    $db->prepare("INSERT INTO marketing_clicks (id,content_id,campaign,clicked_at,landing_path) VALUES (?,?,?,UTC_TIMESTAMP(),'/')")
       ->execute([$clickId,(int)$item['id'],(string)$item['campaign']]);
    pp_issue_signed('pp_marketing_click',['id'=>$clickId],30*86400);
    pp_redirect(rtrim((string)SITE_URL,'/').'/');
} catch (Throwable $e) {
    error_log('[PropPulse] marketing attribution click: '.$e->getMessage());
    pp_redirect(rtrim((string)SITE_URL,'/').'/');
}
