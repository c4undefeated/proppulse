<?php
/** Upload a small profile image for the signed-in Whop member. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';
pp_run(function (): array {
    $m=pp_current_member();
    if (!$m) throw new ApiError('Sign in to PropPulse to manage your profile.',401);
    // The owner authenticates through the separate signed admin session, not a Whop membership.
    if (!empty($m['isAdmin'])) $m['uid']='owner:1';
    elseif (empty($m['active']) || empty($m['uid'])) throw new ApiError('An active Whop membership is required',401);
    if (!isset($_FILES['avatar']) || !is_array($_FILES['avatar'])) throw new ApiError('Choose an image to upload.',422);
    $f=$_FILES['avatar'];
    if (($f['error']??UPLOAD_ERR_NO_FILE)!==UPLOAD_ERR_OK) throw new ApiError('The image upload did not complete.',422);
    if ((int)$f['size']>2*1024*1024) throw new ApiError('Profile photos must be 2 MB or smaller.',422);
    $info=@getimagesize((string)$f['tmp_name']);
    $mime=is_array($info)?(string)($info['mime']??''):'';
    $ext=['image/jpeg'=>'jpg','image/png'=>'png','image/webp'=>'webp'][$mime]??null;
    if (!$ext || !$info || $info[0]>3000 || $info[1]>3000) throw new ApiError('Use a JPG, PNG or WebP image up to 3000 × 3000 pixels.',422);
    $root=dirname(__DIR__).'/uploads/avatars';
    if (!is_dir($root) && !mkdir($root,0755,true) && !is_dir($root)) throw new ApiError('Photo storage is unavailable.',503);
    $name=bin2hex(random_bytes(20)).'.'.$ext;
    if (!move_uploaded_file((string)$f['tmp_name'],$root.'/'.$name)) throw new ApiError('Could not save the profile photo.',500);
    $url='/uploads/avatars/'.$name;
    $db=pp_db(); $uid=(string)$m['uid'];
    $db->prepare("INSERT INTO member_profiles (whop_user_id,display_name,username,avatar_url) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE avatar_url=VALUES(avatar_url)")
      ->execute([$uid,trim((string)($m['name']??$m['email']??''))?:'Owner',(!empty($m['isAdmin'])?'owner':'member_'.substr(hash('sha256',$uid),0,10)),$url]);
    return ['ok'=>true,'avatarUrl'=>$url];
},'POST',false);
