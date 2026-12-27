<?php
/** GET /api/logout.php — sign out (subscriber and owner sessions) and return to the home page. */
declare(strict_types=1);

require __DIR__ . '/lib/bootstrap.php';

pp_clear_cookie('pp_session');
pp_clear_cookie('pp_admin');
pp_clear_cookie('pp_oauth');
header('Clear-Site-Data: "cache"');
$returnTo = (string)($_GET['pwa'] ?? '') === '1' ? '/?pwa=1' : '/';
pp_redirect($returnTo);
