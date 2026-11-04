"""Rebuild responsive desk assets with Pillow (authoring only, no site build step).

python3 ipod/desk/source/prepare_assets.py /path/to/approved-scene.png
The real site photos and cover are resized, never redrawn by AI.
"""
import json
import sys
from pathlib import Path
from PIL import Image, ImageOps

here = Path(__file__).resolve().parent
repo = here.parents[2]
out = here.parent / 'images'
out.mkdir(exist_ok=True)
manifest_file = here.parent / 'asset-sizes.json'
manifest = ([entry for entry in json.loads(manifest_file.read_text()) if entry['file'].startswith('desk-')]
            if len(sys.argv) <= 1 and manifest_file.exists() else [])

def save(image, name, widths, quality=84):
    for width in widths:
        height = round(image.height * width / image.width)
        scaled = image.resize((width, height), Image.Resampling.LANCZOS)
        for fmt, extension, settings in [('WEBP', 'webp', {'quality': quality, 'method': 6}),
                                         ('JPEG', 'jpg', {'quality': quality, 'optimize': True, 'progressive': True})]:
            path = out / f'{name}-{width}.{extension}'
            scaled.save(path, fmt, **settings)
            manifest.append({'file': path.name, 'width': width, 'height': height, 'bytes': path.stat().st_size})

if len(sys.argv) > 1:
    base = ImageOps.exif_transpose(Image.open(sys.argv[1])).convert('RGB')
    base = ImageOps.fit(base, (round(base.height * 16 / 9), base.height), Image.Resampling.LANCZOS)
    save(base, 'desk', [1280, 1920, 2560], 85)
for name, source, widths in [
    ('cover', 'music/art/demos-and-outtakes-600.jpg', [600]),
    ('studio-1', 'assets/album-studio-1.jpg', [640]),
    ('studio-2', 'assets/album-studio-2.jpg', [640]),
    ('studio-6', 'assets/album-studio-6.jpg', [640]),
    ('press-q', 'assets/press-q-review.jpg', [480]),
    ('press-express', 'assets/press-sunday-express-review.jpg', [480]),
]:
    photo = ImageOps.exif_transpose(Image.open(repo / source)).convert('RGB')
    save(photo, name, widths, 88)
(here.parent / 'asset-sizes.json').write_text(json.dumps(manifest, indent=2) + '\n')
print(json.dumps(manifest, indent=2))
