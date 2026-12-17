# Deployment: migration, smoke test and go-live check

`.github/workflows/deploy.yml` uploads the site over FTPS. It then runs three server-side steps through `scripts/ci-server.sh`:

| Step | Over SSH (when the `SSH_*` secrets exist) | Over HTTPS (fallback) |
| --- | --- | --- |
| Create / upgrade MySQL tables | `php api/migrate.php` on the server | `POST /api/migrate.php` with the `X-Migrate-Token` header (never in the URL); if StackCDN blocks it, the site migrates itself on its next visit (below) |
| Smoke test | n/a: always HTTPS (it tests what visitors see) | site, API, search; secrets must not be downloadable |
| PropLine go-live check | `php api/sync-props.php …` and `php api/live-check.php` | `live-check.php` with the `X-Sync-Token` header (read-only; HTTP sync triggers are off, the CLI cron syncs) |

## Why the migration failed with HTTP 401 "Security Verification"

The 401 does not come from PropPulse. `api/migrate.php` answers a bad or missing token with **403** JSON (`{"status":"error","message":"Unauthorized"}`). It never sends 401 or HTML.

The 401 page, titled *Security Verification* with a 360-second refresh, comes from **StackCDN**, the 20i CDN in front of `proppulse.nexacloudweb.com`. Its responses carry the header `x-provided-by: StackCDN`. StackCDN's bot protection sometimes challenges requests from GitHub Actions runners (data-centre IPs running `curl`). The request then never reaches PHP. The same URL called from elsewhere returns the normal app response. That is why the deploy for PR #8 passed the migration and the one for PR #9 did not.

FTPS uploads are not affected, because FTP does not go through the CDN.

When the challenge appears, the workflow now says so instead of showing a bare HTTP 401.

## How the migration gets past it (nothing to set up)

The deploy does three things:

1. It uploads a small note, `api/data/migrate-pending.json`, together with the site over FTPS. FTPS is not behind the CDN.
2. It tries the usual `migrate.php` call. If that gets through, the migration is done.
3. If StackCDN blocks the call, **the site migrates its own database the next time anyone opens it**. Real browsers pass the bot check.
   - The first PHP request sees the note and runs the same idempotent migration once (`api/lib/auto-migrate.php`).
   - It writes `api/data/migrate-result.json` and removes the note.
   - The deploy step reads that result back over FTPS and passes or fails on it.

**What you do:** when the deploy shows the notice *"Open the site to finish the database migration"*, open https://proppulse.nexacloudweb.com once in your browser. The step waits up to 20 minutes.

If nobody opens the site in time, the step fails with *"Database migration not run yet"*. Open the site, then click *Re-run jobs*. Re-running is safe.

On success, the step also prints the exact command for the StackCP scheduled task (PropLine sync every 15 minutes).

Notes:

- The note and result files are under `api/data/`, which `api/.htaccess` blocks from the web.
- Visitors can't start a migration on their own. It only runs while a deploy has left the note, it only applies the deployed `database/schema.sql`, and it never drops anything.
- A failed attempt is retried at most once a minute.
- The visitor's page still loads normally either way.
- This relies on PHP being able to write to `api/data/`. On 20i, PHP runs as the site's own account, which uploaded those files. If it couldn't, the PHP error log would say `auto-migrate: … is not writable`.

## Optional: run the server steps over SSH

Not needed for the above. It makes the deploy fully hands-off, and it also lets the PropLine go-live check run from GitHub. SSH goes straight to the hosting server, so the CDN is not involved. Over SSH no token travels in a URL: the PHP CLI runs as the hosting account. `migrate.php` and `live-check.php` accept CLI runs without a token, because only someone who can already log in to the account can start them. Over HTTP both still require the token.

1. **Create a deploy key** on your computer (no passphrase, used only for this):
   ```sh
   ssh-keygen -t ed25519 -N '' -C proppulse-deploy -f proppulse_deploy
   ```
