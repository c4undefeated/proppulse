<?php
/** Whop-authenticated PropPulse community profile. Whop remains the identity provider. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

function pp_profile_member(): array {
    $m = pp_current_member();
    if (!$m) throw new ApiError('Sign in to PropPulse to manage your profile.', 401);
    // The authenticated site owner uses the signed pp_admin session, not a Whop member ID.
    // Give the owner a stable internal profile key and bypass subscriber membership checks.
    if (!empty($m['isAdmin'])) $m['uid'] = 'owner:1';
    elseif (empty($m['active']) || empty($m['uid'])) throw new ApiError('An active Whop membership is required', 401);
    return $m;
}
function pp_profile_read(PDO $db, string $uid): array {
    $q=$db->prepare('SELECT display_name, username, bio, avatar_url, default_sport, odds_format, timezone FROM member_profiles WHERE whop_user_id = ?');
    $q->execute([$uid]); $p=$q->fetch();
    return $p ?: ['display_name'=>'','username'=>'','bio'=>'','avatar_url'=>null,'default_sport'=>'NBA','odds_format'=>'american','timezone'=>'America/New_York'];
}
pp_run(function (): array {
    $db=pp_db(); $m=pp_profile_member(); $uid=(string)$m['uid'];
    if (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') return ['ok'=>true,'profile'=>pp_profile_read($db,$uid)];
    $in=pp_json_body();
    $username=strtolower(trim((string)($in['username']??'')));
    $display=trim((string)($in['displayName']??''));
    $bio=trim((string)($in['bio']??''));
    $sport=(string)($in['defaultSport']??'NBA');
    $format=(string)($in['oddsFormat']??'american');
    $timezone=(string)($in['timezone']??'America/New_York');
    if (!preg_match('/^[a-z0-9_]{3,20}$/',$username)) throw new ApiError('Username must be 3–20 characters: letters, numbers or underscores.',422);
    if ($display==='' || mb_strlen($display)>40) throw new ApiError('Display name must contain 1–40 characters.',422);
    if (mb_strlen($bio)>160) throw new ApiError('Bio must be 160 characters or fewer.',422);
    if (!in_array($sport,['NBA','NFL','MLB','NHL','EPL','UFC'],true)) throw new ApiError('Invalid default league.',422);
    if (!in_array($format,['american','decimal'],true)) throw new ApiError('Invalid odds format.',422);
    try { new DateTimeZone($timezone); } catch (Throwable $e) { throw new ApiError('Invalid time zone.',422); }
    $check=$db->prepare('SELECT whop_user_id FROM member_profiles WHERE username = ? AND whop_user_id <> ?');
    $check->execute([$username,$uid]);
    if ($check->fetchColumn()) throw new ApiError('That username is already taken.',409);
    $db->prepare("INSERT INTO member_profiles (whop_user_id, display_name, username, bio, default_sport, odds_format, timezone) VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE display_name=VALUES(display_name), username=VALUES(username), bio=VALUES(bio), default_sport=VALUES(default_sport), odds_format=VALUES(odds_format), timezone=VALUES(timezone)")
      ->execute([$uid,$display,$username,$bio,$sport,$format,$timezone]);
    return ['ok'=>true,'profile'=>pp_profile_read($db,$uid)];
}, ($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET' ? 'GET' : 'POST', false);
