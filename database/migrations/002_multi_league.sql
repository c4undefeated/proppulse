-- =============================================================================================
-- PropPulse migration 002 — multi-league (MLB, NHL, EPL, UFC) + global player search.
--
-- For databases created from the original NFL/NBA schema. Fresh installs already get all of
-- this from database/schema.sql. Run once (phpMyAdmin → Import, or the mysql CLI):
--   mysql -h <host> -u <user> -p <database> < database/migrations/002_multi_league.sql
-- Then re-seed demo data if you use it:  php database/seed-mock.php --reset
-- =============================================================================================

SET NAMES utf8mb4;

ALTER TABLE players
  MODIFY sport ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  ADD COLUMN next_opponent_name VARCHAR(64) NULL AFTER next_game_at,
  ADD COLUMN next_event VARCHAR(48) NULL AFTER next_opponent_name,
  ADD KEY ix_players_search (is_tracked, last_name),
  ADD KEY ix_players_full_name (full_name);

ALTER TABLE player_game_logs
  MODIFY sport ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL,
  ADD COLUMN total_bases  TINYINT UNSIGNED NULL AFTER threes,
  ADD COLUMN hits         TINYINT UNSIGNED NULL AFTER total_bases,
  ADD COLUMN rbis         TINYINT UNSIGNED NULL AFTER hits,
  ADD COLUMN strikeouts   TINYINT UNSIGNED NULL AFTER rbis,
  ADD COLUMN outs         TINYINT UNSIGNED NULL AFTER strikeouts,
  ADD COLUMN hits_allowed TINYINT UNSIGNED NULL AFTER outs,
  ADD COLUMN sog          TINYINT UNSIGNED NULL AFTER hits_allowed,
  ADD COLUMN points       TINYINT UNSIGNED NULL AFTER sog,
  ADD COLUMN nhl_ast      TINYINT UNSIGNED NULL AFTER points,
  ADD COLUMN sot          TINYINT UNSIGNED NULL AFTER nhl_ast,
  ADD COLUMN shots        TINYINT UNSIGNED NULL AFTER sot,
  ADD COLUMN goals        TINYINT UNSIGNED NULL AFTER shots,
  ADD COLUMN sig_strikes  SMALLINT UNSIGNED NULL AFTER goals,
  ADD COLUMN takedowns    TINYINT UNSIGNED NULL AFTER sig_strikes;

ALTER TABLE team_defense_rankings
  MODIFY sport ENUM('NFL','NBA','MLB','NHL','EPL','UFC') NOT NULL;
