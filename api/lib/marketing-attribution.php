<?php
/** First-touch marketing attribution for PropPulse campaigns. */
declare(strict_types=1);

function pp_marketing_attribution_schema(PDO $db): void
{
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_clicks (
      id CHAR(32) NOT NULL PRIMARY KEY,
      content_id BIGINT UNSIGNED NOT NULL,
      campaign VARCHAR(32) NOT NULL,
      clicked_at DATETIME NOT NULL,
      landing_path VARCHAR(255) NOT NULL DEFAULT '/',
      KEY ix_marketing_click_campaign (campaign, clicked_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_attributions (
      whop_user_id VARCHAR(64) NOT NULL PRIMARY KEY,
      click_id CHAR(32) NOT NULL,
      content_id BIGINT UNSIGNED NOT NULL,
      campaign VARCHAR(32) NOT NULL,
      attributed_at DATETIME NOT NULL,
      registered_at DATETIME NOT NULL,
      first_paid_at DATETIME NULL,
      paid_events INT UNSIGNED NOT NULL DEFAULT 0,
      KEY ix_marketing_attr_campaign (campaign, attributed_at),
      KEY ix_marketing_attr_click (click_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_paid_events (
      webhook_id VARCHAR(128) NOT NULL PRIMARY KEY,
      whop_user_id VARCHAR(64) NOT NULL,
      occurred_at DATETIME NOT NULL,
      KEY ix_marketing_paid_user (whop_user_id, occurred_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");
}

/** Attach a first-touch click to the immutable Whop identity; never overwrite an existing source. */
function pp_marketing_attribute_user(PDO $db, string $userId): void
{
    $click = pp_read_signed('pp_marketing_click');
    if (!preg_match('/^user_[A-Za-z0-9]+$/', $userId) || !is_array($click)
        || !preg_match('/^[a-f0-9]{32}$/', (string)($click['id'] ?? ''))) return;
    pp_marketing_attribution_schema($db);
    $q = $db->prepare('SELECT id,content_id,campaign FROM marketing_clicks WHERE id=?');
    $q->execute([$click['id']]);
    $row = $q->fetch();
    if (!$row) return;
    $db->prepare("INSERT IGNORE INTO marketing_attributions
      (whop_user_id,click_id,content_id,campaign,attributed_at,registered_at)
      VALUES (?,?,?,?,UTC_TIMESTAMP(),UTC_TIMESTAMP())")
      ->execute([$userId,$row['id'],(int)$row['content_id'],$row['campaign']]);

    // A payment webhook can arrive before the OAuth callback creates attribution.
    // Reconcile from the deduplicated event ledger so event ordering cannot lose conversions.
    $db->prepare("UPDATE marketing_attributions
      SET paid_events = (SELECT COUNT(*) FROM marketing_paid_events WHERE whop_user_id = ?),
          first_paid_at = (SELECT MIN(occurred_at) FROM marketing_paid_events WHERE whop_user_id = ?)
      WHERE whop_user_id = ?")
      ->execute([$userId,$userId,$userId]);

    pp_clear_cookie('pp_marketing_click');
}

/** Record one successful payment per verified Whop webhook delivery. */
function pp_marketing_paid_conversion(PDO $db, string $webhookId, string $userId): void
{
    if ($webhookId === '' || $userId === '') return;
    pp_marketing_attribution_schema($db);
    $db->beginTransaction();
    try {
        $insert=$db->prepare('INSERT IGNORE INTO marketing_paid_events (webhook_id,whop_user_id,occurred_at) VALUES (?,?,UTC_TIMESTAMP())');
        $insert->execute([mb_substr($webhookId,0,128),$userId]);
        if ($insert->rowCount() === 1) {
            $db->prepare('UPDATE marketing_attributions SET paid_events=paid_events+1, first_paid_at=COALESCE(first_paid_at,UTC_TIMESTAMP()) WHERE whop_user_id=?')
               ->execute([$userId]);
        }
        $db->commit();
    } catch (Throwable $e) {
        if ($db->inTransaction()) $db->rollBack();
        throw $e;
    }
}
