# PropPulse

Sports prop research & analytics: hit-rate charts, injury splits, Edge Scores, a +EV scanner, line movement and a correlation-aware parlay builder, in a "Bubble / Bento" dark UI.

The frontend is a static **Vite + React + TypeScript + Tailwind CSS** app. The backend is plain **PHP 8 + PDO + MySQL/MariaDB**. Both are built to run on **20i Reseller (StackCP) shared hosting**: no Node.js runtime is needed on the server.

It works with no setup: it ships with a deterministic **six-league** demo dataset (NFL, NBA, MLB, NHL, EPL, UFC: 27 players with 20 game logs each, 15 bouts for fighters), plus teammate/situational splits, defense-vs-position ranks, 6-book odds, line movement and 45 correlated pairs.

Each league brings its own prop markets: NFL yards/TDs, NBA pts/reb/ast/3PM/PRA, MLB Total Bases / Hits / RBIs and pitcher Strikeouts / Outs / Hits Allowed, NHL Shots on Goal / Points / Assists, EPL Shots on Target / Shots / Goals, and UFC Significant Strikes / Takedowns. When you switch players, the chart's market pills follow and so does the threshold step (5.0 for yardage and significant strikes, 0.5 for low-count props).

---

## Views

**Global search (⌘K / Ctrl+K or `/`, from anywhere).** The glass pill in the top bar opens a command palette that searches every league at once by player name, team code or name, position or league word ("soccer", "hockey", "mma"). It is accent-insensitive ("doncic") and tolerates typos ("mcdvid"). It has league filter pills with live match counts. Each result row shows the avatar, a glowing league pill, team · position, the next opponent or event, and the primary prop (best side, line, best book price, L10) with its Edge Score. Navigate with ↑/↓, PgUp/PgDn and Home/End, use Alt+←/→ to change league, press Enter to open, and Esc to clear or close. With an empty query it shows recent picks, then the top edges. Picking a player loads them into the Player Lab, resets the market to their primary prop, and recalculates the chart, average, median and Edge Score.

| View | What it does |
| --- | --- |
| **Player Lab** | Player bento header (status, size, next game, live 0–100 Edge Score), market pills, **With/Without teammate split** toggles, L5/L10/L20/H2H, interactive hit-rate bar chart with a dashed threshold line driven by a pill slider and −/+ stepper (*At Least* / *Under*). Hit %, avg and median update instantly. Also: Edge Score breakdown, opponent matchup matrix, line movement chart + 6-book odds strip (best price in Volt Lime, tap to add to slip), correlated stacks with same-game co-hit % and **+ Stack to Slip**. |
| **Prop Leaders & Edge Feed** | Top-3 edge cards plus a full cheat sheet: L5/L10/L20 hit chips, streaks, last-10 mini bars, matchup rank, best price, Edge Score. Filter by sport, market and side; sort by edge, hit %, streak or line move. |
| **+EV & Line Movement** | Soft-book prices vs. Pinnacle's no-vig fair odds: EV %, fair odds, quarter-Kelly, and the L20 hit rate as a sanity check. Line movers show open → now, sparklines, and Steam / Reverse-juice flags. |
| **Parlay & Correlation Slip** | Slip saved in localStorage. Each leg's model probability blends its L20 hit rate with the sharp no-vig price. A pairwise co-hit lift is applied (shrunk for small samples) to get a correlation-adjusted hit probability, parlay odds, EV and payout. Also suggests stacks. |

**Edge Score** = 45 × hit rate + 30 × matchup softness (opponent rank vs. position; inverted for unders) + 25 × odds value (hit rate − implied probability of the best price, mapped from −10%…+15% onto 0…1). The formula lives in `src/lib/analytics.ts`, and `api/lib/analytics.php` uses the same one so server-ranked feeds match the UI.

## Project layout

