<?php
/**
 * Team name ↔ abbreviation maps (The Odds API quotes full names; SportsDataIO uses abbreviations).
 */
declare(strict_types=1);

const PP_TEAMS = [
    'NFL' => [
        'ARI' => 'Arizona Cardinals', 'ATL' => 'Atlanta Falcons', 'BAL' => 'Baltimore Ravens', 'BUF' => 'Buffalo Bills',
        'CAR' => 'Carolina Panthers', 'CHI' => 'Chicago Bears', 'CIN' => 'Cincinnati Bengals', 'CLE' => 'Cleveland Browns',
        'DAL' => 'Dallas Cowboys', 'DEN' => 'Denver Broncos', 'DET' => 'Detroit Lions', 'GB' => 'Green Bay Packers',
        'HOU' => 'Houston Texans', 'IND' => 'Indianapolis Colts', 'JAX' => 'Jacksonville Jaguars', 'KC' => 'Kansas City Chiefs',
        'LAC' => 'Los Angeles Chargers', 'LAR' => 'Los Angeles Rams', 'LV' => 'Las Vegas Raiders', 'MIA' => 'Miami Dolphins',
        'MIN' => 'Minnesota Vikings', 'NE' => 'New England Patriots', 'NO' => 'New Orleans Saints', 'NYG' => 'New York Giants',
        'NYJ' => 'New York Jets', 'PHI' => 'Philadelphia Eagles', 'PIT' => 'Pittsburgh Steelers', 'SEA' => 'Seattle Seahawks',
        'SF' => 'San Francisco 49ers', 'TB' => 'Tampa Bay Buccaneers', 'TEN' => 'Tennessee Titans', 'WAS' => 'Washington Commanders',
    ],
    'NBA' => [
        'ATL' => 'Atlanta Hawks', 'BOS' => 'Boston Celtics', 'BKN' => 'Brooklyn Nets', 'CHA' => 'Charlotte Hornets',
        'CHI' => 'Chicago Bulls', 'CLE' => 'Cleveland Cavaliers', 'DAL' => 'Dallas Mavericks', 'DEN' => 'Denver Nuggets',
        'DET' => 'Detroit Pistons', 'GSW' => 'Golden State Warriors', 'HOU' => 'Houston Rockets', 'IND' => 'Indiana Pacers',
        'LAC' => 'Los Angeles Clippers', 'LAL' => 'Los Angeles Lakers', 'MEM' => 'Memphis Grizzlies', 'MIA' => 'Miami Heat',
        'MIL' => 'Milwaukee Bucks', 'MIN' => 'Minnesota Timberwolves', 'NOP' => 'New Orleans Pelicans', 'NYK' => 'New York Knicks',
        'OKC' => 'Oklahoma City Thunder', 'ORL' => 'Orlando Magic', 'PHI' => 'Philadelphia 76ers', 'PHX' => 'Phoenix Suns',
        'POR' => 'Portland Trail Blazers', 'SAC' => 'Sacramento Kings', 'SAS' => 'San Antonio Spurs', 'TOR' => 'Toronto Raptors',
        'UTA' => 'Utah Jazz', 'WAS' => 'Washington Wizards',
    ],
];

/** Alternate spellings seen across providers → canonical abbreviation. */
const PP_TEAM_ALIASES = [
    'NFL' => ['WSH' => 'WAS', 'JAC' => 'JAX', 'LA' => 'LAR', 'OAK' => 'LV', 'SD' => 'LAC'],
    'NBA' => ['BRK' => 'BKN', 'NY' => 'NYK', 'GS' => 'GSW', 'NO' => 'NOP', 'SA' => 'SAS', 'PHO' => 'PHX', 'UTAH' => 'UTA', 'CHO' => 'CHA', 'LA Clippers' => 'LAC'],
];

function pp_team_abbr(string $sport, string $nameOrAbbr): ?string
{
    $s = trim($nameOrAbbr);
    if (isset(PP_TEAMS[$sport][strtoupper($s)])) {
        return strtoupper($s);
    }
    if (isset(PP_TEAM_ALIASES[$sport][$s])) {
        return PP_TEAM_ALIASES[$sport][$s];
    }
    if (isset(PP_TEAM_ALIASES[$sport][strtoupper($s)])) {
        return PP_TEAM_ALIASES[$sport][strtoupper($s)];
    }
    $found = array_search(strtolower($s), array_map('strtolower', PP_TEAMS[$sport]), true);
    return $found === false ? null : (string) $found;
}

/** Normalizes a player name for cross-provider matching: "Nikola Jokić Jr." → "nikola jokic". */
function pp_normalize_name(string $name): string
{
    $n = $name;
    if (class_exists('Normalizer')) {
        $n = (string) Normalizer::normalize($n, Normalizer::FORM_D);
        $n = (string) preg_replace('/\p{Mn}+/u', '', $n);
    } else {
        $t = @iconv('UTF-8', 'ASCII//TRANSLIT//IGNORE', $n);
        $n = $t === false ? $n : $t;
    }
    $n = strtolower($n);
    $n = (string) preg_replace('/[^a-z0-9 ]+/', '', $n);
    $n = (string) preg_replace('/\b(jr|sr|ii|iii|iv|v)\b/', '', $n);
    return trim((string) preg_replace('/\s+/', ' ', $n));
}
