<?php
/**
 * Shared subscriber community. GET lists rooms/messages; POST sends, reacts, reports, or moderates.
 * Access is always checked against the current signed-in Whop member/admin session.
 */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

function pp_community_identity(): array {
    $member = pp_current_member();
    if (!$member || empty($member['active'])) throw new ApiError('An active PropPulse membership is required', 401);
    return [
        'id' => !empty($member['isAdmin']) ? 'owner:1' : 'whop:' . (string) $member['uid'],
        'name' => !empty($member['isAdmin']) ? 'PropPulse Admin' : (trim((string) ($member['email'] ?? '')) ?: 'Member'),
        'admin' => !empty($member['isAdmin']),
    ];
}
function pp_community_rooms(PDO $db): array {
    $rooms = [
        ['general','Community Lobby','All-subscriber discussion','users'],
        ['nba','NBA','NBA props, games and analysis','basketball'],
        ['nfl','NFL','NFL props, games and analysis','football'],
        ['mlb','MLB','MLB props, games and analysis','baseball'],
        ['nhl','NHL','NHL props, games and analysis','hockey'],
        ['soccer','Soccer','Soccer props, games and analysis','goal'],
        ['ufc','UFC','UFC props and fight analysis','trophy'],
    ];
    $q = $db->prepare('INSERT IGNORE INTO community_rooms (room_key, name, description, sort_order) VALUES (?, ?, ?, ?)');
    foreach ($rooms as $i => $r) $q->execute([$r[0],$r[1],$r[2],$i]);
    return $rooms;
}
pp_run(function (): array {
    $db = pp_db();
    $who = pp_community_identity();
    pp_community_rooms($db);
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') {
        $room = pp_param('room', 'general');
        $after = pp_int_param('after', 0, 0, PHP_INT_MAX);
        $q = $db->prepare("SELECT m.id, m.room_key AS room, COALESCE(NULLIF(p.display_name,''), m.author_name) AS author, p.username AS authorUsername, p.avatar_url AS avatarUrl, m.body, m.created_at AS createdAt FROM community_messages m LEFT JOIN member_profiles p ON p.whop_user_id = CASE WHEN m.author_key IN ('admin:1','owner:1') THEN 'owner:1' ELSE SUBSTRING(m.author_key, 6) END WHERE m.room_key = ? AND m.deleted_at IS NULL AND m.id > ? ORDER BY m.id DESC LIMIT 60");
        $q->execute([$room, $after]);
        $messages = array_reverse($q->fetchAll());
        $r = $db->prepare('SELECT room_key AS id, name, description FROM community_rooms WHERE is_enabled = 1 ORDER BY sort_order');
        $r->execute();
        return ['ok'=>true,'rooms'=>$r->fetchAll(),'messages'=>$messages,'member'=>['id'=>$who['id'],'name'=>$who['name'],'admin'=>$who['admin']]];
    }
    $in = pp_json_body();
    $action = (string) ($in['action'] ?? 'send');
    if ($action === 'send') {
        $room = (string) ($in['room'] ?? 'general');
        $body = trim((string) ($in['body'] ?? ''));
        if (!preg_match('/^[a-z0-9_-]{2,24}$/', $room)) throw new ApiError('Invalid room', 422);
        if ($body === '' || mb_strlen($body) > 1000) throw new ApiError('Messages must contain 1–1000 characters', 422);
        $check = $db->prepare('SELECT is_banned, muted_until FROM community_members WHERE member_key = ?');
        $check->execute([$who['id']]);
        $status = $check->fetch();
        if ($status && (bool)$status['is_banned']) throw new ApiError('Your community access has been suspended', 403);
        if ($status && $status['muted_until'] && strtotime($status['muted_until'].' UTC') > time()) throw new ApiError('You are temporarily muted', 403);
        $rate = $db->prepare('SELECT COUNT(*) FROM community_messages WHERE author_key = ? AND created_at > UTC_TIMESTAMP() - INTERVAL 30 SECOND');
        $rate->execute([$who['id']]);
        if ((int)$rate->fetchColumn() >= 8) throw new ApiError('Slow down before sending another message', 429);
        $valid = $db->prepare('SELECT 1 FROM community_rooms WHERE room_key = ? AND is_enabled = 1');
        $valid->execute([$room]);
        if (!$valid->fetchColumn()) throw new ApiError('Room not found', 404);
        $q = $db->prepare('INSERT INTO community_messages (room_key, author_key, author_name, body) VALUES (?, ?, ?, ?)');
        $q->execute([$room,$who['id'],mb_substr($who['name'],0,80),$body]);
        return ['ok'=>true,'id'=>(int)$db->lastInsertId()];
    }
    if ($action === 'react') {
        $id = (int)($in['messageId'] ?? 0); $reaction = (string)($in['reaction'] ?? '');
        if (!in_array($reaction, ['👍','🔥','😂','💯','👀'], true)) throw new ApiError('Invalid reaction', 422);
        $exists = $db->prepare('SELECT id FROM community_messages WHERE id = ? AND deleted_at IS NULL');
        $exists->execute([$id]); if (!$exists->fetchColumn()) throw new ApiError('Message not found', 404);
        $q = $db->prepare('INSERT INTO community_reactions (message_id, member_key, reaction) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE reaction = VALUES(reaction)');
        $q->execute([$id,$who['id'],$reaction]); return ['ok'=>true];
    }
    if ($action === 'report') {
        $id=(int)($in['messageId']??0); $reason=trim((string)($in['reason']??''));
        if ($id<1 || $reason==='' || mb_strlen($reason)>300) throw new ApiError('Choose a reason for reporting this message',422);
        $q=$db->prepare('INSERT INTO community_reports (message_id, reporter_key, reason) VALUES (?, ?, ?)');
        $q->execute([$id,$who['id'],$reason]); return ['ok'=>true];
    }
    if ($action === 'delete' && $who['admin']) {
        $id=(int)($in['messageId']??0); $q=$db->prepare('UPDATE community_messages SET deleted_at = UTC_TIMESTAMP() WHERE id = ? AND deleted_at IS NULL');
        $q->execute([$id]); return ['ok'=>true];
    }
    if ($action === 'mute' && $who['admin']) {
        $target=trim((string)($in['memberId']??'')); $minutes=max(1,min(10080,(int)($in['minutes']??60)));
        if ($target==='' || strlen($target)>100) throw new ApiError('Invalid member',422);
        $q=$db->prepare('INSERT INTO community_members (member_key, muted_until) VALUES (?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE)) ON DUPLICATE KEY UPDATE muted_until = VALUES(muted_until)');
        $q->execute([$target,$minutes]); return ['ok'=>true];
    }
    if ($action === 'ban' && $who['admin']) {
        $target=trim((string)($in['memberId']??'')); if ($target==='' || strlen($target)>100) throw new ApiError('Invalid member',422);
        $q=$db->prepare('INSERT INTO community_members (member_key, is_banned) VALUES (?, 1) ON DUPLICATE KEY UPDATE is_banned = 1');
        $q->execute([$target]); return ['ok'=>true];
    }
    throw new ApiError('Unsupported community action', 403);
}, ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' ? 'GET' : 'POST', false);