```
index.html, vite.config.ts, tailwind.config.js   Vite/Tailwind config (base "./" so it runs from any folder)
public/                 favicon.svg, manifest.json, icons/, sw.js, .htaccess (HTTPS, caching, security headers)
src/
  data/                 types.ts (shared data contract), constants.ts, mockData.ts (seeded demo generator)
  lib/                  analytics.ts (hit rates, edge, de-vig/EV, co-hit), dataSource.ts (API → mock fallback)
  lib/search.ts         accent-insensitive fuzzy player search (mirrored by api/lib/search.php)
  context/              Data, hash navigation, slip state, search palette state + ⌘K / "/" shortcuts
  components/           ui/ (Bento, pills, avatar, edge ring, sparkline…), lab/ (chart, slider, matrix, odds strip…),
                        search/CommandPalette.tsx
  views/                PlayerLab, Leaders, EvScanner, SlipBuilder
api/
  config.php            USE_MOCK_DATA = true by default; put secrets in config.local.php instead
  get-props.php         props + multi-book odds + movement + players + correlations (with co-hit stats)
  get-player-logs.php   one player's logs/splits/summary, or ?player_id=all for every log + defense ranks
  get-leaders.php       server-ranked cheat sheet (Edge Score / hit rate / streak / line move)
  search-players.php    global cross-league player search (prepared LIKE query + fuzzy re-rank)
  sync-props.php        cron: SportsDataIO box scores, The Odds API props, PropLine feed, defense ranks
  index.php             health check
  lib/                  bootstrap (PDO, JSON, CORS, validation), repository (mock | MySQL), analytics, sync, teams
database/
  schema.sql            players, player_splits, player_game_logs, team_defense_rankings,
                        prop_odds_snapshots, line_movements, correlated_pairs, sync_runs
  seed-mock.php         loads the demo dataset into MySQL
  migrations/002_multi_league.sql   upgrades an NFL/NBA-era database (new leagues, stat columns, search indexes)
scripts/render-icons.mjs  re-renders the PWA PNG icons from the SVG logo (needs Playwright)
```

## Local development

```bash
npm install
npm run dev          # http://localhost:5173 — uses the bundled demo data
npm run build        # → dist/ (static app + dist/api with PHP and api/data/mock-data.json)
npm run serve:php    # php -S 127.0.0.1:8080 -t dist  → the full app served through the PHP API
```

Data source (`.env` / build-time):

| `VITE_DATA_SOURCE` | Behaviour |
| --- | --- |
| `auto` (default) | Calls `./api/get-props.php` and `./api/get-player-logs.php?player_id=all`. Falls back to the bundled demo data if the API is unreachable. |
| `mock` | Never calls the API. |
| `api` | API only. Shows an error if it fails. |

`VITE_API_BASE` (default `./api`) points the SPA at an API somewhere else. If you do that, add the SPA's origin to `CORS_ORIGINS`.

The top bar pill shows where the data came from: **Demo data**, **API · Demo data** or **Live · MySQL**.

## Deploying to 20i (Reseller / StackCP)

1. **Build** locally: `npm run build`.
2. **Upload** the *contents* of `dist/` to the site's `public_html/` (File Manager or FTP). This includes `.htaccess`, `api/` and `api/data/mock-data.json`.
3. Open the site. It works now in demo mode (`USE_MOCK_DATA = true`). `https://your-site/api/` returns a health-check JSON.
4. **Create a database**: StackCP → *MySQL Databases*. Note the database name, user, password and host (shown as `mdb-…stackcp.net`).
5. **Import the schema**: StackCP → *phpMyAdmin* → Import `database/schema.sql`. If you already imported the older NFL/NBA schema, import `database/migrations/002_multi_league.sql` instead. It is also uploaded at `public_html/api/database/schema.sql`, where `.htaccess` blocks web access to it.
6. **Create `public_html/api/config.local.php`**. It is never overwritten by deploys and cannot be fetched over HTTP:
   ```php
   <?php
   define('USE_MOCK_DATA', false);
   define('DB_HOST', 'mdb-xx.cwp.stackcp.net');
   define('DB_NAME', 'proppulse-xxxx');
   define('DB_USER', 'proppulse-xxxx');
   define('DB_PASS', '…');
   define('ODDS_API_KEY', '…');          // https://the-odds-api.com
   define('SPORTSDATAIO_NFL_KEY', '…');  // https://sportsdata.io
   define('SPORTSDATAIO_NBA_KEY', '…');
   ```
   Every constant in `api/config.php` can be overridden this way, or with a `PP_<NAME>` environment variable.
