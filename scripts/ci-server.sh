#!/usr/bin/env bash
# Server-side deploy steps for .github/workflows/deploy.yml:  migrate | smoke | golive
#
# Two transports:
#   SSH   when SSH_HOST, SSH_USER and SSH_PRIVATE_KEY are set: runs the PHP CLI on the server
#         (php api/migrate.php, php api/sync-props.php, php api/live-check.php). StackCDN only
#         fronts HTTP, so its bot challenge cannot block this path. No tokens are needed: CLI
#         access already requires the account's SSH key.
#   HTTP  otherwise: calls https://<site>/api/… with the tokens and detects StackCDN's "Security
#         Verification" bot challenge. If the migration call is blocked, the site migrates itself
#         on its next visit (api/lib/auto-migrate.php) and the result is read back over FTPS.
#
# Env: SITE_URL; MIGRATE_TOKEN (HTTP migrate only, sent as a header); SYNC_TOKEN (HTTP go-live
#      read-only check only, sent as a header); MIGRATE_ID + FTP_SERVER/FTP_USERNAME/FTP_PASSWORD
#      [FTP_REMOTE_DIR=./public_html] [MIGRATE_WAIT_MINUTES=20] for the self-migration fallback; SSH_HOST SSH_USER SSH_PRIVATE_KEY [SSH_PORT]
#      [SSH_KNOWN_HOSTS] [SSH_SITE_DIR=public_html] [SSH_PHP=php]; HAS_PROPLINE; GH_TOKEN for golive.
# Never prints a token or key.
set -uo pipefail

cmd="${1:-}"
SITE_DIR="${SSH_SITE_DIR:-public_html}"
PHP_BIN="${SSH_PHP:-php}"
CHALLENGE_HINT="StackCDN (20i's CDN in front of the site) answered with its bot-check page ('Security Verification', HTTP 401) instead of passing the request to PHP, so this check could not run from GitHub. See docs/DEPLOYMENT.md."

use_ssh() { [ -n "${SSH_HOST:-}" ] && [ -n "${SSH_USER:-}" ] && [ -n "${SSH_PRIVATE_KEY:-}" ]; }

setup_ssh() {
  mkdir -p ~/.ssh && chmod 700 ~/.ssh
  printf '%s\n' "$SSH_PRIVATE_KEY" > ~/.ssh/pp_deploy && chmod 600 ~/.ssh/pp_deploy
  if [ -n "${SSH_KNOWN_HOSTS:-}" ]; then
    printf '%s\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
  else
    ssh-keyscan -p "${SSH_PORT:-22}" -T 15 "$SSH_HOST" > ~/.ssh/known_hosts 2>/dev/null
    echo "::warning::SSH_KNOWN_HOSTS is not set, so the server's host key was trusted on first use. Add the SSH_KNOWN_HOSTS secret to pin it."
  fi
  chmod 600 ~/.ssh/known_hosts
}

# remote <command…>: run a command in the site directory on the server
remote() {
  ssh -i ~/.ssh/pp_deploy -p "${SSH_PORT:-22}" -o BatchMode=yes -o StrictHostKeyChecking=yes \
      -o ConnectTimeout=20 -o ServerAliveInterval=15 "$SSH_USER@$SSH_HOST" \
      "cd $(printf '%q' "$SITE_DIR") && $*"
}

# header_file <name> <value>: write one request header to a private temp file and print its path.
# curl reads it with -H @file, so the token is never on a command line (ps) or in a URL (logs).
header_file() {
  local f; f=$(mktemp); chmod 600 "$f"
  printf '%s: %s\n' "$1" "$2" > "$f"
  printf '%s' "$f"
}

