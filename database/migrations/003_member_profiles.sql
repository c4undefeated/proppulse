-- Member profiles are keyed to the immutable Whop user ID; usernames are unique.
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