7. **Optional: preview the DB path with demo data.** Run `php public_html/api/database/seed-mock.php --reset` (StackCP SSH, or a one-off cron). The app then reads the same demo data from MySQL.
8. **Choose which players to track.** Set `players.is_tracked = 1` and `markets` (e.g. `rec_yds,receptions,tds`) on the rows you want, plus `sdio_player_id` / `odds_api_name` if the names differ between providers. Add rows to `player_splits` for "W/O teammate" toggles, using `teammate_player_id` so absences are derived from box scores, and add `correlated_pairs` for stacks. The sync inserts league-wide players as untracked rows, so defense-vs-position ranks cover every team.
9. **Schedule the sync**: StackCP → *Scheduled Tasks* → every 15 minutes:
   ```
   php /home/sites/<site-id>/public_html/api/sync-props.php --sport=all --quiet
   ```
   Run `php sync-props.php --help` to see the task flags (`--odds`, `--stats`, `--defense`, `--propline`), `--weeks=N` and `--dry-run`. A lock file prevents overlapping runs. Each run is logged to `sync_runs`, including The Odds API credits remaining. To protect your credits, `ODDS_API_MAX_EVENTS` and `ODDS_API_LOOKAHEAD_HOURS` cap how many events get priced. If your plan has no CLI cron, set `SYNC_ALLOW_HTTP` and `SYNC_TOKEN` and call `https://your-site/api/sync-props.php?token=…`.

### Sync pipeline

* **Per league**: box scores come from SportsDataIO for NFL and NBA. The Odds API prices NFL, NBA, MLB (`batter_total_bases`, `batter_hits`, `batter_rbis`, `pitcher_strikeouts`, `pitcher_outs`, `pitcher_hits_allowed`), NHL (`player_shots_on_goal`, `player_points`, `player_assists`) and EPL (`player_shots_on_target`, `player_shots`, `player_goal_scorer_anytime`). UFC props, and any league, can come through the PropLine adapter. MLB, NHL, EPL and UFC box scores have no provider wired up: load them into `player_game_logs` yourself, and the sync then rebuilds defense ranks and absences from them. Unsupported tasks are skipped with a log message.
* **SportsDataIO** (`PlayerGameStatsByWeek` + `ScoresByWeek` for NFL; `PlayerGameStatsByDate` + `GamesByDate` for NBA) → `player_game_logs`. Then teammate absences are recomputed, then `team_defense_rankings` are rebuilt (per-game allowed to each position, ranked 1 = toughest).
* **The Odds API** (`/events`, then `/events/{id}/odds` with the player-prop markets) → `prop_odds_snapshots` (every price, every run) and `line_movements`. A consensus point (Pinnacle if quoted, otherwise the median) is added only when the line or price moved. Each player's next opponent and kickoff are updated too. When a book posts only "Yes" for anytime TD, the "No" price is derived with a 5% hold.
* **PropLine adapter**: any feed that returns this normalized JSON can be ingested with `PROPLINE_BASE` + `PROPLINE_API_KEY`:
  ```
  GET {PROPLINE_BASE}/props?sport=nfl     (header X-API-Key)
  { "props": [ { "event_id": "…", "commence_time": "2026-12-17T19:00:00-05:00", "player": "Ja'Marr Chase",
                 "market": "rec_yds" | "player_reception_yds", "book": "fanduel", "line": 86.5, "over": -115, "under": -105 } ] }
  ```

## API reference

All endpoints are `GET`, return JSON, validate input (400 on bad parameters, 404 for unknown players) and use PDO prepared statements in MySQL mode.

| Endpoint | Parameters |
| --- | --- |
| `get-props.php` | `sport=all\|NFL\|NBA\|MLB\|NHL\|EPL\|UFC`, `market`, `player_id` |
| `search-players.php` | `q` (name, team, position or league; ≤ 64 chars), `sport`, `limit` (1–50). An empty `q` returns the top edges. The response includes per-league `counts` and each result's primary prop + Edge Score. |
| `get-player-logs.php` | `player_id=<id>\|all` (required), `sport`, `limit` (1–100), `market`, `split`, `line`, `side=over\|under` |
| `get-leaders.php` | `sport`, `market`, `side=best\|over\|under`, `sort=edge\|l10\|l20\|streak\|move`, `limit` |

The response shapes match `src/data/types.ts`.

## Notes

* Requires PHP ≥ 8.0 with `pdo_mysql` and `curl`, and MySQL 8 or MariaDB ≥ 10.3 (window functions are used for "last N games").
* It is a PWA: a manifest, maskable icons and a service worker that caches the app shell and uses network-first for API calls. On iOS it can be added to the home screen.
* Demo-mode stats and odds are simulated and labelled as such in the UI. PropPulse is a research tool. 21+, bet responsibly.