# http_get <path> [header file]: body → $BODY_FILE, status → $HTTP_CODE
BODY_FILE=$(mktemp)
http_get() {
  local args=(--silent --show-error --max-time 300 --output "$BODY_FILE" --write-out '%{http_code}')
  [ -n "${2:-}" ] && args+=(-H "@$2")
  HTTP_CODE=$(curl "${args[@]}" "$SITE_URL/$1") || HTTP_CODE=000
}
is_challenge() { grep -qi '<title>Security Verification</title>' "$BODY_FILE"; }

case "$cmd" in
# ------------------------------------------------------------------------------------ migrate
migrate)
  if use_ssh; then
    echo "Running the migration over SSH (php api/migrate.php on the server)"
    setup_ssh
    remote "test -f api/migrate.php"; rc=$?
    if [ $rc -eq 255 ]; then
      echo "::error title=SSH connection failed::Could not log in to $SSH_HOST as the SSH_USER account (see the ssh message above). Check SSH_HOST / SSH_USER / SSH_PORT, that the deploy public key is added in StackCP → Security → SSH Access, and that SSH_KNOWN_HOSTS matches the server."
      exit 1
    elif [ $rc -ne 0 ]; then
      echo "::error title=Migration over SSH failed::$SITE_DIR/api/migrate.php not found after SSH login. Set the SSH_SITE_DIR secret to the site folder relative to the SSH home directory."
      exit 1
    fi
    out=$(remote "$PHP_BIN api/migrate.php"); rc=$?
    echo "$out"
    if [ $rc -ne 0 ] || ! grep -q '"status": "ok"' <<<"$out"; then
      msg=$(jq -r '"\(.message // "no message")  →  \(.hint // "")"' <<<"$out" 2>/dev/null || echo "exit code $rc")
      echo "::error title=Database migration failed::$msg"
      exit 1
    fi
    exit 0
  fi

  # HTTP: POST /api/migrate.php with the token in the X-Migrate-Token header (read from a private
  # temp file, never on the command line or in the URL). Only 20i's temporary gateway errors are
  # retried here.
  : "${MIGRATE_TOKEN:?MIGRATE_TOKEN is not set}"
  mig_header=$(header_file X-Migrate-Token "$MIGRATE_TOKEN")
  for attempt in 1 2 3 4 5 6; do
    HTTP_CODE=$(curl --silent --show-error --max-time 60 --output "$BODY_FILE" --write-out '%{http_code}' \
      -X POST -H "@$mig_header" -H 'Content-Type: application/x-www-form-urlencoded' --data '' \
      "$SITE_URL/api/migrate.php") || HTTP_CODE=000
    case "$HTTP_CODE" in
      502|503|504|000) echo "Attempt $attempt: HTTP $HTTP_CODE (site not ready yet), retrying in 15s…"; sleep 15 ;;
      *) break ;;
    esac
  done
  if [ "$HTTP_CODE" = "200" ] && grep -q '"status":"ok"' "$BODY_FILE"; then
    jq . "$BODY_FILE"
    exit 0
  fi
  if is_challenge; then
    echo "HTTP $HTTP_CODE: StackCDN's bot check ('Security Verification') answered instead of the site. This is not a PropPulse login error."
  else
    echo "HTTP $HTTP_CODE from api/migrate.php:"
    if jq -e . "$BODY_FILE" >/dev/null 2>&1; then jq . "$BODY_FILE"; else head -c 2000 "$BODY_FILE"; echo; fi
  fi

  # Fallback: the deploy uploaded api/data/migrate-pending.json over FTPS, so the next PHP request
  # to the site (any visitor) runs the migration itself (api/lib/auto-migrate.php) and writes
  # api/data/migrate-result.json, which is read back here over FTPS (not through the CDN).
  if [ -z "${MIGRATE_ID:-}" ] || [ -z "${FTP_SERVER:-}" ]; then
    echo "::error title=Database migration failed::HTTP $HTTP_CODE. $CHALLENGE_HINT"
    exit 1
  fi
  result_path="${FTP_REMOTE_DIR:-./public_html}/api/data/migrate-result.json"
  echo "::notice title=Open the site to finish the database migration::Open $SITE_URL in your browser (any page, once). The site then upgrades its own database; this step is waiting up to ${MIGRATE_WAIT_MINUTES:-20} minutes for it."
  echo "Waiting for the site to run the migration (open $SITE_URL in a browser)…"
  deadline=$(( $(date +%s) + ${MIGRATE_WAIT_MINUTES:-20} * 60 ))
  while :; do
    curl --silent --max-time 30 --output /dev/null "$SITE_URL/api/" || true   # works whenever the CDN lets it through
    # Keep only the JSON object (defensive: an FTP client can add status lines after the file).
    if res=$(scripts/ftps-deploy.sh --cat "$result_path" 2>/dev/null) && res=$(jq -c 'select(type == "object")' 2>/dev/null <<<"$res" | head -n 1; true) \
      && jq -e --arg id "$MIGRATE_ID" '.id == $id' >/dev/null 2>&1 <<<"$res"; then
      jq 'del(.apiDir)' <<<"$res"
      if [ "$(jq -r .status <<<"$res")" = "ok" ]; then
        echo "Database migration completed by the site itself ($(jq -r '.trigger + " at " + .at' <<<"$res"))."
        api_dir=$(jq -r '.apiDir // empty' <<<"$res")
        if [ -n "$api_dir" ]; then
          echo "::notice title=Command for the StackCP scheduled task (PropLine sync every 15 minutes)::php $api_dir/sync-props.php --propline --quiet"
        fi
        exit 0
      fi
      echo "::error title=Database migration failed::$(jq -r '"\(.message // "no message")  →  \(.hint // "")"' <<<"$res")"
      exit 1
    fi
    if [ "$(date +%s)" -ge "$deadline" ]; then
      echo "::error title=Database migration not run yet::Nobody opened $SITE_URL within ${MIGRATE_WAIT_MINUTES:-20} minutes, so the site has not upgraded its database yet. Open the site in your browser, then re-run this workflow (Re-run jobs). Nothing is lost by re-running."
      exit 1
    fi
    sleep 20
  done
  ;;

# -------------------------------------------------------------------------------------- smoke
smoke)
  fail=0; ran=0; blocked=0
  check() { # check <path> <expected substring>
    http_get "$1"
    if is_challenge; then echo "::warning::/$1 → StackCDN bot challenge (HTTP $HTTP_CODE); not checked from this runner"; blocked=$((blocked+1)); return; fi
    ran=$((ran+1))
    if [ "$HTTP_CODE" = "200" ] && grep -q "$2" "$BODY_FILE"; then echo "/$1 → OK"; else echo "::error::/$1 → HTTP $HTTP_CODE, expected $2"; fail=1; fi
  }
  check "" '<div id="root">'
  check "api/" '"ok":true'
  check "api/me.php" '"ok":true'
  check "api/coverage.php" '"leagues"'
  # Members-only data must refuse a visitor who is not signed in
  http_get "api/search-players.php?q=judge&limit=1"
  if is_challenge; then echo "::warning::/api/search-players.php → StackCDN bot challenge; not checked from this runner"; blocked=$((blocked+1))
  else
    ran=$((ran+1))
    if [ "$HTTP_CODE" = "401" ]; then echo "/api/search-players.php → HTTP 401 without sign-in (OK)"; else echo "::error::/api/search-players.php answered HTTP $HTTP_CODE to a visitor who is not signed in (expected 401)"; fail=1; fi
  fi
  # Secrets and tooling must not be downloadable
  for path in api/config.php api/config.local.php database/schema.sql database/tracked-players.json api/data/mock-data.json; do
    http_get "$path"
    if is_challenge; then echo "::warning::/$path → StackCDN bot challenge; not checked from this runner"; blocked=$((blocked+1)); continue; fi
    ran=$((ran+1))
    if [ "$HTTP_CODE" = "200" ]; then echo "::error::$SITE_URL/$path is publicly readable (HTTP $HTTP_CODE)"; fail=1; else echo "$path → HTTP $HTTP_CODE (blocked)"; fi
  done
  if [ $blocked -gt 0 ]; then
    echo "::warning title=Smoke test incomplete::$blocked of $((ran+blocked)) checks were answered by StackCDN's bot challenge, not by the site. $CHALLENGE_HINT"
  fi
  exit $fail
  ;;

