#!/usr/bin/env python3
"""Build my_lapse/photos.json (and small thumbnails) for the Elsie & Eva site.

Optional but recommended: thumbnails keep the photo page fast on phones,
instead of loading every full-size camera image.

Run it after new photos are taken, e.g. from cron every 10 minutes:
    */10 * * * * /usr/bin/python3 /var/www/html/update-gallery.py

Thumbnails need Pillow (sudo apt install python3-pil). Without it the
script still writes photos.json, and the site shows the full-size photos.
"""
import json
import os
import sys

LAPSE_DIR = sys.argv[1] if len(sys.argv) > 1 else "/var/www/html/my_lapse"
THUMB_DIR = os.path.join(LAPSE_DIR, "thumbs")
THUMB_SIZE = (480, 480)
EXTS = (".jpg", ".jpeg", ".png", ".webp")

try:
    from PIL import Image, ImageOps
except ImportError:
    Image = None

def main():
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
