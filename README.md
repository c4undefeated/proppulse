# PropPulse

Sports prop research & analytics: hit-rate charts, injury splits, Edge Scores, a +EV scanner, line movement and a correlation-aware parlay builder, in a "Bubble / Bento" dark UI.

The frontend is a static **Vite + React + TypeScript + Tailwind CSS** app. The backend is plain **PHP 8 + PDO + MySQL/MariaDB**. Both are built to run on **20i Reseller (StackCP) shared hosting**: no Node.js runtime is needed on the server.

It works with no setup: it ships with a deterministic **six-league** demo dataset (NFL, NBA, MLB, NHL, EPL, UFC: 27 players with 20 game logs each, 15 bouts for fighters), plus teammate/situational splits, defense-vs-position ranks, 6-book odds, line movement and 45 correlated pairs.

Each league brings its own prop markets: NFL yards/TDs plus the combined Rush + Rec Yds and Pass + Rush Yds (summed from the game logs, so they show in the Lab even before a book prices them), NBA pts/reb/ast/3PM, the combos PRA / P+R / P+A / R+A / Stl+Blk, steals, blocks, turnovers and double-/triple-doubles (every NBA player gets these from the box scores), MLB Total Bases / Hits / RBIs and pitcher Strikeouts / Outs / Hits Allowed, NHL Shots on Goal / Points / Assists, EPL Shots on Target / Shots / Goals, and UFC Significant Strikes / Takedowns. When you switch players, the chart's market pills follow and so does the threshold step (5.0 for yardage and significant strikes, 0.5 for low-count props).

---

## Views

**Global search (⌘K / Ctrl+K or `/`, from anywhere).** The glass pill in the top bar opens a command palette that searches every league at once by player name, team code or name, position or league word ("soccer", "hockey", "mma"). It is accent-insensitive ("doncic") and tolerates typos ("mcdvid"). It has league filter pills with live match counts. Each result row shows the avatar, a glowing league pill, team · position, the next opponent or event, and the primary prop (best side, line, best book price, L10) with its Edge Score. Navigate with ↑/↓, PgUp/PgDn and Home/End, use Alt+←/→ to change league, press Enter to open, and Esc to clear or close. With an empty query it shows recent picks, then the top edges. Picking a player loads them into the Player Lab, resets the market to their primary prop, and recalculates the chart, average, median and Edge Score.

| View | What it does |
| --- | --- |
| **Dashboard** (default) | Today's board at a glance: active props, sportsbooks, upcoming games, sharp coverage, league shortcuts, featured edges (max two per league), recent line movement, trending players and upcoming games. |
| **Prop Board** | Every prop with L5/L10/L20 hit chips, streak, L10 average, matchup rank, best price, EV vs. Pinnacle fair odds, Edge Score, line move and freshness. Filters (sport, market, team, game, day, book, side, min L10 hit, min edge, min EV, text) live in the URL so a filtered board can be shared. Table on desktop, cards on phones. |
| **Player Lab** | Player header (status, size, next game, Edge Score), market pills, with/without-teammate splits, L5/L10/L20/H2H/season sample tiles, hit-rate chart with an Over/Under threshold, average/median/trend, Edge Score breakdown, opponent matchup matrix, book-by-book odds table with implied and fair probability, line history and correlated stacks. |
| **Edge Scanner** | Soft-book prices vs. Pinnacle's no-vig fair odds at the same line: implied probability, fair odds, EV, quarter-Kelly, L20 hit rate and Edge Score, with a plain-language explainer. Line movers show open → now with Steam / Reverse-juice tags (needs at least two snapshots). |
| **Slip Builder** | Slip saved in localStorage. Per leg: implied, fair and model probability and a book switcher. Each leg's model probability blends its L20 hit rate with the sharp no-vig price; a pairwise co-hit lift (5+ shared games, shrunk for small samples) gives a correlation-adjusted hit chance, parlay odds, EV and payout. Warns when a price changed or legs span books. **Save as parlay** stores the slip as a named parlay on your account; "Track" saves the legs as single picks on this device (see My Picks). |
| **Players & Teams** | Browse by league and team, with each player's top prop and Edge Score. |
| **My Picks** | Two kinds of tracking (details below): **Parlays**, named parlays saved on the server to your account and settled as a whole from box scores, with a parlay record, win rate and leg hit rate; and **Single picks**, individual picks kept only in this browser, with record, hit rate, units and ROI, breakdowns by league and market and JSON export/import. |

