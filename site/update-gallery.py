#!/usr/bin/env python3
"""Build my_lapse/photos.json (and small thumbnails) for the Elsie & Eva site.

Optional but recommended: thumbnails keep the photo page fast on phones,
instead of loading every full-size camera image.

Run it after new photos are taken, e.g. from cron every 10 minutes:
    */10 * * * * /usr/bin/python3 /var/www/html/update-gallery.py

Thumbnails need Pillow (sudo apt install python3-pil). Without it the
script still writes photos.json, and the site shows the full-size photos.

It also deletes dark night photos first. Each .jpg's average brightness
(0 = black, 255 = white) is measured; anything under --min-brightness
(default 10) is a dark frame and is removed, along with its thumbnail.
Night frames measure about 2-4 and dusk/lamp-lit ones 7-9, while photos
you can actually see something in are 12 and up. Brightness is cached in
thumbs/brightness.json so each photo is only measured once. Without Pillow
it falls back to file size: under --min-kb (default 1800 KB) is deleted.
The timelapse script rebuilds the video from whatever .jpg files remain,
and sync-to-argon.sh mirrors the deletions to the public site.

    update-gallery.py [LAPSE_DIR] [--min-brightness N] [--min-kb N]
                      [--dry-run] [--keep-night]

    --dry-run     list the dark photos that would be deleted, delete nothing
    --keep-night  skip the dark-photo clean-up entirely
"""
import argparse
import json
import os
import sys
import time

ap = argparse.ArgumentParser(description="Build photos.json and thumbnails; delete blank night photos.")
ap.add_argument("lapse_dir", nargs="?", default="/var/www/html/my_lapse")
ap.add_argument("--min-brightness", type=float, default=10,
                help="photos darker than this average brightness (0-255) get deleted (default 10)")
ap.add_argument("--min-kb", type=int, default=1800,
                help="without Pillow: photos smaller than this many KB get deleted (default 1800)")
ap.add_argument("--dry-run", action="store_true", help="show which night photos would be deleted, delete nothing")
ap.add_argument("--keep-night", action="store_true", help="don't delete night photos")
ARGS = ap.parse_args()

LAPSE_DIR = ARGS.lapse_dir
THUMB_DIR = os.path.join(LAPSE_DIR, "thumbs")
# timeLapse_v3.py holds this lock while it takes a photo and rebuilds the
# video; deleting a frame then would break that ffmpeg run.
TIMELAPSE_LOCK = "/var/lock/pitimelapse_v3"
MIN_AGE_S = 120  # never touch a photo this new: it may still be being written
THUMB_SIZE = (480, 480)
EXTS = (".jpg", ".jpeg", ".png", ".webp")

try:
    from PIL import Image, ImageOps, ImageStat
except ImportError:
    Image = None

def frame_key(name):
    stem = os.path.splitext(name)[0]
    return (0, int(stem), "") if stem.isdigit() else (1, 0, name)


BRIGHTNESS_CACHE = os.path.join(THUMB_DIR, "brightness.json")


