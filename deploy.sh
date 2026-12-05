#!/usr/bin/env bash
# Deploy the Elsie & Eva site to the Raspberry Pi.
#
#   ./deploy.sh            copy the site and refresh the photo list
#                          (also copies sync-to-argon.sh to the Pi's home folder)
#   ./deploy.sh --cron     also install a cron job on the Pi that runs
#                          sync-to-argon.sh every 10 minutes (refreshes the
#                          photo list/thumbnails and mirrors the site to argon),
#                          then runs one sync straight away
#
# Override the target with env vars, e.g. PI_HOST=192.168.1.50 ./deploy.sh

set -euo pipefail

PI_USER="${PI_USER:-pi}"
PI_HOST="${PI_HOST:-192.168.1.195}"
WEB_ROOT="${WEB_ROOT:-/var/www/html}"
TARGET="$PI_USER@$PI_HOST"

SITE_DIR="$(cd "$(dirname "$0")/site" && pwd)"
STAGE="elsieandeva-deploy"   # temporary folder in the pi user's home

INSTALL_CRON=0
[[ "${1:-}" == "--cron" ]] && INSTALL_CRON=1

say() { printf '\n\033[1;35m🐾 %s\033[0m\n' "$*"; }

say "Checking we can reach $TARGET…"
ssh -o BatchMode=yes -o ConnectTimeout=5 "$TARGET" true \
  || { echo "Can't ssh to $TARGET. Is the Pi on and are the keys set up?"; exit 1; }

say "Copying site files…"
# Stamp the CSS/JS links with a fresh version so browsers don't keep using
# old cached copies after a deploy.
LOCAL_STAGE="$(mktemp -d)"
trap 'rm -rf "$LOCAL_STAGE"' EXIT
cp -r "$SITE_DIR"/. "$LOCAL_STAGE"/
sed -i.bak "s/?v=dev/?v=$(date +%s)/g" "$LOCAL_STAGE/index.html" && rm -f "$LOCAL_STAGE/index.html.bak"
ssh "$TARGET" "rm -rf ~/$STAGE && mkdir -p ~/$STAGE"
scp -q -r "$LOCAL_STAGE"/* "$TARGET:~/$STAGE/"

# Copy into the web root. Use sudo only if the pi user can't write there
# (/var/www/html is usually owned by root). my_lapse/ is never touched.
say "Installing into $WEB_ROOT…"
ssh "$TARGET" bash -s -- "$STAGE" "$WEB_ROOT" <<'REMOTE'
set -euo pipefail
STAGE="$HOME/$1"; WEB_ROOT="$2"
SUDO=""
if [ ! -w "$WEB_ROOT" ]; then
  sudo -n true 2>/dev/null || { echo "Need sudo to write to $WEB_ROOT, but it asks for a password."; exit 1; }
  SUDO="sudo"
fi
$SUDO mkdir -p "$WEB_ROOT/img" "$WEB_ROOT/my_lapse"
$SUDO cp -r "$STAGE"/. "$WEB_ROOT"/
$SUDO chmod 755 "$WEB_ROOT/update-gallery.py"
$SUDO find "$WEB_ROOT" -maxdepth 1 -type f -exec chmod a+r {} +
$SUDO chmod -R a+rX "$WEB_ROOT/img"
rm -rf "$STAGE"
REMOTE

say "Refreshing the photo list…"
ssh "$TARGET" bash -s -- "$WEB_ROOT" <<'REMOTE'
WEB_ROOT="$1"
if ! python3 -c "import PIL" 2>/dev/null; then
  echo "Note: Pillow isn't installed, so no thumbnails (the gallery will use full-size photos)."
  echo "      Fix with: ssh pi@<pi> sudo apt install -y python3-pil"
fi
if [ -w "$WEB_ROOT/my_lapse" ]; then
  python3 "$WEB_ROOT/update-gallery.py" "$WEB_ROOT/my_lapse"
else
  sudo -n python3 "$WEB_ROOT/update-gallery.py" "$WEB_ROOT/my_lapse" \
    || echo "Couldn't write to $WEB_ROOT/my_lapse; the gallery will fall back to the directory listing."
fi
REMOTE

say "Copying sync-to-argon.sh to the Pi…"
scp -q "$(dirname "$0")/sync-to-argon.sh" "$TARGET:~/sync-to-argon.sh"
ssh "$TARGET" "chmod 755 ~/sync-to-argon.sh"

if [[ $INSTALL_CRON -eq 1 ]]; then
  say "Installing cron job (sync to argon every 10 minutes)…"
  ssh "$TARGET" bash -s <<'REMOTE'
LINE="*/10 * * * * $HOME/sync-to-argon.sh"
# Replace any older update-gallery / sync lines (the sync refreshes the gallery itself).
( crontab -l 2>/dev/null | grep -v -e 'update-gallery.py' -e 'sync-to-argon.sh' ; echo "$LINE" ) | crontab -
echo "Cron job set for user $(whoami):"
crontab -l | grep sync-to-argon.sh
REMOTE

  say "Running a first sync to argon…"
  ssh "$TARGET" '~/sync-to-argon.sh -v' || echo "First sync failed; see ~/sync-to-argon.log on the Pi."
fi

say "Done! Visit http://$PI_HOST/ 🐈‍⬛🐈‍⬛"