Every view shows where its data came from: a status chip in the top bar (Demo / Live / Stale) opens a panel with the source, the newest odds time and each provider's state. See [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md).

### My Picks: what is stored where

| | Single picks | Named parlays |
| --- | --- | --- |
| Where | This browser only (`localStorage`, key `proppulse.picks.v1`). Never sent to the server; lost if browser data is cleared (export a JSON backup). | MySQL on the server (`parlays`, `parlay_legs`), tied to your account: `whop:<user id>` for members, `owner` for the site owner. Visible on any device you sign in on; nobody else can read or change them. |
| Created from | Prop cards, Player Lab, Slip Builder "Track". | Slip Builder "Save as parlay", My Picks → Parlays ("Add leg", or "Combine into parlay" from single picks). Each leg is checked on the server against the canonical player list (the player must exist in that league; name and team are taken from the database, never from the browser) and against its game: the event must be in the schedule (or be the player's next game as the odds sync recorded it), the player's team must be playing in it, and event, opponent and start time are the server's. A leg whose game cannot be verified is refused. |
| Settlement | In the browser, from PropLine box scores while the app is open: a live-data pick with a known game becomes won / lost / push / void once the result is certain. You can always change it by hand. | On the server, from the cached box scores (`live_event_stats`) whenever your parlays are loaded: each leg becomes won / lost / push / void; the parlay is lost if any leg lost, won once every leg is decided with at least one win, push or void otherwise. A result you set by hand is never overwritten. |
| Demo data | Demo picks are never auto-settled. | Whether a leg is demo is decided by the server's data mode, not the browser. Demo legs are never settled and demo parlays are left out of the record. |

**Hit rates and pushes.** A game that lands exactly on a whole-number sportsbook line (e.g. 20 rebounds on a 20 line) is a **push**, as books settle it: it is shown separately ("7/9 · 1 push"), left out of the hit-rate denominator, but still counted in the average, median and games played, and it neither extends nor breaks a streak. The same rule applies to L5/L10/L20, Player Lab, prop cards, Edge Score, the slip's hit chance, correlation (a game where either leg pushed is not a co-hit sample) and live settlement. A Player Lab threshold you set yourself, and custom "≥ / <" legs, are inclusive (over hits at the threshold) and never push. `src/lib/analytics.ts` and `api/lib/analytics.php` implement the same rule; a test checks they agree.

**Edge Score** = 45 × hit rate + 30 × matchup softness (opponent rank vs. position; inverted for unders) + 25 × odds value (hit rate − implied probability of the best price, mapped from −10%…+15% onto 0…1). The formula lives in `src/lib/analytics.ts`, and `api/lib/analytics.php` uses the same one so server-ranked feeds match the UI.

**Data reliability.** Missing or stale data is flagged, not silently used:

* A book's quote that stopped refreshing (it is more than `ODDS_STALE_MINUTES` older than the other books' quotes for the same prop, i.e. the book pulled it) or that has an impossible price is dropped before it can become the best price, move the consensus line or feed Edge / EV. Player Lab lists those books as "Pulled".
* Props with stale prices, or whose player's team is not one of the two teams in the game the prop is priced for, keep a badge on the Board and in Player Lab and are left out of the Edge Scanner and Featured edges, with a note saying how many and why.
* `api/lib/data-quality.php` audits the synced data: stale odds per league and per prop, invalid prices, pulled quotes, props without a Pinnacle price, events missing from the schedule, team mismatches, latest game log under another team, priced players without logs, box scores missing after the team played, failed / partial / stuck / overdue syncs, repeated failures, and PropLine quota (low, used up, syncs skipped to keep the reserve). The owner control panel shows every issue with examples; the Data status sheet shows the codes and counts.

