"""
Cuts the Process section's collage pieces out of public-domain museum photographs.

Run headless from the repo root, pointing at a folder of the originals (named by Met object ID,
downloaded from the URLs below):
  SRC=/path/to/originals /Applications/Blender.app/Contents/MacOS/Blender -b -P scripts/collage/cutouts.py

For each piece: crop, flood-fill the photo's backdrop away from the edges (so holes inside the
object stay), then give it a scissor-cut paper border, like a cutout in a collage. Writes
src/assets/process/collage/<name>.png.

All originals are from The Metropolitan Museum of Art's Open Access collection: public domain
(CC0), https://www.metmuseum.org/about-the-met/policies-and-procedures/image-resource
"""
import os

import bpy
import numpy as np

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SRC = os.environ['SRC']
OUT = os.path.join(ROOT, 'src', 'assets', 'process', 'collage')
os.makedirs(OUT, exist_ok=True)

# name: (Met object ID, crop as fractions (left, top, right, bottom), backdrop tolerance,
#        paper border in px (0: none), source URL)
PIECES = {
    'pencil': (210039, (0.0, 0.25, 1.0, 0.75), 0.10, 7,
               'https://www.metmuseum.org/art/collection/search/210039'),
    'envelope': (725400, (0.02, 0.03, 0.98, 0.97), 0.16, 0,
                 'https://www.metmuseum.org/art/collection/search/725400'),
    'instruments': (198857, (0.12, 0.15, 0.95, 0.86), 0.2, 7,
                    'https://www.metmuseum.org/art/collection/search/198857'),
    'compass': (194136, (0.25, 0.42, 0.75, 0.84), 0.12, 7,
                'https://www.metmuseum.org/art/collection/search/194136'),
    'trunk': (727018, (0.0, 0.0, 1.0, 1.0), 0.08, 0,
              'https://www.metmuseum.org/art/collection/search/727018'),
    'medal': (14666, (0.0, 0.0, 1.0, 1.0), 0.2, 7,
              'https://www.metmuseum.org/art/collection/search/14666'),
    'cartouche': (815781, (0.0, 0.0, 1.0, 1.0), 0.13, 0,
                  'https://www.metmuseum.org/art/collection/search/815781'),
}
PAPER = np.array([0.985, 0.97, 0.93], dtype=np.float32)
MAX = 720


def dilate(mask, steps=1):
    for _ in range(steps):
        m = mask.copy()
        m[1:] |= mask[:-1]
        m[:-1] |= mask[1:]
        m[:, 1:] |= mask[:, :-1]
        m[:, :-1] |= mask[:, 1:]
        mask = m
    return mask


def blur(a):
    out = a.copy()
    out[1:-1, 1:-1] = (a[1:-1, 1:-1] * 4 + a[:-2, 1:-1] + a[2:, 1:-1] + a[1:-1, :-2] + a[1:-1, 2:]) / 8
    return out


for name, (oid, (l, t, r, b), tol, border, _url) in PIECES.items():
    img = bpy.data.images.load(os.path.join(SRC, f'{oid}.jpg'))
    w, h = img.size
    px = np.array(img.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1]  # top row first
    px = px[int(t * h):int(b * h), int(l * w):int(r * w), :3]
    h, w = px.shape[:2]

    # The backdrop: like the colour along the edges, and reachable from them.
    edge = np.concatenate([px[0], px[-1], px[:, 0], px[:, -1]])
    ref = np.median(edge, axis=0)
    like = np.abs(px - ref).max(axis=2) < tol
    # Photo backdrops are gradients: compare to the local edge colour too, column by column.
    like |= np.abs(px - px[:1]).max(axis=2) < tol * 0.6
    reach = np.zeros_like(like)
    reach[0], reach[-1], reach[:, 0], reach[:, -1] = like[0], like[-1], like[:, 0], like[:, -1]
    while True:
        grown = dilate(reach) & like
        if grown.sum() == reach.sum():
            break
        reach = grown
    keep = ~reach
    # Drop specks: keep only what survives an open (erode then dilate).
    keep = ~dilate(~keep, 1)
    keep = dilate(keep, 1)
    if name == 'medal':
        # A coin: clip to its circle, which also drops the photo's drop shadow (down and right
        # of it, so the top and left edges of what's kept are the coin's own).
        ys, xs = np.where(keep)
        d = 0.87 * (xs.max() - xs.min())
        cy, cx = ys.min() + d / 2, xs.min() + d / 2
        yy, xx = np.mgrid[0:h, 0:w]
        keep &= (yy - cy) ** 2 + (xx - cx) ** 2 < (d / 2) ** 2
    alpha = blur(keep.astype(np.float32))

    rgba = np.concatenate([px, alpha[..., None]], axis=2)
    if border:
        pad = border + 2
        rgba = np.pad(rgba, ((pad, pad), (pad, pad), (0, 0)))
        cut = dilate(np.pad(keep, pad), border)
        paper = blur(cut.astype(np.float32))
        a = rgba[..., 3:4]
        rgba[..., :3] = rgba[..., :3] * a + PAPER * (1 - a)
        rgba[..., 3] = np.maximum(paper, rgba[..., 3])

    # Trim to the piece, then fit within MAX.
    ys, xs = np.where(rgba[..., 3] > 0.02)
    rgba = rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = rgba.shape[:2]
    out = bpy.data.images.new(name, w, h, alpha=True)
    out.pixels = rgba[::-1].ravel()
    s = MAX / max(w, h)
    if s < 1:
        out.scale(int(w * s), int(h * s))
    out.filepath_raw = os.path.join(OUT, f'{name}.png')
    out.file_format = 'PNG'
    out.save()
    print('wrote', name, out.size[:])
