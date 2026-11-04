"""Shorten the photographed earbud lead so the drawn lead can curve into the plug.

In the approved scene the photographed lead stops just above the iPod's jack,
which forced the drawn lead (desk.js) into a sharp V. This removes the last part
of the photographed lead and its shadow by cloning the same wood rows from a
little to the right (the grain runs horizontally), with a feathered edge.

python3 ipod/desk/source/trim_lead.py scene-02.png scene-02-trimmed.png
python3 ipod/desk/source/prepare_assets.py scene-02-trimmed.png

Coordinates below are in the 2560x1440 scene space used by desk.js.
"""
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageOps

# Centreline of the photographed lead (2560 space), measured from scene-02,
# from just below where the drawn lead takes over (desk.js LEAD_START) to its tip.
LEAD = [(1201, 240), (1210, 250), (1219, 260), (1227, 270), (1236, 280), (1244, 290),
        (1252, 300), (1260, 310), (1267, 320), (1274, 330), (1280, 340), (1287, 350),
        (1293, 360), (1297, 368), (1300, 376)]
SHADOW_LEFT = 58   # its soft shadow falls up to this far to the left
SHIFT = 86         # clone source: same rows, this far to the right (clear of both)

def main(source, target):
    scene = ImageOps.exif_transpose(Image.open(source)).convert('RGB')
    scene = ImageOps.fit(scene, (round(scene.height * 16 / 9), scene.height), Image.Resampling.LANCZOS)
    scale = scene.width / 2560
    mask = Image.new('L', scene.size, 0)
    draw = ImageDraw.Draw(mask)
    # One band per lead point: from the shadow's far edge to just right of the lead.
    left = [((x - SHADOW_LEFT) * scale, y * scale) for x, y in LEAD]
    right = [((x + 11) * scale, y * scale) for x, y in LEAD]
    draw.polygon(left + right[::-1], fill=255)
    # The tip's shadow lands a little below and left of the tip.
    tx, ty = LEAD[-1]
    draw.polygon([((tx - SHADOW_LEFT) * scale, ty * scale), ((tx + 11) * scale, ty * scale),
                  ((tx - 4) * scale, (ty + 20) * scale), ((tx - 30) * scale, (ty + 20) * scale)], fill=255)
    # Feather so no seam shows; the drawn lead covers the top edge.
    mask = mask.filter(ImageFilter.GaussianBlur(4 * scale))
    shift = round(SHIFT * scale)
    donor = scene.crop((shift, 0, scene.width, scene.height))
    donor_full = scene.copy()
    donor_full.paste(donor, (0, 0))
    result = Image.composite(donor_full, scene, mask)
    result.save(target)
    print(f'wrote {target} {result.size}')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