2. **StackCP → Security → SSH Access**:
   - Enable SSH for the site if it is off.
   - Add the contents of `proppulse_deploy.pub` as an authorised public key.
   - Note the **host**, **username** and **port** that page shows. Copy them exactly; this repo doesn't assume their format.
3. **Pin the host key** (recommended). In a terminal, run:
   ```sh
   ssh-keyscan -p <port> <host>
   ```
   Check the fingerprint against StackCP if it shows one.
4. **GitHub → Settings → Secrets and variables → Actions**, add:

   | Secret | Value |
   | --- | --- |
   | `SSH_HOST` | host from step 2 |
   | `SSH_USER` | username from step 2 |
   | `SSH_PRIVATE_KEY` | full contents of `proppulse_deploy` (the private file, including the `BEGIN`/`END` lines) |
   | `SSH_PORT` | only if it isn't 22 |
   | `SSH_KNOWN_HOSTS` | the output of step 3. Without it, the key is trusted on first use and the run shows a warning. |
   | `SSH_SITE_DIR` | only if the site folder is not `public_html` relative to the SSH login directory. Use the folder the FTP upload targets. |

   If `php` on the server's PATH is not PHP 8, the script also reads an optional `SSH_PHP` variable. It isn't wired as a secret; add it to the workflow env only if a run reports the wrong PHP version.
5. **Re-run the deploy**: Actions → Deploy to 20i → Run workflow.
   - The migration step prints `Running the migration over SSH` and the JSON result (`"status": "ok"`, `"tables": 8`).
   - If SSH login fails, the step says **SSH connection failed** and names the settings to check.
   - If the folder is wrong, it says to set `SSH_SITE_DIR`.

Delete the private key from your computer after saving it in GitHub.

## Alternative: a narrow StackCDN exception

If StackCP's CDN settings let you exclude a path from bot protection, exclude only `/api/`. Every endpoint there checks its own token or is read-only JSON. Don't turn off CDN security for the whole site.

This repo cannot verify where that option is in StackCP or whether 20i offers it. Look under the CDN section (e.g. *Block Visitors* / *Web Optimisation*), or ask 20i support:

> "StackCDN's Security Verification challenge is returning HTTP 401 to our GitHub Actions deploy requests to `/api/migrate.php`. Can bot protection be bypassed for the `/api/` path only?"

Once the exception works, the HTTPS fallback passes without any SSH secrets.

## Manual migration (one-off)

Any of these runs the same idempotent schema sync. It creates missing tables, columns and keys and never drops anything:

- SSH: `cd public_html && php api/migrate.php`
- StackCP → Web Tools → Scheduled Tasks: a one-off task running `php <site folder>/api/migrate.php`
- HTTPS from a machine StackCDN does not challenge, with the token in a header (a token in the URL is refused with 403, because URLs end up in access logs, CDN logs and browser history):
  `curl -X POST -H "X-Migrate-Token: $MIGRATE_TOKEN" https://proppulse.nexacloudweb.com/api/migrate.php`

All three print `"status":"ok"` on success.

## Accounts: Sign in with Whop, webhooks and the owner portal

The app is members-only. `/` shows the public landing page; the dashboard (`#/dashboard`) and the data
endpoints (`get-props`, `get-player-logs`, `get-leaders`, `search-players`, `live-stats`, `get-games`)
need an active or trialing Whop membership, the owner's `/admin` session, or `X-Sync-Token`.

Add these repository secrets (Settings → Secrets and variables → Actions), then redeploy:

| Secret | Where it comes from |
| --- | --- |
| `WHOP_CLIENT_ID`, `WHOP_CLIENT_SECRET` | Whop Developer dashboard → your app → OAuth. Add the redirect URI `https://proppulse.nexacloudweb.com/api/whop-callback.php` and the scopes `openid profile email`. |
| `WHOP_API_KEY` | Whop Developer dashboard → company API key with `member:basic:read` and `member:email:read`. |
| `WHOP_WEBHOOK_SECRET` | Create a webhook for `https://proppulse.nexacloudweb.com/api/whop-webhook.php` with the events `membership.activated`, `membership.updated`, `payment.succeeded`, `payment.failed`; copy its `ws_…` secret. |
| `WHOP_CHECKOUT_URL` | The checkout link of the $19.99/month plan with the 3-day trial. Set the plan's post-checkout redirect to `https://proppulse.nexacloudweb.com/#/dashboard`. |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | The owner sign-in for `/admin`. The workflow bcrypt-hashes the password; only the hash reaches the server, and only to create the owner account the first time. Later changes are made in `/admin`. |