# ------------------------------------------------------------------------------------- golive
golive)
  out=golive.md
  fence='```'
  problems=0
  {
    echo "## PropLine go-live check · $(date -u '+%Y-%m-%d %H:%M') UTC"
    echo
    if [ "${HAS_PROPLINE:-}" != "true" ]; then
      echo "Skipped: the PROPLINE_API_KEY secret is not set."
    elif use_ssh; then
      setup_ssh >/dev/null
      echo "_Run on the server over SSH._"
      echo
      echo "### 1. Dry run: \`php api/sync-props.php --propline --sport=NFL --dry-run\` (writes nothing)"
      echo "$fence"; remote "$PHP_BIN api/sync-props.php --propline --sport=NFL --dry-run" 2>&1 | head -c 15000 || problems=1; echo "$fence"
      echo
      echo "### 2. Sync: \`php api/sync-props.php --propline\` (all leagues)"
      echo "$fence"; remote "$PHP_BIN api/sync-props.php --propline" 2>&1 | head -c 20000 || problems=1; echo "$fence"
      echo
      echo "### 3. Readiness and live API read: \`php api/live-check.php\`"
      lc=$(remote "$PHP_BIN api/live-check.php" 2>&1) || problems=1
      echo "${fence}json"; (jq . <<<"$lc" 2>/dev/null || printf '%s\n' "$lc") | head -c 20000; echo "$fence"
    else
      echo "_Run over HTTPS from the GitHub runner. The HTTP sync trigger is off in production (the StackCP cron runs syncs with the PHP CLI), so only the read-only readiness report runs here._"
      echo
      section() { # section <title> <path> <header file>
        echo "### $1"
        http_get "$2" "$3"
        echo "$fence"
        if is_challenge; then echo "BLOCKED: $CHALLENGE_HINT"; problems=1
        elif [ "$HTTP_CODE" != "200" ]; then echo "HTTP $HTTP_CODE"; head -c 2000 "$BODY_FILE"; problems=1
        else (jq . "$BODY_FILE" 2>/dev/null || { cat "$BODY_FILE"; echo; }) | head -c 20000; fi
        echo "$fence"; echo
      }
      if [ -z "${SYNC_TOKEN:-}" ]; then
        echo "Skipped: the SYNC_TOKEN secret is not set."; problems=1
      else
        section "Readiness and live API read: live-check.php" "api/live-check.php" "$(header_file X-Sync-Token "$SYNC_TOKEN")"
      fi
    fi
    echo
    echo "_Posted by the deploy workflow (run ${GITHUB_RUN_ID:-local})._"
  } > "$out" 2>&1
  for secret in "${MIGRATE_TOKEN:-}" "${SYNC_TOKEN:-}"; do
    [ -n "$secret" ] && sed -i "s|${secret}|***|g" "$out" 2>/dev/null
  done
  cat "$out" >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
  if ! gh api "repos/$GITHUB_REPOSITORY/commits/$GITHUB_SHA/comments" -F body=@"$out" > /dev/null; then
    echo "::warning::Could not post the go-live report as a commit comment (see the job summary)"
  fi
  if [ $problems -ne 0 ]; then
    echo "::warning title=PropLine go-live check incomplete::Some checks did not run or failed; see the report."
    exit 1
  fi
  ;;

*)
  echo "usage: ci-server.sh migrate|smoke|golive" >&2
  exit 2
  ;;
esac
