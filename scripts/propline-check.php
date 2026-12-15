<?php
/**
 * PropLine connectivity + coverage check. Calls PropLine once per supported league (6 requests),
 * the same bulk request the sync makes, and prints a Markdown report. It writes nothing anywhere
 * and never prints the API key. Used by .github/workflows/propline-check.yml; also runnable by hand:
 *
 *   PROPLINE_API_KEY=… php scripts/propline-check.php [--sport=NFL]
 *
 * The report covers: HTTP status and PropLine error codes, the response envelope, events (upcoming
 * vs live/finished), books and markets returned, normalized quotes per PropPulse market, and which
 * of the tracked roster players (database/tracked-players.json) appear in PropLine's feed.
 */
declare(strict_types=1);

$key = (string) getenv('PROPLINE_API_KEY');
if ($key === '') {
    fwrite(STDERR, "PROPLINE_API_KEY is not set in the environment.\n");
    exit(2);
}
define('PROPLINE_API_KEY', $key);
define('USE_MOCK_DATA', true); // never touch a database from this script

require __DIR__ . '/../api/lib/bootstrap.php';
require __DIR__ . '/../api/lib/sync.php';

$opts = getopt('', ['sport::']) ?: [];
$sports = isset($opts['sport']) ? [strtoupper((string) $opts['sport'])] : array_keys(PropLineProvider::SPORTS);
$roster = json_decode((string) file_get_contents(__DIR__ . '/../database/tracked-players.json'), true, 512, JSON_THROW_ON_ERROR);

$out = [];
$p = function (string $line = '') use (&$out): void {
    $out[] = $line;
};
$p('## PropLine check · ' . gmdate('Y-m-d H:i') . ' UTC');
$p();
$p('One bulk `/v1/sports/{sport}/odds` request per league. Nothing is written to any database.');
$p();

$failed = 0;
$quota = null;
$summary = [];
foreach ($sports as $sport) {
    $sk = PropLineProvider::SPORTS[$sport] ?? null;
    if ($sk === null) {
        continue;
    }
    $url = rtrim((string) PROPLINE_BASE, '/') . "/v1/sports/$sk/odds?" . http_build_query([
        'markets' => implode(',', array_keys(PropLineProvider::MARKETS[$sport])),
        'bookmakers' => implode(',', array_keys(PropLineProvider::BOOKS)),
    ]);
    $p("### $sport (`$sk`)");
    $ch = curl_init($url);
    $headers = [];
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 40,
        CURLOPT_ENCODING => '',
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'User-Agent: PropPulse-Check/1.0', 'X-API-Key: ' . $key],
        CURLOPT_HEADERFUNCTION => function ($ch, string $line) use (&$headers): int {
            $parts = explode(':', $line, 2);
            if (count($parts) === 2) {
                $headers[strtolower(trim($parts[0]))] = trim($parts[1]);
            }
            return strlen($line);
        },
    ]);
    $body = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $err = curl_error($ch);
    curl_close($ch);
    if (isset($headers['x-daily-remaining'])) {
        $quota = $headers['x-daily-remaining'] . ' of ' . ($headers['x-daily-limit'] ?? '?') . ' left today';
    }
    if ($body === false) {
        $p("- **Network error:** $err");
        $failed++;
        $summary[] = "| $sport | network error | | | | |";
        continue;
    }
    $json = json_decode((string) $body, true);
    if ($status !== 200) {
        $code = is_array($json) ? ($json['detail']['error'] ?? $json['error'] ?? (is_string($json['detail'] ?? null) ? $json['detail'] : '')) : '';
        $msg = is_array($json) ? (string) ($json['detail']['message'] ?? '') : '';
        $p("- **HTTP $status** `$code` " . substr(preg_replace('/https?:\S+/', '', $msg), 0, 160));
        $failed++;
        $summary[] = "| $sport | HTTP $status `$code` | | | | |";
        continue;
    }
    if (!is_array($json)) {
        $p('- **Response is not JSON.** First bytes: `' . substr((string) $body, 0, 80) . '`');
        $failed++;
        continue;
    }

    // Envelope + raw shape
    $isList = $json === [] || array_keys($json) === range(0, count($json) - 1);
    $p('- Envelope: ' . ($isList ? 'JSON array of ' . count($json) . ' events' : 'object with keys `' . implode('`, `', array_slice(array_keys($json), 0, 10)) . '`'));
    try {
        $quotes = PropLineProvider::parse($sport, $json);
    } catch (Throwable $e) {
        $p('- **Parser rejected the response:** ' . $e->getMessage());
        $failed++;
        $summary[] = "| $sport | parse error | | | | |";
        continue;
    }
    $events = $isList ? $json : ($json['data'] ?? $json['events'] ?? $json['odds'] ?? [$json]);
    $upcoming = $live = 0;
    $books = $markets = $lineTypes = $outcomeKeys = $eventKeys = [];
    $firstOutcomes = null;
    foreach ($events as $ev) {
        if (!is_array($ev)) {
            continue;
        }
        $eventKeys += array_flip(array_keys($ev));
        (($ev['live'] ?? false) || ($ev['completed'] ?? false)) ? $live++ : $upcoming++;
        foreach ($ev['bookmakers'] ?? [] as $bm) {
            $books[$bm['key'] ?? '?'] = true;
            foreach ($bm['markets'] ?? [] as $mk) {
                $markets[$mk['key'] ?? '?'] = ($markets[$mk['key'] ?? '?'] ?? 0) + count($mk['outcomes'] ?? []);
                $lineTypes[$mk['line_type'] ?? '(none)'] = true;
                foreach (array_slice($mk['outcomes'] ?? [], 0, 3) as $o) {
                    $outcomeKeys += array_flip(array_keys((array) $o));
                }
                $firstOutcomes ??= array_slice($mk['outcomes'] ?? [], 0, 2);
            }
        }
    }
    $p("- Events: $upcoming upcoming, $live live/finished (skipped)");
    $p('- Event fields: `' . implode('`, `', array_keys($eventKeys)) . '`');
    $p('- Books returned: ' . ($books ? '`' . implode('`, `', array_keys($books)) . '`' : 'none'));
    $p('- Markets returned (outcome rows): ' . ($markets ? implode(', ', array_map(fn ($k, $n) => "`$k` $n", array_keys($markets), $markets)) : 'none'));
    $missing = array_diff(array_keys(PropLineProvider::MARKETS[$sport]), array_keys($markets));
    if ($missing) {
        $p('- Requested markets with no rows right now: `' . implode('`, `', $missing) . '`');
    }
    $p('- line_type values: `' . implode('`, `', array_keys($lineTypes)) . '` · outcome fields: `' . implode('`, `', array_keys($outcomeKeys)) . '`');
    if ($firstOutcomes) {
        $p('- Sample outcomes: `' . json_encode($firstOutcomes, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) . '`');
    }
    $perMarket = [];
    foreach ($quotes as $q) {
        $perMarket[$q['market']] = ($perMarket[$q['market']] ?? 0) + 1;
    }
    $players = array_unique(array_column($quotes, 'player'));
    $p('- Normalized main-line quotes: ' . count($quotes) . ' for ' . count($players) . ' players'
        . ($perMarket ? ' (' . implode(', ', array_map(fn ($k, $n) => "$k $n", array_keys($perMarket), $perMarket)) . ')' : ''));

    // Roster matching (same normalization the sync uses)
    $feed = [];
    foreach ($players as $name) {
        $feed[pp_normalize_name($name)] = $name;
    }
    $found = $absent = [];
    foreach ($roster as $r) {
        if ($r['sport'] !== $sport) {
            continue;
        }
        $n = pp_normalize_name($r['name']);
        if (isset($feed[$n])) {
            $found[] = $r['name'];
            continue;
        }
        // Same last name in the feed = probably a spelling difference worth an alias
        $last = pp_normalize_name($r['lastName']);
        $near = array_values(array_filter($feed, fn ($full, $norm) => str_ends_with($norm, " $last"), ARRAY_FILTER_USE_BOTH));
        $absent[] = $r['name'] . ($near ? ' (feed has: ' . implode(', ', $near) . ')' : '');
    }
    $p('- Tracked players priced: ' . ($found ? implode(', ', $found) : 'none'));
    $p('- Tracked players not in feed now: ' . ($absent ? implode(', ', $absent) : 'none'));
    $p();
    $summary[] = sprintf('| %s | ok | %d | %d | %d | %d / %d |', $sport, $upcoming, count($quotes), count($players), count($found), count($found) + count($absent));
}