**Backtesting (model check).** Every odds sync archives each prop's last pre-game prices in `prop_closing_lines`: only quotes captured strictly before the start (the earlier of the quote's and the games table's start time), never in-play quotes, books that had stopped updating the prop, or invalid prices; an archived row is replaced only by a strictly newer capture, and the game's two teams are stored with it. The owner control panel's *Model check* (or `php api/admin-backtest.php --days=30 [--sport=NBA]`) joins them with the box scores and, using only games played before each game, scores the market anchor, Pinnacle no-vig, the raw L20 hit rate, a Laplace-smoothed L20 and the app's blended leg probability with the **Brier score**, log loss, Brier skill and **calibration error** (10 bins). Both sides are scored with their own numbers (P(over) against "went over", P(under) against "went under", each from that side's price and hit history), pooled and per side. Outcomes are scored only when the box score is verified as that game: dated the game's start in the league's home time zone, with the game's two teams as the log's team and opponent. Doubleheaders (box scores keep one row per player per date), neighbouring-date matches, games without recorded teams and closing prices captured long before the start are counted as uncertain and left out. It also shows hit rate vs. the price's implied probability and flat-stake ROI per Edge Score bucket, and whether the slip's same-game co-hit lift improves the joint "both legs hit" probability, for over+over, under+under and mixed pairs. It measures only: change the model when a candidate scores better on the same props, not before. The archive starts with the deploy that adds it (and backfills the few days of quotes still kept), so results build up over time.

## Project layout

```
index.html, vite.config.ts, tailwind.config.js   Vite/Tailwind config (base "./" so it runs from any folder)
public/                 favicon.svg, manifest.json, icons/, splash/ (iOS launch screens), sw.js, .htaccess (HTTPS, caching, security headers)
src/
  data/                 types.ts (shared data contract), constants.ts, mockData.ts (seeded demo generator)
  lib/                  analytics.ts (hit rates, edge, de-vig/EV, co-hit), dataSource.ts (API → mock fallback)
  lib/search.ts         accent-insensitive fuzzy player search (mirrored by api/lib/search.php)
  context/              Data, hash navigation, slip state, search palette state + ⌘K / "/" shortcuts
  components/           ui/ (Bento, pills, avatar, edge ring, sparkline…), lab/ (chart, slider, matrix, odds strip…),
                        search/CommandPalette.tsx
  views/                Dashboard, PropBoard, PlayerLab, EdgeScanner, SlipBuilder, PlayersTeams, MyPicks
api/
  config.example.php    template for api/config.php (generated by CI from GitHub Secrets; gitignored)
  migrate.php           X-Migrate-Token header (HTTP) / CLI, idempotent schema sync (run after every deploy)
  get-props.php         props + multi-book odds + movement + players + correlations (with co-hit stats)
  get-player-logs.php   one player's logs/splits/summary, or ?player_id=all for every log + defense ranks
  get-leaders.php       server-ranked cheat sheet (Edge Score / hit rate / streak / line move)
  parlays.php           GET: your named parlays (settled from box scores) + record; parlay-save.php POST: create / edit
  admin-backtest.php    owner only: model backtest (also CLI)
  search-players.php    global cross-league player search (prepared LIKE query + fuzzy re-rank)
  sync-props.php        cron: SportsDataIO box scores, The Odds API props, PropLine feed, defense ranks
  status.php            data source, newest snapshot, stale threshold, provider states, data-quality summary (no secrets)
  index.php             health check
  lib/                  settings (all constants + defaults), bootstrap (PDO, JSON, CORS, validation),
                        repository (mock | MySQL), analytics, search, schema-sync, sync, teams, parlays,
                        backtest (closing-line archive + metrics), data-quality (quote filter + audit),
                        providers/ (OddsProvider contract, PropLine adapter stub)
database/
  schema.sql            players, player_splits, player_game_logs, team_defense_rankings, prop_odds_snapshots,
                        prop_odds_current, line_movements, prop_closing_lines, correlated_pairs, sync_runs,
                        games, game_lines, live_event_stats, whop_*, admin_users, parlays, parlay_legs
  seed-mock.php         loads the demo dataset into MySQL
  migrations/002_multi_league.sql   upgrades an NFL/NBA-era database (new leagues, stat columns, search indexes)
scripts/render-icons.mjs  re-renders the PWA PNG icons and iOS launch screens from the SVG logo (npm run icons; needs Playwright)
scripts/write-deploy-config.mjs  writes api/config.php from env vars (used by the deploy workflow)
.github/workflows/ci.yml         pull requests: build, unit + PHP tests, and database tests against a disposable MySQL
.github/workflows/deploy.yml     CI/CD: database tests → build → FTPS upload to 20i → MySQL migrate → smoke test
tests/                  PHP tests (php tests/<name>.php) and Vitest unit tests (tests/ts, npm test)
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

## Automated deploys (GitHub Actions → 20i)

Every push to `main` deploys to **https://proppulse.nexacloudweb.com**. You can also run it from *Actions → Deploy to 20i → Run workflow*. `.github/workflows/deploy.yml`:

1. Runs the database tests against a throwaway MySQL service container (job `database-tests`; the deploy waits for it), then `npm ci`, `npm run build` (typecheck + Vite), `npm test`, PHP lint and the offline PHP tests.
2. Assembles `deploy_bundle/`: the contents of `dist/` at the root, plus `api/`, `database/` and the root `.htaccess`. That `.htaccess` gives React an SPA fallback, passes `/api/*.php` straight to PHP, and blocks `database/` and dotfiles.
3. Generates `deploy_bundle/api/config.php` from the `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS`, `MIGRATE_TOKEN`, `SYNC_TOKEN` and `SESSION_SECRET` secrets, with `USE_MOCK_DATA = false`: production serves live PropLine data from MySQL (see `scripts/write-deploy-config.mjs`). Values are escaped, so secrets with quotes or `$` are safe.
4. Uploads the bundle to `public_html/` over explicit FTPS with `lftp` (`scripts/ftps-deploy.sh`, using `FTP_SERVER`, `FTP_USERNAME` and `FTP_PASSWORD`). It retries and reconnects on dropped data connections and falls back to TLS 1.2 if needed. Upload is one-way: files that exist only on the server, like `api/config.local.php`, are never deleted. Old hashed files in `assets/` from earlier builds also stay until you remove them.
5. Creates or upgrades the MySQL tables (`scripts/ci-server.sh migrate`). With the optional `SSH_HOST` / `SSH_USER` / `SSH_PRIVATE_KEY` secrets it runs `php api/migrate.php` on the server over SSH; otherwise it POSTs to `api/migrate.php` with the `X-Migrate-Token` header (a token in the URL is refused). 20i's StackCDN can answer runner requests with a "Security Verification" bot challenge (HTTP 401). When it does, the site upgrades its own database the next time it is opened in a browser, and the step reads the result back over FTPS. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). This runs `database/schema.sql` non-destructively: it creates missing tables, adds missing columns and keys, and widens ENUMs, but never drops anything. Running it again is a no-op.
6. Smoke-tests (`scripts/ci-server.sh smoke`) the site, the API and search, and checks that `api/config.php`, `database/schema.sql`, the mock JSON and the FTP state file are **not** downloadable.

**Secrets** (*Settings → Secrets and variables → Actions*): `FTP_SERVER`, `FTP_USERNAME`, `FTP_PASSWORD`, `DB_HOST`, `DB_NAME`, `DB_USER`, `DB_PASS`, `MIGRATE_TOKEN`, `SYNC_TOKEN`, `SESSION_SECRET` (each at least 32 characters and all different; `openssl rand -hex 32`). Optional: `HEARTBEAT_URL`, `ALERT_WEBHOOK_URL`. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#secrets-rotation-and-the-deployment-sequence-milestone-1). `api/config.php` and `deploy_bundle/` are gitignored. Settings load in this order, first value wins: `api/config.local.php` (hand-made on the server, never deployed or touched by the FTP action) → `api/config.php` (CI) → `PP_*` env vars → defaults in `api/lib/settings.php`. Production serves live MySQL data. **To return to demo data, set `USE_MOCK_DATA` in the workflow's "Generate api/config.php" step back to `'true'`**, or define it in `config.local.php` on the server. Other keys (`ODDS_API_KEY`, `SPORTSDATAIO_*`) also go in `config.local.php`, or can be added to the generator.

## Deploying to 20i manually (Reseller / StackCP)

1. **Build** locally: `npm run build`.
2. **Upload** the *contents* of `dist/` to the site's `public_html/` (File Manager or FTP). This includes `.htaccess`, `api/` and `api/data/mock-data.json`.
3. Open the site. It works now in demo mode (`USE_MOCK_DATA = true`). `https://your-site/api/` returns a health-check JSON.
4. **Create a database**: StackCP → *MySQL Databases*. Note the database name, user, password and host (shown as `mdb-…stackcp.net`).
5. **Import the schema**: StackCP → *phpMyAdmin* → Import `database/schema.sql`. If you already imported the older NFL/NBA schema, import `database/migrations/002_multi_league.sql` instead. It is also uploaded at `public_html/api/database/schema.sql`, where `.htaccess` blocks web access to it.
6. **Create `public_html/api/config.local.php`** (or let CI generate `api/config.php`, see above). It is never overwritten by deploys and cannot be fetched over HTTP:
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
   Every constant in `api/lib/settings.php` can be overridden this way, or with a `PP_<NAME>` environment variable. Instead of importing the schema by hand, you can also set `MIGRATE_TOKEN` and POST to `https://your-site/api/migrate.php` with the header `X-Migrate-Token`.
7. **Optional: preview the DB path with demo data.** Run `php public_html/api/database/seed-mock.php --reset` (StackCP SSH, or a one-off cron). The app then reads the same demo data from MySQL.
8. **Choose which players to track.** Set `players.is_tracked = 1` and `markets` (e.g. `rec_yds,receptions,tds`) on the rows you want, plus `sdio_player_id` / `odds_api_name` if the names differ between providers. Add rows to `player_splits` for "W/O teammate" toggles, using `teammate_player_id` so absences are derived from box scores, and add `correlated_pairs` for stacks. The sync inserts league-wide players as untracked rows, so defense-vs-position ranks cover every team.
9. **Schedule the sync**: StackCP → *Scheduled Tasks* → every 15 minutes:
   ```
   php /home/sites/<site-id>/public_html/api/sync-props.php --sport=all --quiet
   ```
   Run `php sync-props.php --help` to see the task flags (`--odds`, `--stats`, `--defense`, `--propline`), `--weeks=N` and `--dry-run`. A lock file prevents overlapping runs. Each run is logged to `sync_runs`, including The Odds API credits remaining. To protect your credits, `ODDS_API_MAX_EVENTS` and `ODDS_API_LOOKAHEAD_HOURS` cap how many events get priced. Each full run also reconciles expiring Whop memberships (daily), settles pending parlays, captures pre-game predictions and evaluates alerts (see docs/DEPLOYMENT.md). HTTP sync triggers are off by default; only if your plan has no CLI cron, enable `SYNC_ALLOW_HTTP` in `config.local.php` and call `sync-props.php` with the `X-Sync-Token` header (tokens in URLs are refused).

### Sync pipeline

* **Per league**: box scores come from SportsDataIO for NFL and NBA. The Odds API prices NFL, NBA, MLB (`batter_total_bases`, `batter_hits`, `batter_rbis`, `pitcher_strikeouts`, `pitcher_outs`, `pitcher_hits_allowed`), NHL (`player_shots_on_goal`, `player_points`, `player_assists`) and EPL (`player_shots_on_target`, `player_shots`, `player_goal_scorer_anytime`). UFC props (and every other league) come through PropLine. MLB, NHL, EPL and UFC box scores have no provider wired up: load them into `player_game_logs` yourself, and the sync then rebuilds defense ranks and absences from them. Unsupported tasks are skipped with a log message.
* **SportsDataIO** (`PlayerGameStatsByWeek` + `ScoresByWeek` for NFL; `PlayerGameStatsByDate` + `GamesByDate` for NBA) → `player_game_logs`. Then teammate absences are recomputed, then `team_defense_rankings` are rebuilt (per-game allowed to each position, ranked 1 = toughest).
* **The Odds API** (`/events`, then `/events/{id}/odds` with the player-prop markets) → `prop_odds_snapshots` (every price, every run) and `line_movements`. A consensus point (Pinnacle if quoted, otherwise the median) is added only when the line or price moved. Each player's next opponent and kickoff are updated too. When a book posts only "Yes" for anytime TD, the "No" price is derived with a 5% hold.
* **PropLine** (production odds provider): one bulk `/v1/sports/{sport}/odds` request per league, key in the `X-API-Key` header (GitHub Secret `PROPLINE_API_KEY`, server-side only). It covers NFL, NBA, MLB, NHL and UFC props plus the EPL anytime goalscorer. Run `php api/sync-props.php --propline --dry-run` to preview (writes nothing), and `php tests/propline-parse.php` to test the mapping. The tracked roster is `database/tracked-players.json`. Polling is one request per league with an idle backoff for leagues with no events, about 400–580 requests a day at a 15-minute cron. Setup steps are in [docs/DATA_PROVIDERS.md](docs/DATA_PROVIDERS.md).
* `ODDS_STALE_MINUTES` (default 90) sets when the UI flags live prices as stale.

## API reference

All endpoints are `GET`, return JSON, validate input (400 on bad parameters, 404 for unknown players) and use PDO prepared statements in MySQL mode.

| Endpoint | Parameters |
| --- | --- |
| `get-props.php` | `sport=all\|NFL\|NBA\|MLB\|NHL\|EPL\|UFC`, `market`, `player_id` |
| `search-players.php` | `q` (name, team, position or league; ≤ 64 chars), `sport`, `limit` (1–50). An empty `q` returns the top edges. The response includes per-league `counts` and each result's primary prop + Edge Score. |
| `get-player-logs.php` | `player_id=<id>\|all` (required), `sport`, `limit` (1–100), `market`, `split`, `line`, `side=over\|under` |
| `get-leaders.php` | `sport`, `market`, `side=best\|over\|under`, `sort=edge\|l10\|l20\|streak\|move`, `limit` |
| `status.php` | none. Returns `mode` (`mock`\|`mysql`), `latestSnapshotAt` (or `null`), `oddsStaleMinutes`, a `providers` list with each provider's state and last successful sync, and `dataQuality` (live mode: `level` and the warning / error issues as codes and counts). 503 if the database is unavailable in MySQL mode. |
| `parlays.php` | Signed-in members / owner only. Your named parlays, legs settled from cached box scores, and your parlay record. `parlay-save.php` (POST JSON `action`: `create`, `rename`, `delete`, `addLeg`, `removeLeg`, `moveLeg`, `setLegResult`) changes them; 409 `duplicate` when the same player and prop is already in another open parlay, 422 when a player cannot be verified. |
| `admin-backtest.php` | Owner sign-in. `days` (1–400), `sport`. Model backtest report (Brier, log loss, calibration, Edge buckets, correlation). |
| `live-check.php` | header `X-Sync-Token: <SYNC_TOKEN>` (403 otherwise). Operator go-live report: tracked and priced players per league, demo rows, recent PropLine runs, today's request count, cron script path. Read-only. |
| `migrate.php` | header `X-Migrate-Token` or POST field `token` (must equal `MIGRATE_TOKEN`; `?token=` in the URL is refused with 403). Returns 200 `{"status":"ok","message":"Database schema synced successfully","created":[…],"changes":[…]}`, 403 `{"status":"error","message":"Unauthorized"}`, or 500 with the PDO error. GET or POST. |

The response shapes match `src/data/types.ts`. `generatedAt` in `get-props.php` is the newest odds snapshot time, or `null` when there are no snapshots (it used to fall back to the current time, which made an empty database look fresh).

## Tests

```bash
npm test                      # Vitest: hit rates & pushes, live settlement, slip model, ranking filter, TS↔PHP parity
php tests/analytics.php       # push-aware hit rates and correlation (PHP)
php tests/backtest.php        # metrics, closing-line archive, no-lookahead evaluation
php tests/data-quality.php    # quote filter, data-quality audit
php tests/parlays.php         # parlay rules; ownership, validation, persistence and settlement with a database
php tests/auth.php && php tests/propline-parse.php
```

The database halves of `parlays.php`, `backtest.php` and `data-quality.php` need a MySQL / MariaDB test database (`PP_DB_HOST`, `PP_DB_NAME`, `PP_DB_USER`, `PP_DB_PASS`). Without one they print **"SKIPPED database tests … / database tests: 0 ran"**, so a skipped run is never mistaken for a pass. `PP_DB_DISPOSABLE=1 php tests/setup-db.php` creates the schema in a throwaway local database (it refuses any other host). CI runs them against a disposable `mysql:8.0` service container with `PP_REQUIRE_DB_TESTS=1`, which fails the job if the database tests cannot run.

## Notes

* Requires PHP ≥ 8.0 with `pdo_mysql` and `curl`, and MySQL 8 or MariaDB ≥ 10.3 (window functions are used for "last N games").
* It is a PWA: a manifest, maskable icons and a service worker that caches the app shell and uses network-first for API calls. Added to the Home Screen it runs like a native app:
  * iOS launch screens (no white flash), safe-area padding for the Dynamic Island and Home Indicator, no input auto-zoom, no rubber-band bounce or grey tap flashes.
  * Pull down at the top of any screen to refresh, and the data resyncs in the background whenever the app returns to the foreground. Neither blanks the screen, and a failed refresh keeps the last live data rather than falling back to demo.
  * Screen changes animate, and Back (or the edge swipe) returns to the previous scroll position.
  * In the browser, an install card offers one-tap **Install App** on Android/Chrome and a Share → Add to Home Screen guide on iPhone Safari ("Don't show again" is remembered).
  * Every build stamps a new id into `sw.js`, so after a deploy open apps show "New PropPulse update ready — Tap to refresh" and reload into the new build.
* Demo-mode stats and odds are simulated and labelled as such in the UI. PropPulse is a research tool. 21+, bet responsibly.