Session cookies are signed with `SESSION_SECRET` only (32+ characters). It is never derived from `MIGRATE_TOKEN`; without it, sign-in is turned off rather than signed with a weak key.

## Secrets, rotation and the deployment sequence (Milestone 1)

Three independent secrets, each 32+ characters, all different (the config generator refuses to
build otherwise, so a deploy with a missing or reused secret stops before anything is uploaded):

| Secret | Used for | Where it travels |
| --- | --- | --- |
| `MIGRATE_TOKEN` | `api/migrate.php` over HTTPS | `X-Migrate-Token` header or POST body only |
| `SYNC_TOKEN` | `live-check.php`, `X-Preview-Token`, staff access to data endpoints | `X-Sync-Token` header only |
| `SESSION_SECRET` | signing session cookies | never leaves the server |

Generate each with `openssl rand -hex 32`. Optional: `HEARTBEAT_URL` (pinged after every successful
cron sync, e.g. a Healthchecks.io or Better Stack heartbeat URL; the monitor alerts when pings stop)
and `ALERT_WEBHOOK_URL` (a Slack/Discord-compatible incoming webhook; alerts are JSON `{text, content}`).

Order for the first Milestone 1 deploy:

1. Add `SYNC_TOKEN` and `SESSION_SECRET`, and replace `MIGRATE_TOKEN` with a new value (rotation:
   the old one was used in URLs). Optionally add `HEARTBEAT_URL` and `ALERT_WEBHOOK_URL`.
2. Merge. The workflow generates `api/config.php` with all three, uploads it **before** the rest of
   the code (so the new code never runs against an old config), then migrates with the new token.
   The old token stops working as soon as the new config is on the server.
3. The migration is additive: new tables `ops_state`, `ops_events`, `predictions`; new columns on
   `whop_memberships`, `parlays`, `parlay_legs`, `players`. Nothing is dropped or rewritten.
4. Everyone is signed out once (the cookie key changed). Members sign in again with Whop; nothing
   else is lost: picks, parlays and memberships are in MySQL. If the old config already had
   `SESSION_SECRET` set to the same value, nobody is signed out.

### Scheduled work: one CLI cron

HTTP sync triggers are off (`SYNC_ALLOW_HTTP` is written as `false`). StackCP → Scheduled Tasks
must run `php <site folder>/api/sync-props.php --propline --quiet` (the command the deploy prints) or
`php <site folder>/api/sync-props.php` every 15 minutes. Either one also runs these jobs:

- **membership-reconcile** (once a day): rechecks with Whop every membership ending within 48 h,
  ended within 72 h, or past due, so a missed webhook never locks out a paying member.
- **settle-parlays**: settles pending legs from verified final box scores (game-log fallback after
  6 h only when the game matches), without anyone opening the app. Quota-limited runs leave legs
  pending and log `settle_quota`.
- **capture-predictions**: freezes the pre-game prediction (both sides, Edge Score, anchor, prices,
  inputs, model version) for props starting within 48 h. Rows are insert-only.
- **monitor**: evaluates alerts (overdue / failed / stuck syncs, exhausted quotas, missing box scores,
  Whop webhook failures, repeated Whop reconcile failures, settlement quota hits, job failures),
  sends new and resolved alerts to `ALERT_WEBHOOK_URL` (repeats every 6 h while active), and pings
  `HEARTBEAT_URL`. Alerts carry no tokens, emails or customer details (scrubbed before sending).

`GET /api/status.php` shows `cron.lastRunAt` and `cron.overdue` (no run for 45 minutes).
