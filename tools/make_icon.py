"""Generate the plugin icon: a chibi girl with silver hair and a pink kimono.

Drawn from the reference the user supplied (left figure of the banner): silver
hair with a flower ornament, pink-tinted kimono, rounded badge framing.
Output is a 512x512 PNG plus a 180x180 tile, since the plugin market accepts
raster images only and rejects vectors.
"""

import os
from PIL import Image, ImageDraw

SIZE = 512
SS = 4  # supersampling factor for smooth edges
W = SIZE * SS

OUT_DIR = os.path.dirname(os.path.abspath(__file__))
PLUGIN_DIR = os.path.dirname(OUT_DIR)


def s(v):
    """Scale a design-space (512) value to the supersampled canvas."""
    return v * SS


def ellipse(draw, cx, cy, rx, ry, fill=None, outline=None, width=1):
    draw.ellipse(
        [s(cx - rx), s(cy - ry), s(cx + rx), s(cy + ry)],
        fill=fill,
        outline=outline,
        width=int(s(width)) if width else 1,
    )


def polygon(draw, points, fill=None, outline=None, width=1):
    draw.polygon([(s(x), s(y)) for x, y in points], fill=fill,
                 outline=outline, width=int(s(width)) if width else 1)


def rounded(draw, box, radius, fill=None, outline=None, width=1):
    x0, y0, x1, y1 = box
    draw.rounded_rectangle(
        [s(x0), s(y0), s(x1), s(y1)],
        radius=s(radius),
        fill=fill,
        outline=outline,
        width=int(s(width)) if width else 1,
    )


def main():
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # --- Badge background -------------------------------------------------
    rounded(d, (8, 8, 504, 504), 96, fill=(255, 238, 244, 255))
    rounded(d, (8, 8, 504, 504), 96, outline=(240, 130, 170, 255), width=10)

    # soft blush dots
    for cx, cy, r, a in ((96, 104, 26, 40), (430, 120, 18, 34), (420, 400, 30, 30),
                         (86, 392, 20, 30)):
        ellipse(d, cx, cy, r, r, fill=(255, 150, 190, a))

    # --- Hair back --------------------------------------------------------
    hair_back = (214, 219, 233, 255)
    ellipse(d, 256, 250, 150, 168, fill=hair_back)

    # long side locks
    polygon(d, [(120, 250), (150, 250), (168, 470), (132, 470)], fill=hair_back)
    polygon(d, [(392, 250), (362, 250), (344, 470), (380, 470)], fill=hair_back)

    # --- Face -------------------------------------------------------------
    skin = (255, 232, 222, 255)
    ellipse(d, 256, 268, 116, 128, fill=skin)

    # ears
    ellipse(d, 142, 280, 16, 24, fill=skin)
    ellipse(d, 370, 280, 16, 24, fill=skin)

    # --- Hair front / bangs ----------------------------------------------
    bangs = (222, 227, 239, 255)
    polygon(d, [
        (140, 250), (148, 196), (176, 158), (216, 140), (256, 134),
        (296, 140), (336, 158), (364, 196), (372, 250),
        (352, 214), (330, 236), (306, 206), (282, 240), (256, 204),
        (230, 240), (206, 206), (182, 236), (160, 214),
    ], fill=bangs)

    # a highlight sweep
    polygon(d, [(196, 168), (250, 152), (300, 168), (250, 176)], fill=(248, 250, 255, 220))

    # --- Eyes -------------------------------------------------------------
    for ex in (206, 306):
        ellipse(d, ex, 296, 30, 36, fill=(255, 255, 255, 255))
        ellipse(d, ex, 298, 24, 30, fill=(88, 176, 226, 255))
        ellipse(d, ex, 302, 15, 19, fill=(46, 92, 158, 255))
        ellipse(d, ex, 300, 8, 10, fill=(24, 40, 74, 255))
        # catchlights
        ellipse(d, ex - 9, 286, 8, 9, fill=(255, 255, 255, 245))
        ellipse(d, ex + 10, 308, 5, 5, fill=(255, 255, 255, 190))
        # upper lash
        d.arc([s(ex - 32), s(256), s(ex + 32), s(316)], 200, 340,
              fill=(120, 126, 148, 255), width=int(s(5)))

    # brows
    d.arc([s(180), s(238), s(232), s(272)], 205, 330,
          fill=(196, 200, 214, 255), width=int(s(5)))
    d.arc([s(280), s(238), s(332), s(272)], 210, 335,
          fill=(196, 200, 214, 255), width=int(s(5)))

    # --- Blush + mouth ----------------------------------------------------
    ellipse(d, 186, 336, 22, 13, fill=(255, 168, 186, 150))
    ellipse(d, 326, 336, 22, 13, fill=(255, 168, 186, 150))
    d.arc([s(238), s(330), s(274), s(356)], 20, 160,
          fill=(214, 108, 128, 255), width=int(s(4)))

    # --- Kimono -----------------------------------------------------------
    kimono = (247, 152, 182, 255)
    polygon(d, [(256, 380), (150, 424), (120, 512), (392, 512), (362, 424)],
            fill=kimono)
    # collar
    polygon(d, [(228, 382), (256, 408), (284, 382), (300, 396), (256, 436),
                (212, 396)], fill=(255, 246, 249, 255))
    # obi
    rounded(d, (176, 452, 336, 490), 8, fill=(226, 96, 138, 255))

    # --- Hair ornament (flower) ------------------------------------------
    flower_cx, flower_cy = 336, 176
    petal = (255, 170, 196, 255)
    for dx, dy in ((0, -20), (19, -6), (12, 17), (-12, 17), (-19, -6)):
        ellipse(d, flower_cx + dx, flower_cy + dy, 13, 13, fill=petal)
    ellipse(d, flower_cx, flower_cy, 9, 9, fill=(255, 226, 140, 255))

    # small side ornament
    ellipse(d, 176, 186, 10, 10, fill=(255, 190, 210, 255))

    img = img.resize((SIZE, SIZE), Image.LANCZOS)
    icon_path = os.path.join(PLUGIN_DIR, 'icon.png')
    img.save(icon_path)

    # The market wants a raster tile; keep a 180px copy for the catalog entry.
    tile = img.resize((180, 180), Image.LANCZOS)
    tile_path = os.path.join(OUT_DIR, 'icon-180.png')
    tile.save(tile_path)

    print('wrote', icon_path, os.path.getsize(icon_path))
    print('wrote', tile_path, os.path.getsize(tile_path))


if __name__ == '__main__':
    main()
