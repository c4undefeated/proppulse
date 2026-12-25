<?php
/** Owner-controlled marketing review and Make.com dispatch. Platform credentials stay in Make.com. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    if (pp_admin_session() === null) throw new ApiError('Owner sign-in required', 401);
    $db = pp_db();
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_publish_log (
      id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      queue_id BIGINT UNSIGNED NOT NULL,
      action VARCHAR(16) NOT NULL,
      http_status SMALLINT NULL,
      detail VARCHAR(500) NOT NULL DEFAULT '',
      created_at DATETIME NOT NULL,
      KEY ix_marketing_publish_queue (queue_id, created_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    // Upgrade the queue created by PR #69 without dropping or rewriting existing drafts.
    $db->exec("ALTER TABLE marketing_content_queue MODIFY status ENUM('pending','approved','rejected','publishing','published','failed') NOT NULL DEFAULT 'pending'");

    $input = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($input)) throw new ApiError('Invalid publishing request.');
    $action = (string)($input['action'] ?? '');
    $id = filter_var($input['id'] ?? null, FILTER_VALIDATE_INT);
    if (!$id || $id < 1) throw new ApiError('A valid content ID is required.');

    if ($action === 'review') {
        $status = (string)($input['status'] ?? '');
        if (!in_array($status, ['approved','rejected'], true)) throw new ApiError('Review status must be approved or rejected.');
        $q = $db->prepare("UPDATE marketing_content_queue SET status=? WHERE id=? AND status IN ('pending','approved','rejected','failed')");
        $q->execute([$status, $id]);
        if ($q->rowCount() !== 1) throw new ApiError('This item cannot be reviewed in its current state.', 409);
        return ['ok'=>true,'status'=>$status];
    }
    if ($action !== 'publish') throw new ApiError('Unsupported publishing action.');

    $db->beginTransaction();
    try {
        $q = $db->prepare('SELECT id,campaign,title,caption,graphic_svg,graphic_url,source_json,status FROM marketing_content_queue WHERE id=? FOR UPDATE');
        $q->execute([$id]); $item=$q->fetch();
        if (!$item) throw new ApiError('Content item not found.', 404);
        if (!in_array($item['status'], ['approved','pending'], true)) throw new ApiError('Only pending or approved content can be published.', 409);
        $srow=$db->query('SELECT settings_json FROM marketing_settings WHERE id=1')->fetchColumn();
        $settings=is_string($srow)?json_decode($srow,true):null;
        if (!is_array($settings)) throw new ApiError('Marketing settings are not configured.', 409);
        if (!empty($settings['requireApproval']) && $item['status'] !== 'approved') throw new ApiError('Approve this draft before publishing.', 409);
        $url=trim((string)($settings['webhookUrl']??''));
        $host=strtolower((string)parse_url($url,PHP_URL_HOST));
        if (strtolower((string)parse_url($url,PHP_URL_SCHEME)) !== 'https' || !preg_match('/(^|\\.)make\\.com$/', $host)) {
            throw new ApiError('A valid HTTPS Make.com webhook must be saved first.', 409);
        }
        $channels=array_filter($settings['channels']??[],static fn($v)=>$v===true);
        if (!$channels) throw new ApiError('Select at least one publishing channel before dispatch.', 409);
        $db->prepare("UPDATE marketing_content_queue SET status='publishing' WHERE id=?")->execute([$id]);
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }

    $payload=json_encode([
        'event'=>'proppulse.content.publish',
        'content'=>['id'=>(int)$item['id'],'campaign'=>$item['campaign'],'title'=>$item['title'],'caption'=>str_replace('https://proppulse.nexacloudweb.com','https://proppulse.nexacloudweb.com/api/marketing-attribution.php?c='.(int)$item['id'],$item['caption']),'tracked_url'=>'https://proppulse.nexacloudweb.com/api/marketing-attribution.php?c='.(int)$item['id'],'graphic_svg'=>$item['graphic_svg'],'media_url'=>$item['graphic_svg'] !== '' ? $item['graphic_url'] : null,'source'=>json_decode($item['source_json'],true),'channels'=>array_keys($channels)],
        'sent_at'=>gmdate('c')
    ],JSON_UNESCAPED_SLASHES|JSON_UNESCAPED_UNICODE|JSON_THROW_ON_ERROR);
    $ctx=stream_context_create(['http'=>['method'=>'POST','header'=>"Content-Type: application/json\r\nAccept: application/json\r\n",'content'=>$payload,'timeout'=>12,'ignore_errors'=>true,'follow_location'=>0,'max_redirects'=>0]]);
    $response=@file_get_contents($url,false,$ctx);
    $status=0;
    foreach (($http_response_header??[]) as $header) if (preg_match('/^HTTP\\/\\S+\\s+(\\d{3})/', $header,$m)) $status=(int)$m[1];
    $ok=$response!==false && $status>=200 && $status<300;
    $detail=$ok?'Webhook accepted the dispatch request.':('Webhook request failed (HTTP '.$status.').');
    $db->prepare('UPDATE marketing_content_queue SET status=? WHERE id=? AND status=\'publishing\'')->execute([$ok?'published':'failed',$id]);
    $db->prepare('INSERT INTO marketing_publish_log (queue_id,action,http_status,detail,created_at) VALUES (?,?,?,?,UTC_TIMESTAMP())')->execute([$id,$ok?'published':'failed',$status,$detail]);
    if (!$ok) throw new ApiError($detail, 502);
    return ['ok'=>true,'status'=>'published','message'=>'Make.com accepted the publishing request. Confirm the platform post in your Make.com scenario.'];
}, 'POST', false);
