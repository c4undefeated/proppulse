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
    'MLB' => [
        'ARI' => 'Arizona Diamondbacks', 'ATH' => 'Athletics', 'ATL' => 'Atlanta Braves', 'BAL' => 'Baltimore Orioles',
        'BOS' => 'Boston Red Sox', 'CHC' => 'Chicago Cubs', 'CWS' => 'Chicago White Sox', 'CIN' => 'Cincinnati Reds',
        'CLE' => 'Cleveland Guardians', 'COL' => 'Colorado Rockies', 'DET' => 'Detroit Tigers', 'HOU' => 'Houston Astros',
        'KC' => 'Kansas City Royals', 'LAA' => 'Los Angeles Angels', 'LAD' => 'Los Angeles Dodgers', 'MIA' => 'Miami Marlins',
        'MIL' => 'Milwaukee Brewers', 'MIN' => 'Minnesota Twins', 'NYM' => 'New York Mets', 'NYY' => 'New York Yankees',
        'PHI' => 'Philadelphia Phillies', 'PIT' => 'Pittsburgh Pirates', 'SD' => 'San Diego Padres', 'SEA' => 'Seattle Mariners',
        'SF' => 'San Francisco Giants', 'STL' => 'St. Louis Cardinals', 'TB' => 'Tampa Bay Rays', 'TEX' => 'Texas Rangers',
        'TOR' => 'Toronto Blue Jays', 'WSH' => 'Washington Nationals',
    ],
    'NHL' => [
        'ANA' => 'Anaheim Ducks', 'BOS' => 'Boston Bruins', 'BUF' => 'Buffalo Sabres', 'CAR' => 'Carolina Hurricanes',
        'CBJ' => 'Columbus Blue Jackets', 'CGY' => 'Calgary Flames', 'CHI' => 'Chicago Blackhawks', 'COL' => 'Colorado Avalanche',
        'DAL' => 'Dallas Stars', 'DET' => 'Detroit Red Wings', 'EDM' => 'Edmonton Oilers', 'FLA' => 'Florida Panthers',
        'LAK' => 'Los Angeles Kings', 'MIN' => 'Minnesota Wild', 'MTL' => 'Montréal Canadiens', 'NJD' => 'New Jersey Devils',
        'NSH' => 'Nashville Predators', 'NYI' => 'New York Islanders', 'NYR' => 'New York Rangers', 'OTT' => 'Ottawa Senators',
        'PHI' => 'Philadelphia Flyers', 'PIT' => 'Pittsburgh Penguins', 'SEA' => 'Seattle Kraken', 'SJS' => 'San Jose Sharks',
        'STL' => 'St Louis Blues', 'TBL' => 'Tampa Bay Lightning', 'TOR' => 'Toronto Maple Leafs', 'UTA' => 'Utah Mammoth',
        'VAN' => 'Vancouver Canucks', 'VGK' => 'Vegas Golden Knights', 'WPG' => 'Winnipeg Jets', 'WSH' => 'Washington Capitals',
    ],
    'EPL' => [
        'ARS' => 'Arsenal', 'AVL' => 'Aston Villa', 'BOU' => 'Bournemouth', 'BRE' => 'Brentford', 'BHA' => 'Brighton and Hove Albion',
        'BUR' => 'Burnley', 'CHE' => 'Chelsea', 'CRY' => 'Crystal Palace', 'EVE' => 'Everton', 'FUL' => 'Fulham',
        'LEE' => 'Leeds United', 'LIV' => 'Liverpool', 'MCI' => 'Manchester City', 'MUN' => 'Manchester United',
        'NEW' => 'Newcastle United', 'NFO' => 'Nottingham Forest', 'SUN' => 'Sunderland', 'TOT' => 'Tottenham Hotspur',
        'WHU' => 'West Ham United', 'WOL' => 'Wolverhampton Wanderers',
    ],
    'UFC' => [],
];

/** Alternate spellings seen across providers → canonical abbreviation. */
const PP_TEAM_ALIASES = [
    'NFL' => ['WSH' => 'WAS', 'JAC' => 'JAX', 'LA' => 'LAR', 'OAK' => 'LV', 'SD' => 'LAC'],
    'MLB' => ['OAK' => 'ATH', 'Oakland Athletics' => 'ATH', 'CHW' => 'CWS', 'WAS' => 'WSH', 'AZ' => 'ARI', 'KCR' => 'KC', 'SDP' => 'SD', 'SFG' => 'SF', 'TBR' => 'TB'],
    'NHL' => ['Montreal Canadiens' => 'MTL', 'St. Louis Blues' => 'STL', 'Utah Hockey Club' => 'UTA', 'LA Kings' => 'LAK', 'NJ' => 'NJD', 'TB' => 'TBL', 'SJ' => 'SJS', 'LA' => 'LAK', 'WAS' => 'WSH'],
    'EPL' => ['Brighton' => 'BHA', 'Man City' => 'MCI', 'Man United' => 'MUN', 'Manchester Utd' => 'MUN', 'Newcastle' => 'NEW', "Nott'm Forest" => 'NFO', 'Spurs' => 'TOT', 'Tottenham' => 'TOT', 'West Ham' => 'WHU', 'Wolves' => 'WOL', 'Leeds' => 'LEE', 'AFC Bournemouth' => 'BOU'],
    'UFC' => [],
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