def brightness(path):
    """Average brightness 0-255, decoding the JPEG at 1/8 size for speed."""
    with Image.open(path) as im:
        im.draft("L", (im.width // 8, im.height // 8))
        im = im.convert("L")
        return ImageStat.Stat(im).mean[0]


def delete_night_photos():
    """Delete dark (night) .jpg photos and their thumbnails."""
    if ARGS.keep_night:
        return
    if os.path.exists(TIMELAPSE_LOCK) and not ARGS.dry_run:
        print("timelapse is being built, leaving dark photos for next run")
        return
    jpgs = sorted(
        (f for f in os.listdir(LAPSE_DIR)
         if f.lower().endswith((".jpg", ".jpeg")) and os.path.isfile(os.path.join(LAPSE_DIR, f))),
        key=frame_key,
    )
    cache = {}
    if Image:
        try:
            with open(BRIGHTNESS_CACHE) as f:
                cache = json.load(f)
        except (OSError, ValueError):
            cache = {}
    new_cache = {}

    # Always keep the newest frame: the timelapse script numbers the next
    # photo from it, and it may only just have been taken.
    candidates = jpgs[:-1]
    now = time.time()
    removed = 0
    for name in candidates:
        path = os.path.join(LAPSE_DIR, name)
        try:
            st = os.stat(path)
        except FileNotFoundError:
            continue
        if now - st.st_mtime < MIN_AGE_S:
            continue
        if Image:
            key = f"{st.st_mtime:.0f}:{st.st_size}"
            hit = cache.get(name)
            if hit and hit.get("key") == key:
                level = hit["b"]
            else:
                try:
                    level = round(brightness(path), 1)
                except Exception as e:  # half-written or corrupt - try next run
                    print(f"can't read {name}: {e}", file=sys.stderr)
                    continue
            dark = level < ARGS.min_brightness
            why = f"brightness {level}"
            if not dark:
                new_cache[name] = {"key": key, "b": level}
        else:
            dark = ARGS.min_kb > 0 and st.st_size < ARGS.min_kb * 1000
            why = f"{st.st_size // 1000} KB"
        if not dark:
            continue
        if ARGS.dry_run:
            print(f"would delete dark photo {name} ({why})")
            removed += 1
            continue
        try:
            os.remove(path)
            removed += 1
            thumb = os.path.join(THUMB_DIR, os.path.splitext(name)[0] + ".jpg")
            if os.path.exists(thumb):
                os.remove(thumb)
        except OSError as e:
            print(f"couldn't delete {name}: {e}", file=sys.stderr)

    if Image and not ARGS.dry_run:
        try:
            os.makedirs(THUMB_DIR, exist_ok=True)
            tmp = BRIGHTNESS_CACHE + ".tmp"
            with open(tmp, "w") as f:
                json.dump(new_cache, f)
            os.replace(tmp, BRIGHTNESS_CACHE)
        except OSError as e:
            print(f"couldn't save brightness cache: {e}", file=sys.stderr)
    if removed:
        verb = "would delete" if ARGS.dry_run else "deleted"
        print(f"{verb} {removed} dark photo{'s' if removed != 1 else ''}")


def main():
    delete_night_photos()
    names = sorted(
        f for f in os.listdir(LAPSE_DIR)
        if f.lower().endswith(EXTS) and os.path.isfile(os.path.join(LAPSE_DIR, f))
    )
    if Image:
        os.makedirs(THUMB_DIR, exist_ok=True)

    photos = []
    for name in names:
        entry = {"file": name}
        if Image:
            src = os.path.join(LAPSE_DIR, name)
            thumb_name = os.path.splitext(name)[0] + ".jpg"
            dst = os.path.join(THUMB_DIR, thumb_name)
            try:
                if not os.path.exists(dst) or os.path.getmtime(dst) < os.path.getmtime(src):
                    with Image.open(src) as im:
                        im = ImageOps.exif_transpose(im).convert("RGB")
                        im.thumbnail(THUMB_SIZE)
                        im.save(dst, "JPEG", quality=78, optimize=True)
                entry["thumb"] = "thumbs/" + thumb_name
            except Exception as e:  # half-written photo, etc. - try again next run
                if os.path.exists(dst):
                    # e.g. another run (as root) already made it: use that one
                    entry["thumb"] = "thumbs/" + thumb_name
                else:
                    print(f"skip thumb for {name}: {e}", file=sys.stderr)
        photos.append(entry)

    out = os.path.join(LAPSE_DIR, "photos.json")
    tmp = out + ".tmp"
    with open(tmp, "w") as f:
        json.dump({"photos": photos}, f)
    os.replace(tmp, out)
    print(f"{len(photos)} photos listed in {out}")

if __name__ == "__main__":
    main()