// Game-log probe (temporary): what /players/{id}/games returns for a few players. Prints dates,
// status and a few stats only.
$p('### Game-log probe');
foreach (['espn:4430539' => 'Brenton Strange', 'espn:4882093' => 'Bhayshul Tuten', 'espn:4432620' => 'Parker Washington'] as $pid => $name) {
    foreach ([$pid, $name] as $who) {
        $url = rtrim((string) PROPLINE_BASE, '/') . '/v1/sports/americanfootball_nfl/players/' . rawurlencode($who) . '/games?limit=5';
        $ch = curl_init($url);
        curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 30, CURLOPT_ENCODING => '',
            CURLOPT_HTTPHEADER => ['Accept: application/json', 'User-Agent: PropPulse-Check/1.0', 'X-API-Key: ' . $key]]);
        $body = curl_exec($ch);
        $st = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        curl_close($ch);
        $j = json_decode((string) $body, true);
        $p("- `$who` → HTTP $st · player_id " . json_encode($j['player_id'] ?? null) . (is_array($j) && isset($j['detail']) ? ' · ' . substr(json_encode($j['detail']), 0, 200) : ''));
        foreach ((array) ($j['games'] ?? []) as $g) {
            $s = (array) ($g['stats'] ?? []);
            $p(sprintf('  - %s · %s · %s · %s vs %s · rec %s · rec_yds %s · targets %s · %d stat types',
                $g['commence_time'] ?? '?', $g['status'] ?? '?', $g['season_type'] ?? '?', $g['team_abbr'] ?? '?', $g['opponent_abbr'] ?? '?',
                json_encode($s['receptions'] ?? null), json_encode($s['receiving_yards'] ?? null), json_encode($s['receiving_targets'] ?? $s['targets'] ?? null), count($s)));
        }
    }
}
$p();

array_splice($out, 4, 0, [
    '| League | Request | Upcoming events | Main-line quotes | Players in feed | Tracked players priced |',
    '| --- | --- | --- | --- | --- | --- |',
    ...$summary,
    '',
    'PropLine quota: ' . ($quota ?? 'not reported'),
    '',
]);
echo implode("\n", $out) . "\n";
exit($failed === count($sports) ? 1 : 0);
