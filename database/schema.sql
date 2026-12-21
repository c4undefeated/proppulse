-- =============================================================================================
-- PropPulse — MySQL 8 / MariaDB 10.3+ schema (20i StackCP compatible)
--
-- Import in StackCP → phpMyAdmin → Import, or:
--   mysql -h <host> -u <user> -p <database> < database/schema.sql
-- Then optionally load the demo dataset:
--   php database/seed-mock.php
--
-- Upgrading a database created before the multi-league release? Run
--   database/migrations/002_multi_league.sql
-- instead of re-importing this file.
--
-- Idempotent & additive: every table is CREATE TABLE IF NOT EXISTS with its keys inline, so it
-- is safe to run on every deploy. api/migrate.php (called by .github/workflows/deploy.yml) runs it
-- and also upgrades existing tables in place: it adds missing columns and keys and widens ENUMs, and
-- never drops or truncates. Only CREATE TABLE IF NOT EXISTS, CREATE INDEX and SET statements are
-- allowed in this file; migrate.php refuses anything else.
--
-- Times are stored in UTC (the API sets the session time_zone to +00:00).
-- =============================================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

-- ---------------------------------------------------------------------------------------------
-- players: every player seen by the sync (league-wide, so defense rankings can be computed);
-- is_tracked = 1 marks the ones shown in the app.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS players (
  id                VARCHAR(64)   NOT NULL,                     -- slug, e.g. "chase" or "sdio-nfl-22564"
  sport             ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  first_name        VARCHAR(48)   NOT NULL,
  last_name         VARCHAR(48)   NOT NULL,
  full_name         VARCHAR(96)   NOT NULL,
  team              VARCHAR(4)    NOT NULL,
  team_name         VARCHAR(64)   NOT NULL DEFAULT '',
  position          VARCHAR(4)    NOT NULL,
  jersey            SMALLINT UNSIGNED NULL,
  height            VARCHAR(8)    NULL,                         -- 6'4"
  weight            SMALLINT UNSIGNED NULL,                     -- lbs
  status            ENUM('Active','Questionable','Doubtful','Out') NOT NULL DEFAULT 'Active',
  injury_label      VARCHAR(40)   NULL,                         -- injury report wording, e.g. "Questionable", "15-Day-IL", "Doubtful (25%)"
  injury_note       VARCHAR(160)  NULL,                         -- e.g. "Ankle", "Hamstring · left"
  injury_return     DATE          NULL,                         -- expected return, when the report gives one
  injury_since      DATETIME      NULL,                         -- UTC, since when the current status holds
  injury_source     VARCHAR(16)   NULL,                         -- espn | nba_official | fpl | fotmob | conference_report
  team_color        CHAR(7)       NOT NULL DEFAULT '#334155',
  team_color_alt    CHAR(7)       NOT NULL DEFAULT '#94A3B8',
  markets           VARCHAR(255)  NOT NULL DEFAULT '',          -- CSV of stat keys offered, e.g. "rec_yds,receptions,tds"
  is_tracked        TINYINT(1)    NOT NULL DEFAULT 0,
  sort_order        SMALLINT      NOT NULL DEFAULT 100,
  sdio_player_id    INT UNSIGNED  NULL,                         -- SportsDataIO PlayerID
  odds_api_name     VARCHAR(96)   NULL,                         -- name as quoted in The Odds API outcome.description
  propline_id       VARCHAR(32)   NULL,                         -- PropLine's stable player id, e.g. "nba:1641709"
  auto_tracked      TINYINT(1)    NOT NULL DEFAULT 0,           -- 1 = added automatically because PropLine priced him
  logs_synced_at    DATETIME      NULL,                         -- UTC, last PropLine game-log refresh
  logs_error        VARCHAR(160)  NULL,                         -- why the last game-log read failed (HTTP 404, network …); NULL after a good one
  next_opponent     VARCHAR(4)    NULL,
  next_home         TINYINT(1)    NULL,
  next_game_at      DATETIME      NULL,                         -- UTC
  next_opponent_name VARCHAR(64) NULL,                         -- UFC: opponent's full name
  next_event        VARCHAR(48)   NULL,                         -- e.g. "UFC 324", "Opening Day"
  next_event_id     VARCHAR(32)   NULL,                         -- PropLine event id of the next game (live leg tracking)
  created_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_players_sdio (sport, sdio_player_id),
  UNIQUE KEY uq_players_propline (sport, propline_id),
  KEY ix_players_tracked (is_tracked, sport),
  KEY ix_players_team (sport, team),
  KEY ix_players_odds_name (sport, odds_api_name),
  KEY ix_players_search (is_tracked, last_name),           -- /api/search-players.php prefix matches
  KEY ix_players_full_name (full_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- player_splits: the "With / Without" toggle pills shown above the chart.
-- A teammate split with teammate_player_id is recomputed by the sync from box scores
-- (absent = no log / zero minutes that date). "wo-keydef" is always added by the API.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS player_splits (
  id                  INT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id           VARCHAR(64)  NOT NULL,
  split_id            VARCHAR(64)  NOT NULL,                    -- e.g. "wo-chase"
  label               VARCHAR(96)  NOT NULL,                    -- e.g. "W/O Ja'Marr Chase"
  kind                ENUM('teammate','defender') NOT NULL DEFAULT 'teammate',
  teammate_player_id  VARCHAR(64)  NULL,
  sort_order          SMALLINT     NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_split (player_id, split_id),
  CONSTRAINT fk_split_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- player_game_logs: one row per player per game (box score).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS player_game_logs (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id        VARCHAR(64)   NOT NULL,
  sport            ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  season           SMALLINT UNSIGNED NOT NULL,
  week             TINYINT UNSIGNED NULL,                      -- NFL only
  game_date        DATE          NOT NULL,
  team             VARCHAR(4)    NOT NULL,
  opponent         VARCHAR(4)    NOT NULL,
  position         VARCHAR(4)    NOT NULL,                     -- position played (drives defense-vs-position)
  is_home          TINYINT(1)    NOT NULL DEFAULT 0,
  result           VARCHAR(16)   NOT NULL DEFAULT '',          -- "W 27-20", "W 4-3 OT", "D 1-1", "W KO/TKO R2"
  minutes          DECIMAL(4,1)  NULL,                         -- NBA/EPL minutes, NHL TOI, UFC fight time
  snaps            SMALLINT UNSIGNED NULL,                     -- NFL offensive snaps, MLB plate appearances / pitch count
  snap_pct         TINYINT UNSIGNED NULL,
  pass_yds         SMALLINT      NULL,
  pass_tds         TINYINT UNSIGNED NULL,
  rush_yds         SMALLINT      NULL,
  rec_yds          SMALLINT      NULL,
  receptions       TINYINT UNSIGNED NULL,
  tds              TINYINT UNSIGNED NULL,                      -- rushing + receiving TDs (anytime TD)
  pts              TINYINT UNSIGNED NULL,
  reb              TINYINT UNSIGNED NULL,
  ast              TINYINT UNSIGNED NULL,
  threes           TINYINT UNSIGNED NULL,
  stl              TINYINT UNSIGNED NULL,                      -- NBA steals
  blk              TINYINT UNSIGNED NULL,                      -- NBA blocks
  tov              TINYINT UNSIGNED NULL,                      -- NBA turnovers
  -- MLB (hitters: total_bases/hits/rbis; starting pitchers: strikeouts/outs/hits_allowed)
  total_bases      TINYINT UNSIGNED NULL,
  hits             TINYINT UNSIGNED NULL,
  rbis             TINYINT UNSIGNED NULL,
  strikeouts       TINYINT UNSIGNED NULL,
  outs             TINYINT UNSIGNED NULL,
  hits_allowed     TINYINT UNSIGNED NULL,
  -- NHL
  sog              TINYINT UNSIGNED NULL,
  points           TINYINT UNSIGNED NULL,
  nhl_ast          TINYINT UNSIGNED NULL,
  -- EPL
  sot              TINYINT UNSIGNED NULL,
  shots            TINYINT UNSIGNED NULL,
  goals            TINYINT UNSIGNED NULL,
  -- UFC
  sig_strikes      SMALLINT UNSIGNED NULL,
  takedowns        TINYINT UNSIGNED NULL,
  opp_key_def_out  TINYINT(1)    NOT NULL DEFAULT 0,           -- opponent's top defender inactive (manual / injury feed)
  absences         VARCHAR(255)  NOT NULL DEFAULT '',          -- CSV of active split ids, e.g. "wo-chase,wo-keydef"
  source           ENUM('mock','sportsdataio','manual','propline') NOT NULL DEFAULT 'sportsdataio',
  created_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at       TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_log_player_date (player_id, game_date),
  KEY ix_log_player_recent (player_id, game_date),
  KEY ix_log_defense (sport, season, opponent, position, game_date),
  KEY ix_log_team_date (sport, team, game_date),
  CONSTRAINT fk_log_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- team_defense_rankings: long format, one row per team × position × stat × season.
-- rank_value 1 = allows the fewest (toughest), N = allows the most (softest).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_defense_rankings (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  sport             ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  season            SMALLINT UNSIGNED NOT NULL,
  team              VARCHAR(4)    NOT NULL,
  position          VARCHAR(4)    NOT NULL,
  stat              VARCHAR(16)   NOT NULL,
  allowed_per_game  DECIMAL(7,2)  NULL,
  games             SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  rank_value        TINYINT UNSIGNED NOT NULL,
  updated_at        TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_def (sport, season, team, position, stat),
  KEY ix_def_lookup (sport, team, position)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- prop_odds_snapshots: every price captured from every book on every sync run.
-- The API serves the latest row per player × market × book.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prop_odds_snapshots (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id       VARCHAR(64)   NOT NULL,
  market          VARCHAR(16)   NOT NULL,
  book            VARCHAR(16)   NOT NULL,                      -- fanduel, draftkings, betmgm, fanatics, caesars, bet365, pinnacle
  event_id        VARCHAR(64)   NOT NULL,
  commence_time   DATETIME      NOT NULL,                      -- UTC
  line            DECIMAL(6,1)  NOT NULL,
  over_odds       SMALLINT      NOT NULL,                      -- American
  under_odds      SMALLINT      NOT NULL,
  captured_at     DATETIME      NOT NULL,                      -- UTC
  source          VARCHAR(16)   NOT NULL DEFAULT 'oddsapi',    -- oddsapi | propline | mock
  PRIMARY KEY (id),
  UNIQUE KEY uq_snapshot (player_id, market, book, event_id, captured_at),
  KEY ix_snap_latest (player_id, market, book, captured_at),
  KEY ix_snap_event (event_id),
  KEY ix_snap_commence (commence_time),
  CONSTRAINT fk_snap_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- line_movements: consensus line per player × market × event over time (first row = open).
-- Written once per sync run, only when the consensus line or sharp price changed.
-- ---------------------------------------------------------------------------------------------
-- Latest quote per player / market / book / event (one row each, upserted by every odds sync).
-- The app reads current prices from here: prop_odds_snapshots keeps every 15-minute capture and
-- grows by ~1M rows a day, which made ranking "latest per book" on each request take 20 s+.
CREATE TABLE IF NOT EXISTS prop_odds_current (
  player_id       VARCHAR(64)   NOT NULL,
  market          VARCHAR(16)   NOT NULL,
  book            VARCHAR(16)   NOT NULL,
  event_id        VARCHAR(64)   NOT NULL,
  commence_time   DATETIME      NOT NULL,                      -- UTC
  line            DECIMAL(6,1)  NOT NULL,
  over_odds       SMALLINT      NOT NULL,
  under_odds      SMALLINT      NOT NULL,
  captured_at     DATETIME      NOT NULL,                      -- UTC
  source          VARCHAR(16)   NOT NULL DEFAULT 'propline',
  PRIMARY KEY (player_id, market, book, event_id),
  KEY ix_cur_commence (commence_time),
  KEY ix_cur_captured (captured_at),
  CONSTRAINT fk_cur_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS line_movements (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  player_id       VARCHAR(64)   NOT NULL,
  market          VARCHAR(16)   NOT NULL,
  event_id        VARCHAR(64)   NOT NULL,
  captured_at     DATETIME      NOT NULL,                      -- UTC
  line            DECIMAL(6,1)  NOT NULL,
  over_odds       SMALLINT      NOT NULL,
  under_odds      SMALLINT      NOT NULL,
  book_count      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_move (player_id, market, event_id, captured_at),
  KEY ix_move_series (player_id, market, event_id, captured_at),
  CONSTRAINT fk_move_player FOREIGN KEY (player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- prop_closing_lines: one pre-game row per player × market × event, kept for model backtesting
-- (api/lib/backtest.php). Written by every odds sync from quotes captured at or before the start;
-- the raw quotes are pruned within days, this table is small (one row per prop) and is kept.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS prop_closing_lines (
  player_id       VARCHAR(64)   NOT NULL,
  sport           ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  market          VARCHAR(16)   NOT NULL,
  event_id        VARCHAR(64)   NOT NULL,
  commence_time   DATETIME      NOT NULL,                      -- UTC
  home_abbr       VARCHAR(8)    NULL,                          -- the game's teams when the price was archived
  away_abbr       VARCHAR(8)    NULL,                          -- (outcome matching; games rows are pruned)
  line            DECIMAL(6,1)  NOT NULL,                      -- consensus (Pinnacle's when quoted)
  sharp_line      DECIMAL(6,1)  NULL,                          -- Pinnacle
  sharp_over      SMALLINT      NULL,
  sharp_under     SMALLINT      NULL,
  best_over       SMALLINT      NOT NULL,                      -- best price at the consensus line
  best_over_book  VARCHAR(16)   NOT NULL,
  best_under      SMALLINT      NOT NULL,
  best_under_book VARCHAR(16)   NOT NULL,
  books           TINYINT UNSIGNED NOT NULL DEFAULT 0,
  captured_at     DATETIME      NOT NULL,                      -- UTC, latest pre-game capture used
  PRIMARY KEY (player_id, market, event_id),
  KEY ix_close_time (commence_time),
  KEY ix_close_sport (sport, commence_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- correlated_pairs: curated same-game stacks (co-hit rates are computed live from the logs).
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS correlated_pairs (
  id            VARCHAR(64)   NOT NULL,
  label         VARCHAR(96)   NOT NULL,
  note          VARCHAR(255)  NOT NULL DEFAULT '',
  a_player_id   VARCHAR(64)   NOT NULL,
  a_market      VARCHAR(16)   NOT NULL,
  a_side        ENUM('over','under') NOT NULL DEFAULT 'over',
  b_player_id   VARCHAR(64)   NOT NULL,
  b_market      VARCHAR(16)   NOT NULL,
  b_side        ENUM('over','under') NOT NULL DEFAULT 'over',
  is_active     TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order    SMALLINT      NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY ix_pair_a (a_player_id),
  KEY ix_pair_b (b_player_id),
  CONSTRAINT fk_pair_a FOREIGN KEY (a_player_id) REFERENCES players (id) ON DELETE CASCADE,
  CONSTRAINT fk_pair_b FOREIGN KEY (b_player_id) REFERENCES players (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- sync_runs: audit log for the cron job (also used to show "last updated").
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_runs (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  started_at    DATETIME      NOT NULL,
  finished_at   DATETIME      NULL,
  sport         VARCHAR(8)    NOT NULL,
  provider      VARCHAR(24)   NOT NULL,                        -- oddsapi | sportsdataio | propline | defense
  status        ENUM('running','ok','partial','error','skipped') NOT NULL DEFAULT 'running',
  requests      SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  rows_written  INT UNSIGNED  NOT NULL DEFAULT 0,
  quota_remaining INT NULL,                                    -- The Odds API x-requests-remaining
  message       TEXT          NULL,
  PRIMARY KEY (id),
  KEY ix_sync_recent (provider, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET FOREIGN_KEY_CHECKS = 1;

-- ---------------------------------------------------------------------------------------------
-- live_event_stats: PropLine's box score for one game, cached for live leg tracking
-- (api/live-stats.php). A game in progress is re-read at most once a minute; a final one never.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS live_event_stats (
  sport         ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  event_id      VARCHAR(32)   NOT NULL,
  status        VARCHAR(16)   NOT NULL DEFAULT '',           -- upcoming | in_progress | final | postponed | … ('' = unknown)
  home_team     VARCHAR(64)   NOT NULL DEFAULT '',
  away_team     VARCHAR(64)   NOT NULL DEFAULT '',
  home_score    SMALLINT      NULL,
  away_score    SMALLINT      NULL,
  players       MEDIUMTEXT    NULL,                          -- JSON {playerId: {statKey: value}} for tracked players
  error         VARCHAR(255)  NULL,                          -- last fetch error, if any
  quota_left    INT           NULL,                          -- PropLine's x-daily-remaining after the fetch
  fetched_at    DATETIME      NOT NULL,                      -- UTC
  PRIMARY KEY (sport, event_id),
  KEY ix_live_fetched (fetched_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- games + game_lines: the schedule and the moneyline / spread / total per book (Games tab).
-- Both come from the same bulk PropLine /odds request the prop sync makes (no extra quota);
-- status and scores from PropLine /scores while games are on. A line's first stored value is
-- kept as its open; once a game starts, its last pre-game lines stay as the closing line.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS games (
  sport         ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  event_id      VARCHAR(32)   NOT NULL,                      -- PropLine event id
  home_team     VARCHAR(64)   NOT NULL,
  away_team     VARCHAR(64)   NOT NULL,
  home_abbr     VARCHAR(4)    NOT NULL DEFAULT '',
  away_abbr     VARCHAR(4)    NOT NULL DEFAULT '',
  commence_time DATETIME      NOT NULL,                      -- UTC
  status        VARCHAR(16)   NOT NULL DEFAULT 'upcoming',   -- upcoming | in_progress | final | postponed | cancelled | …
  home_score    SMALLINT      NULL,
  away_score    SMALLINT      NULL,
  lines_at      DATETIME      NULL,                          -- UTC, last time the odds feed listed it
  scores_at     DATETIME      NULL,                          -- UTC, last score update
  period        VARCHAR(16)   NULL,                          -- live only: PropLine's period label ("Q3", "P2", "OT")
  clock         VARCHAR(10)   NULL,                          -- live only: time left in the period ("6:02")
  PRIMARY KEY (sport, event_id),
  KEY ix_games_time (commence_time)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------------------------
-- live_scores_state: when api/live-scores.php last read PropLine /scores for a league (at most
-- once a minute, shared by every visitor), and the daily quota PropLine reported then.
-- ---------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS live_scores_state (
  sport         ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  fetched_at    DATETIME      NOT NULL,                      -- UTC
  quota_left    INT           NULL,
  error         VARCHAR(255)  NULL,
  PRIMARY KEY (sport)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS game_lines (
  sport         ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  event_id      VARCHAR(32)   NOT NULL,
  book          VARCHAR(16)   NOT NULL,
  market        VARCHAR(8)    NOT NULL,                      -- h2h | spreads | totals
  side          VARCHAR(5)    NOT NULL,                      -- home | away | draw | over | under
  point         DECIMAL(6,1)  NULL,                          -- spread / total; NULL for the moneyline
  price         SMALLINT      NOT NULL,                      -- American odds
  open_point    DECIMAL(6,1)  NULL,
  open_price    SMALLINT      NOT NULL,
  captured_at   DATETIME      NOT NULL,                      -- UTC
  PRIMARY KEY (sport, event_id, book, market, side)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------------------------
-- Accounts: Whop memberships (Sign in with Whop + webhooks), webhook de-duplication, the owner.
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS whop_memberships (
  id                    INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  whop_user_id          VARCHAR(64)   NOT NULL,                  -- user_…
  membership_id         VARCHAR(64)   NULL,                      -- mem_… (the one that decides access)
  email                 VARCHAR(160)  NOT NULL DEFAULT '',
  name                  VARCHAR(120)  NOT NULL DEFAULT '',
  status                VARCHAR(32)   NOT NULL DEFAULT 'inactive',  -- Whop status: trialing | active | past_due | canceled | expired | …
  plan_id               VARCHAR(64)   NULL,                      -- plan_…
  cancel_at_period_end  TINYINT(1)    NOT NULL DEFAULT 0,
  trial_ends_at         DATETIME      NULL,                      -- UTC
  current_period_end    DATETIME      NULL,                      -- UTC: renewal, or end of access once canceled
  refreshed_at          DATETIME      NULL,                      -- UTC: last time Whop's API was asked (rate limit: 10 min per user)
  refresh_error         VARCHAR(160)  NULL,                      -- why the last Whop check failed (no secrets); NULL after a good one
  created_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at            TIMESTAMP     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY ux_whop_user (whop_user_id),
  KEY ix_whop_membership (membership_id),
  KEY ix_whop_period (current_period_end)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS whop_webhook_events (
  webhook_id    VARCHAR(128)  NOT NULL,                          -- webhook-id header (same on every retry)
  event_type    VARCHAR(64)   NOT NULL,
  processed_at  DATETIME      NOT NULL,
  PRIMARY KEY (webhook_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS admin_users (
  id               TINYINT UNSIGNED  NOT NULL,                   -- always 1: the single owner
  email            VARCHAR(160)      NOT NULL,
  password_hash    VARCHAR(255)      NOT NULL,                   -- bcrypt
  failed_attempts  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  locked_until     DATETIME          NULL,                       -- UTC
  updated_at       TIMESTAMP         NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY ux_admin_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------------------------
-- Named parlays (Slip → Your parlays, My Picks → Parlays). Each parlay belongs to one signed-in
-- account: owner = 'whop:<Whop user id>' for a member, 'owner' for the site owner. A leg belongs
-- to exactly one parlay (moving it changes parlay_id). The parlay row is the record: it is counted
-- once in the stats however many legs it has. Legs settle from the cached box score
-- (live_event_stats) or by hand; the parlay's status is recomputed from its legs in the same
-- transaction. player_id has no foreign key on purpose: pruning a player must not delete history.
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS parlays (
  id             INT UNSIGNED      NOT NULL AUTO_INCREMENT,
  owner          VARCHAR(80)       NOT NULL,
  name           VARCHAR(40)       NOT NULL,
  status         ENUM('open','pending','won','lost','push','void') NOT NULL DEFAULT 'open',
  legs_total     TINYINT UNSIGNED  NOT NULL DEFAULT 0,
  legs_resolved  TINYINT UNSIGNED  NOT NULL DEFAULT 0,
  demo           TINYINT(1)        NOT NULL DEFAULT 0,       -- has a leg priced from demo data: never in the stats
  late           TINYINT(1)        NOT NULL DEFAULT 0,       -- has a leg logged after its game started: never in the stats
  created_at     DATETIME          NOT NULL,                 -- UTC
  updated_at     DATETIME          NOT NULL,                 -- UTC
  settled_at     DATETIME          NULL,                     -- UTC, set once when it settles
  PRIMARY KEY (id),
  KEY ix_parlays_owner (owner, status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS parlay_legs (
  id             INT UNSIGNED      NOT NULL AUTO_INCREMENT,
  parlay_id      INT UNSIGNED      NOT NULL,
  player_id      VARCHAR(64)       NOT NULL,
  player_name    VARCHAR(96)       NOT NULL,
  sport          ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  team           VARCHAR(8)        NOT NULL DEFAULT '',
  opponent       VARCHAR(64)       NOT NULL DEFAULT '',
  market         VARCHAR(24)       NOT NULL,
  side           ENUM('over','under') NOT NULL,
  line           DECIMAL(7,1)      NOT NULL,
  odds           SMALLINT          NULL,                     -- American odds when priced
  book           VARCHAR(16)       NULL,
  custom         TINYINT(1)        NOT NULL DEFAULT 0,       -- your own Player Lab threshold (≥ line), no push
  event_id       VARCHAR(32)       NULL,                     -- PropLine event id
  starts_at      DATETIME          NULL,                     -- UTC
  demo           TINYINT(1)        NOT NULL DEFAULT 0,
  result         ENUM('pending','won','lost','push','void') NOT NULL DEFAULT 'pending',
  result_source  ENUM('auto','manual') NULL,                 -- auto = final box score; manual never overwritten
  result_value   DECIMAL(7,1)      NULL,                     -- the player's stat when it settled
  settled_at     DATETIME          NULL,                     -- UTC
  settle_basis   VARCHAR(16)       NULL,                     -- auto results: box_score (PropLine final) | game_log (verified game log)
  settle_note    VARCHAR(32)       NULL,                     -- why a started leg is still pending: awaiting_box_score
  late           TINYINT(1)        NOT NULL DEFAULT 0,       -- logged after the game started (historical): never in the record
  prediction_id  BIGINT UNSIGNED   NULL,                     -- predictions.id frozen before the game (P1)
  created_at     DATETIME          NOT NULL,                 -- UTC
  PRIMARY KEY (id),
  UNIQUE KEY ux_leg_prop (parlay_id, player_id, market),
  KEY ix_leg_event (sport, event_id),
  KEY ix_leg_pending (result, starts_at),
  CONSTRAINT fk_leg_parlay FOREIGN KEY (parlay_id) REFERENCES parlays (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------------------------
-- Operations (api/lib/monitor.php). ops_state: small key/value store for scheduled jobs (when the
-- daily membership reconciliation last ran, when an alert was last sent, so alerts are throttled).
-- ops_events: an append-only log of operational failures the alerts read (Whop webhook failures,
-- membership reconciliation errors, settlement runs). Neither holds secrets or customer details:
-- detail is a short technical message, never an email, name or token.
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ops_state (
  k           VARCHAR(64)   NOT NULL,
  v           VARCHAR(255)  NOT NULL DEFAULT '',
  updated_at  DATETIME      NOT NULL,                        -- UTC
  PRIMARY KEY (k)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS ops_events (
  id          INT UNSIGNED  NOT NULL AUTO_INCREMENT,
  kind        VARCHAR(32)   NOT NULL,                        -- webhook_failed | reconcile_failed | settle_run | …
  detail      VARCHAR(255)  NOT NULL DEFAULT '',
  created_at  DATETIME      NOT NULL,                        -- UTC
  PRIMARY KEY (id),
  KEY ix_ops_events_kind (kind, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ------------------------------------------------------------------------------------------------
-- predictions (P1): PropPulse's pre-game prediction for a prop, frozen when it was captured.
-- Insert-only: no code path updates or deletes a row, a new line or a new model version adds a
-- row, and a prediction is never recalculated with a later model. Captured by the cron for every
-- upcoming prop (one row per event × player × market × line × model version: the first capture at
-- that line is the one kept) and linked from parlay_legs.prediction_id when a leg is saved.
--   prob_over / prob_under  the app's leg probability (src/lib/parlay.ts legProbability): L20 hit
--                           rate blended with the market anchor, weighted total / (total + 20)
--   anchor_*                the market anchor: Pinnacle no-vig at this line, else the best price's
--                           implied probability (anchor_source says which)
--   edge_*                  Edge Score per side (45 hit rate L10 + 30 matchup + 25 value) vs. its
--                           best price; edge_side is the side the Board shows
--   inputs                  JSON: the exact games (date, opponent, value) and ranks used
-- ------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS predictions (
  id                BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  sport             ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  event_id          VARCHAR(64)       NOT NULL,
  player_id         VARCHAR(64)       NOT NULL,
  market            VARCHAR(24)       NOT NULL,
  line              DECIMAL(6,1)      NOT NULL,
  model_version     VARCHAR(24)       NOT NULL,
  commence_time     DATETIME          NOT NULL,                -- UTC, the game start when captured
  captured_at       DATETIME          NOT NULL,                -- UTC
  prob_over         DECIMAL(7,6)      NULL,
  prob_under        DECIMAL(7,6)      NULL,
  anchor_source     VARCHAR(12)       NULL,                    -- pinnacle | best_price
  anchor_over       DECIMAL(7,6)      NULL,
  anchor_under      DECIMAL(7,6)      NULL,
  sharp_over_odds   SMALLINT          NULL,                    -- Pinnacle at this line, when quoted
  sharp_under_odds  SMALLINT          NULL,
  best_over_odds    SMALLINT          NULL,
  best_over_book    VARCHAR(16)       NULL,
  best_under_odds   SMALLINT          NULL,
  best_under_book   VARCHAR(16)       NULL,
  l10_over_hits     TINYINT UNSIGNED  NULL,
  l10_under_hits    TINYINT UNSIGNED  NULL,
  l10_total         TINYINT UNSIGNED  NULL,                    -- decided games (pushes excluded) for the over side
  l20_over_hits     TINYINT UNSIGNED  NULL,
  l20_under_hits    TINYINT UNSIGNED  NULL,
  l20_total         TINYINT UNSIGNED  NULL,
  edge_over         TINYINT UNSIGNED  NULL,
  edge_under        TINYINT UNSIGNED  NULL,
  edge_side         VARCHAR(5)        NULL,                    -- over | under (the Board's side)
  edge_label        VARCHAR(8)        NULL,                    -- Strong | Lean | Neutral | Weak (edge_side)
  opponent          VARCHAR(8)        NULL,
  opp_rank          TINYINT UNSIGNED  NULL,
  warnings          VARCHAR(64)       NOT NULL DEFAULT '',     -- CSV of the prop's data warnings when captured
  inputs            MEDIUMTEXT        NOT NULL,                -- JSON, exact model inputs
  inputs_sha256     CHAR(64)          NOT NULL,
  grade_status      VARCHAR(16)       NOT NULL DEFAULT 'pending', -- pending | graded | push
  outcome_value     DECIMAL(8,2)      NULL,                    -- verified final box-score value
  outcome_over      TINYINT(1)        NULL,                    -- 1 win / 0 loss; NULL for push or pending
  outcome_under     TINYINT(1)        NULL,
  graded_at         DATETIME          NULL,                    -- UTC; original prediction fields remain immutable
  grade_note        VARCHAR(32)       NULL,                    -- ambiguous | adjacentDate | teamsUnknown | doubleheader | stat_missing | no_box_score
  grade_checked_at  DATETIME          NULL,                    -- UTC; retry unresolved matches at most every six hours
  PRIMARY KEY (id),
  UNIQUE KEY ux_prediction (sport, event_id, player_id, market, line, model_version),
  KEY ix_pred_player (player_id, market, captured_at),
  KEY ix_pred_commence (commence_time),
  KEY ix_pred_grade (grade_status, commence_time, grade_checked_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- ---------------------------------------------------------------------------------------------
-- Shared subscriber community (rooms, messages, reactions, reports and moderation).
CREATE TABLE IF NOT EXISTS community_rooms (
  room_key VARCHAR(24) NOT NULL,
  name VARCHAR(48) NOT NULL,
  description VARCHAR(160) NOT NULL DEFAULT '',
  sort_order SMALLINT NOT NULL DEFAULT 0,
  is_enabled TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (room_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_messages (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  room_key VARCHAR(24) NOT NULL,
  author_key VARCHAR(100) NOT NULL,
  author_name VARCHAR(80) NOT NULL,
  body VARCHAR(1000) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at DATETIME NULL,
  PRIMARY KEY (id),
  KEY ix_community_room_id (room_key, id),
  KEY ix_community_author_time (author_key, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_reactions (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  message_id BIGINT UNSIGNED NOT NULL,
  member_key VARCHAR(100) NOT NULL,
  reaction VARCHAR(8) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_community_reaction (message_id, member_key),
  KEY ix_community_reaction_message (message_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_reports (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  message_id BIGINT UNSIGNED NOT NULL,
  reporter_key VARCHAR(100) NOT NULL,
  reason VARCHAR(300) NOT NULL,
  status ENUM('open','reviewed','dismissed') NOT NULL DEFAULT 'open',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_community_reports_status (status, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS community_members (
  member_key VARCHAR(100) NOT NULL,
  muted_until DATETIME NULL,
  is_banned TINYINT(1) NOT NULL DEFAULT 0,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (member_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


-- Persistent member profiles (Whop user ID is the stable account key).
CREATE TABLE IF NOT EXISTS member_profiles (
  whop_user_id VARCHAR(96) NOT NULL,
  display_name VARCHAR(40) NOT NULL,
  username VARCHAR(20) NOT NULL,
  bio VARCHAR(160) NOT NULL DEFAULT '',
  avatar_url VARCHAR(255) NULL,
  default_sport ENUM('NBA','NFL','MLB','NHL','EPL','UFC') NOT NULL DEFAULT 'NBA',
  odds_format ENUM('american','decimal') NOT NULL DEFAULT 'american',
  timezone VARCHAR(64) NOT NULL DEFAULT 'America/New_York',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (whop_user_id),
  UNIQUE KEY uq_member_profiles_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
