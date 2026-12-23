<?php
/** Owner-only marketing preferences. Secrets are stored server-side and never returned to the browser. */
declare(strict_types=1);
require __DIR__ . '/lib/bootstrap.php';

pp_run(function (): array {
    $admin = pp_admin_session();
    if ($admin === null) throw new ApiError('Owner sign-in required', 401);

    $db = pp_db();
    $db->exec("CREATE TABLE IF NOT EXISTS marketing_settings (
        id TINYINT UNSIGNED NOT NULL PRIMARY KEY,
        settings_json JSON NOT NULL,
        updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci");

    $defaults = [
        'campaigns' => [
            'daily_edge' => ['enabled' => false, 'time' => '16:00', 'timezone' => 'America/New_York'],
            'green_recap' => ['enabled' => false, 'time' => '23:30', 'timezone' => 'America/New_York'],
            'weekly_report' => ['enabled' => false, 'time' => '12:00', 'timezone' => 'America/New_York'],
        ],
        'webhookUrl' => '',
        'channels' => ['threads' => false, 'facebook' => false, 'x' => false, 'whop' => false],
        'requireApproval' => true,
    ];

    $input = json_decode((string) file_get_contents('php://input'), true);
    if (!is_array($input)) throw new ApiError('Invalid marketing request payload');
    if (($input['action'] ?? '') === 'load') {
        $q = $db->query('SELECT settings_json FROM marketing_settings WHERE id = 1');
        $raw = $q->fetchColumn();
        $settings = is_string($raw) ? json_decode($raw, true) : null;
        if (!is_array($settings)) $settings = $defaults;
        return ['ok' => true, 'authenticated' => true, 'settings' => array_replace_recursive($defaults, $settings)];
    }
    if (($input['action'] ?? '') !== 'save' || !is_array($input['settings'] ?? null)) {
        throw new ApiError('Invalid marketing settings payload');
    }
    $s = $input['settings'];
    $clean = $defaults;
    foreach (array_keys($defaults['campaigns']) as $key) {
        $c = $s['campaigns'][$key] ?? [];
        $time = (string) ($c['time'] ?? $defaults['campaigns'][$key]['time']);
        if (!preg_match('/^(?:[01]\\d|2[0-3]):[0-5]\\d$/', $time)) throw new ApiError('Campaign time must use HH:MM.');
        $clean['campaigns'][$key] = [
            'enabled' => (bool) ($c['enabled'] ?? false),
            'time' => $time,
            'timezone' => 'America/New_York',
        ];
    }
    $url = trim((string) ($s['webhookUrl'] ?? ''));
    if ($url !== '' && (!filter_var($url, FILTER_VALIDATE_URL) || strtolower((string) parse_url($url, PHP_URL_SCHEME)) !== 'https'
        || !str_contains(strtolower((string) parse_url($url, PHP_URL_HOST)), 'make.com'))) {
        throw new ApiError('Webhook must be an HTTPS Make.com URL.');
    }
    $clean['webhookUrl'] = $url;
    foreach (array_keys($defaults['channels']) as $channel) $clean['channels'][$channel] = (bool) ($s['channels'][$channel] ?? false);
    $clean['requireApproval'] = !empty($s['requireApproval']);

    $json = json_encode($clean, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR);
    $db->prepare('INSERT INTO marketing_settings (id, settings_json) VALUES (1, ?) ON DUPLICATE KEY UPDATE settings_json = VALUES(settings_json)')->execute([$json]);
    return ['ok' => true, 'authenticated' => true, 'settings' => $clean];
}, 'POST', false);
