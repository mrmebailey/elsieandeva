#!/usr/bin/env python3
"""Build my_lapse/photos.json (and small thumbnails) for the Elsie & Eva site.

Optional but recommended: thumbnails keep the photo page fast on phones,
instead of loading every full-size camera image.

Run it after new photos are taken, e.g. from cron every 10 minutes:
    */10 * * * * /usr/bin/python3 /var/www/html/update-gallery.py

Thumbnails need Pillow (sudo apt install python3-pil). Without it the
script still writes photos.json, and the site shows the full-size photos.

It also deletes blank night photos first. In the dark the camera saves a
near-black, noisy frame of about 1.65-1.77 MB, while daylight shots are
2 MB and up, so any .jpg under --min-kb (default 1800 KB) is treated as a
night blank and removed, along with its thumbnail. The timelapse script
rebuilds the video from whatever .jpg files remain, and sync-to-argon.sh
mirrors the deletions to the public site.

    update-gallery.py [LAPSE_DIR] [--min-kb N] [--dry-run] [--keep-night]

    --dry-run     list the night photos that would be deleted, delete nothing
    --keep-night  skip the night clean-up entirely
    --min-kb 0    same as --keep-night
"""
import argparse
import json
import os
import sys
import time

ap = argparse.ArgumentParser(description="Build photos.json and thumbnails; delete blank night photos.")
ap.add_argument("lapse_dir", nargs="?", default="/var/www/html/my_lapse")
ap.add_argument("--min-kb", type=int, default=1800,
                help="photos smaller than this many KB are night blanks and get deleted (default 1800)")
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
    from PIL import Image, ImageOps
except ImportError:
    Image = None

def frame_key(name):
    stem = os.path.splitext(name)[0]
    return (0, int(stem), "") if stem.isdigit() else (1, 0, name)


def delete_night_photos():
    """Delete .jpg photos below the size threshold (dark night frames)."""
    if ARGS.keep_night or ARGS.min_kb <= 0:
        return
    if os.path.exists(TIMELAPSE_LOCK) and not ARGS.dry_run:
        print("timelapse is being built, leaving night photos for next run")
        return
    limit = ARGS.min_kb * 1000
    jpgs = sorted(
        (f for f in os.listdir(LAPSE_DIR)
         if f.lower().endswith((".jpg", ".jpeg")) and os.path.isfile(os.path.join(LAPSE_DIR, f))),
        key=frame_key,
    )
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
        if st.st_size >= limit or now - st.st_mtime < MIN_AGE_S:
            continue
        if ARGS.dry_run:
            print(f"would delete night photo {name} ({st.st_size // 1000} KB)")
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
    if removed:
        verb = "would delete" if ARGS.dry_run else "deleted"
        print(f"{verb} {removed} night photo{'s' if removed != 1 else ''} under {ARGS.min_kb} KB")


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
