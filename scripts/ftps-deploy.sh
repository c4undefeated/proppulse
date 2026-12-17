#!/usr/bin/env bash
# Upload a folder to an FTPS server with lftp (explicit TLS on port 21).
#
#   FTP_SERVER=host FTP_USERNAME=user FTP_PASSWORD=pass scripts/ftps-deploy.sh <local-dir> <remote-dir>
#   … scripts/ftps-deploy.sh --cat <remote-file>      print one remote file (exit 1 if it is missing)
#
# Why lftp instead of a Node FTP client: some shared hosts (20i included) reset the encrypted
# data socket in ways that make single-shot clients abort the whole deploy. lftp reconnects and
# retries per file, and if a full attempt still fails we retry once with TLS 1.3 disabled, the
# usual fix for FTPS servers that require TLS session reuse on the data channel.
#
# Uploads only (mirror --reverse without --delete): files that exist only on the server, such
# as a hand-made api/config.local.php, are never removed. The password is passed through the
# LFTP_PASSWORD environment variable, never on a command line or in a script file.
set -euo pipefail

CAT_FILE=""
if [ "${1:-}" = "--cat" ]; then
  CAT_FILE=${2:?remote file}
else
  LOCAL_DIR=${1:?local dir}
  REMOTE_DIR=${2:?remote dir}
fi
: "${FTP_SERVER:?FTP_SERVER is not set}" "${FTP_USERNAME:?FTP_USERNAME is not set}" "${FTP_PASSWORD:?FTP_PASSWORD is not set}"
FTP_PORT=${FTP_PORT:-21}
VERIFY_CERT=${FTP_VERIFY_CERT:-no}   # "security: loose" equivalent; 20i certs are issued for the FTP host, not your domain

# Accept "ftp.example.com", "ftp://ftp.example.com" or "ftp.example.com:21".
host=${FTP_SERVER#*://}
host=${host%%/*}
if [[ $host == *:* ]]; then FTP_PORT=${host##*:}; host=${host%%:*}; fi

export LFTP_PASSWORD=$FTP_PASSWORD

run_lftp() {
  local tls_priority=$1 action
  if [ -n "$CAT_FILE" ]; then
    action="cat \"$CAT_FILE\""
  else
    # api/config.php goes up first, on its own, so the new code never starts against an old config
    # (e.g. without SESSION_SECRET) while the rest of the bundle is still uploading.
    action="mkdir -p -f \"$REMOTE_DIR\""
    if [ -f "$LOCAL_DIR/api/config.php" ]; then
      action="$action
    mkdir -p -f \"$REMOTE_DIR/api\"
    put \"$LOCAL_DIR/api/config.php\" -o \"$REMOTE_DIR/api/config.php\""
    fi
    action="$action
    mirror --reverse --verbose=1 --no-perms --exclude-glob .git* --exclude-glob .DS_Store \"$LOCAL_DIR\" \"$REMOTE_DIR\""
  fi
  # cmd:verbose shows the server's messages for an upload, but in --cat mode it would add
  # "N bytes transferred" to stdout after the file, and the deploy could no longer parse the
  # migration result it reads back (it then waited 20 minutes for a migration that had run).
  local verbose=true
  if [ -n "$CAT_FILE" ]; then verbose=false; fi
  lftp -c "
    set cmd:fail-exit true
    set cmd:verbose $verbose
    set ftp:ssl-force true
    set ftp:ssl-protect-data true
    set ftp:ssl-protect-list true
    set ssl:verify-certificate $VERIFY_CERT
    ${tls_priority:+set ssl:priority \"$tls_priority\"}
    set ftp:passive-mode true
    set ftp:prefer-epsv false
    set net:timeout 30
    set net:max-retries 5
    set net:reconnect-interval-base 5
    set net:reconnect-interval-max 30
    set net:persist-retries 0
    set mirror:parallel-transfer-count 3
    open --env-password -u \"$FTP_USERNAME\" -p $FTP_PORT \"$host\"
    $action
  "
}

if [ -n "$CAT_FILE" ]; then
  run_lftp "" 2>/dev/null || run_lftp "NORMAL:-VERS-TLS1.3" 2>/dev/null
  exit $?
fi

# Run one upload attempt and show lftp's own output (including the server's error, e.g. a refused
# login or connection), with the password, username and host masked so they never reach the log.
upload_attempt() {
  local log status=0 line
  log=$(mktemp)
  run_lftp "$1" >"$log" 2>&1 || status=$?
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line//"$FTP_PASSWORD"/***}
    line=${line//"$FTP_USERNAME"/***}
    line=${line//"$host"/***}
    printf '%s\n' "$line"
  done <"$log"
  rm -f "$log"
  if [ "$status" -ne 0 ]; then echo "lftp exited with status $status"; fi
  return "$status"
}

echo "Uploading $LOCAL_DIR → $REMOTE_DIR over FTPS (explicit TLS, port $FTP_PORT)"
if upload_attempt ""; then
  echo "Upload complete."
  exit 0
fi
echo "::warning::FTPS upload failed with default TLS settings; retrying with TLS 1.2 only"
if upload_attempt "NORMAL:-VERS-TLS1.3"; then
  echo "Upload complete (TLS 1.2)."
  exit 0
fi
echo "::error::FTPS upload failed on both attempts; see the lftp messages above (check the FTP login in 20i StackCP and that FTP access is not locked)."
exit 1
