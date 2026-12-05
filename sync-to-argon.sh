#!/usr/bin/env bash
# Mirror the Elsie & Eva site (pages, photos, thumbnails and timelapse) from
# this Raspberry Pi to the public web server.
#
# Runs on the Pi, from cron. deploy.sh --cron installs it as
# ~/sync-to-argon.sh with a cron entry every 10 minutes, or add one by hand:
#   */10 * * * * $HOME/sync-to-argon.sh
#
# Run it by hand to see what it does:   ~/sync-to-argon.sh -v
# Preview without changing anything:    ~/sync-to-argon.sh --dry-run
#
# Settings can be overridden with environment variables.

set -euo pipefail

SRC="${SRC:-/var/www/html}"                          # site on this Pi
DEST_HOST="${DEST_HOST:-pi@argon}"                   # public web server
DEST_DIR="${DEST_DIR:-/var/www/elsieandeva.ddns.net}"
LOG="${LOG:-$HOME/sync-to-argon.log}"
LOCK="${LOCK:-/tmp/sync-to-argon.lock}"

VERBOSE=0
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    -v) VERBOSE=1 ;;
    -n|--dry-run) DRY_RUN=1; VERBOSE=1 ;;   # show what would change, change nothing
  esac
done

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $*"
  echo "$line" >> "$LOG"
  [[ $VERBOSE -eq 1 ]] && echo "$line"
  return 0
}

# Keep the log from growing forever (keep the last 1000 lines).
if [[ -f "$LOG" ]] && [[ $(wc -l < "$LOG") -gt 2000 ]]; then
  tail -n 1000 "$LOG" > "$LOG.tmp" && mv "$LOG.tmp" "$LOG"
fi

# Only one copy at a time: a big timelapse upload can take longer than the
# cron interval.
exec 9>"$LOCK"
if ! flock -n 9; then
  log "Previous sync still running, skipping."
  exit 0
fi

# Safety check: never mirror an empty or missing folder, because --delete
# would then wipe the public site.
if [[ ! -f "$SRC/index.html" || ! -d "$SRC/my_lapse" ]]; then
  log "ERROR: $SRC doesn't look like the site (no index.html or my_lapse/). Not syncing."
  exit 1
fi

# Refresh the photo list and thumbnails first, so they go up with the photos.
if [[ -x "$SRC/update-gallery.py" || -f "$SRC/update-gallery.py" ]]; then
  python3 "$SRC/update-gallery.py" "$SRC/my_lapse" >/dev/null 2>>"$LOG" \
    || log "WARNING: update-gallery.py failed; syncing anyway."
fi

SSH_OPTS="-o BatchMode=yes -o ConnectTimeout=10 -o ServerAliveInterval=15"

# Use sudo on argon only if pi can't write to the site folder directly.
RSYNC_PATH="rsync"
if ! ssh $SSH_OPTS "$DEST_HOST" "mkdir -p '$DEST_DIR' 2>/dev/null; test -w '$DEST_DIR'"; then
  if ssh $SSH_OPTS "$DEST_HOST" "sudo -n mkdir -p '$DEST_DIR'"; then
    RSYNC_PATH="sudo rsync"
  else
    log "ERROR: can't reach $DEST_HOST, or can't write to $DEST_DIR there."
    exit 1
  fi
fi

RSYNC_OPTS=(
  -rlt                      # recurse, keep symlinks and modification times
  --chmod=D755,F644         # readable by the web server, whoever owns them
  --delete-delay            # remove files deleted here, after the copy succeeds
  --delay-updates           # swap new files in at the end, so visitors never see half a file
  --partial-dir=.rsync-partial  # resume a big timelapse upload if it's cut off
  --exclude=.well-known/    # leave Let's Encrypt / certbot files on argon alone
  --exclude=.rsync-partial/
  --exclude=.~tmp~/
  --exclude='*.tmp'
  --exclude=update-gallery.py
  -e "ssh $SSH_OPTS"
  --rsync-path="$RSYNC_PATH"
  --stats
)
if [[ $DRY_RUN -eq 1 ]]; then
  RSYNC_OPTS+=(--dry-run --itemize-changes)
elif [[ $VERBOSE -eq 1 ]]; then
  RSYNC_OPTS+=(--info=progress2)
fi

log "Syncing $SRC/ -> $DEST_HOST:$DEST_DIR/ (rsync path: $RSYNC_PATH)"
START=$(date +%s)
if OUT=$(rsync "${RSYNC_OPTS[@]}" "$SRC/" "$DEST_HOST:$DEST_DIR/" 2>&1); then
  SENT=$(grep -E 'Number of regular files transferred' <<<"$OUT" | grep -oE '[0-9,]+$' || echo "?")
  if [[ $DRY_RUN -eq 1 ]]; then
    log "Dry run OK, $SENT file(s) would be updated."
  else
    log "OK in $(( $(date +%s) - START ))s, $SENT file(s) updated."
  fi
  if [[ $DRY_RUN -eq 1 ]]; then echo "$OUT"; echo "(dry run: nothing was changed)"
  elif [[ $VERBOSE -eq 1 ]]; then echo "$OUT" | tail -n 16; fi
else
  log "ERROR: rsync failed:"
  echo "$OUT" | tail -n 20 >> "$LOG"
  [[ $VERBOSE -eq 1 ]] && echo "$OUT" | tail -n 20
  exit 1
fi
