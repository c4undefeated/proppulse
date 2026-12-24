<?php
/** Owner-only aggregate funnel report. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/marketing-attribution.php';
pp_run(function (): array {
    if (pp_admin_session() === null) throw new ApiError('Owner sign-in required',401);
    $db=pp_db(); pp_marketing_attribution_schema($db);
    $clicks=$db->query("SELECT campaign,COUNT(*) clicks FROM marketing_clicks WHERE clicked_at >= UTC_TIMESTAMP()-INTERVAL 90 DAY GROUP BY campaign")->fetchAll();
    $regs=$db->query("SELECT campaign,COUNT(*) registrations,SUM(paid_events) paid_events FROM marketing_attributions WHERE attributed_at >= UTC_TIMESTAMP()-INTERVAL 90 DAY GROUP BY campaign")->fetchAll();
    $rows=[];
    foreach($clicks as $r) $rows[$r['campaign']]=['campaign'=>$r['campaign'],'clicks'=>(int)$r['clicks'],'registrations'=>0,'paid_events'=>0];
    foreach($regs as $r) { $k=$r['campaign']; if(!isset($rows[$k])) $rows[$k]=['campaign'=>$k,'clicks'=>0,'registrations'=>0,'paid_events'=>0]; $rows[$k]['registrations']=(int)$r['registrations']; $rows[$k]['paid_events']=(int)$r['paid_events']; }
    return ['ok'=>true,'window_days'=>90,'campaigns'=>array_values($rows)];
},'GET',false);
