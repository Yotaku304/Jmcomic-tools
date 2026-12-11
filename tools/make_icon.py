"""Generate the plugin icon: an orange tile with a geometric "JM" mark.

The letters are drawn from rectangles and triangles rather than rendered from a
font. Windows' Arial is licensed for on-screen and print use, not for extracting
glyphs into distributed artwork, so drawing the strokes keeps the asset
original and free of any font or trademark claim.
"""

import os
from PIL import Image, ImageDraw

SIZE = 512
SS = 4
W = SIZE * SS

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN_DIR = os.path.dirname(HERE)

ORANGE = (255, 140, 40, 255)
ORANGE_DEEP = (226, 106, 18, 255)
WHITE = (255, 255, 255, 255)
SHADOW = (170, 72, 0, 70)

TOP = 156
BOTTOM = 360
H = BOTTOM - TOP          # cap height
STROKE = 48


def s(v):
    return v * SS


def rect(d, x0, y0, x1, y1, fill):
    d.rectangle([s(x0), s(y0), s(x1), s(y1)], fill=fill)


def poly(d, pts, fill):
    d.polygon([(s(x), s(y)) for x, y in pts], fill=fill)


def draw_j(d, x, dy=0, fill=WHITE):
    """J: stem at x..x+STROKE, foot curling left along the baseline.

    The hook is drawn as a flattened bowl rather than a full circle: a circle
    of this stroke width reads as a blob at icon size, while a wide, shallow
    curve keeps the letter legible.
    """
    top = TOP + dy
    bottom = BOTTOM + dy
    right = x + STROKE

    hook_w = STROKE * 2.4              # horizontal reach
    hook_h = STROKE * 1.0              # vertical thickness of the bowl
    foot_top = bottom - hook_h

    # stem down to the baseline
    rect(d, x, top, right, bottom, fill)

    # the bowl: a wide bar with a rounded outer end
    bar_left = x - hook_w + STROKE
    rect(d, bar_left, foot_top, right, bottom, fill)

    # round the outer end with a half-ellipse
    d.pieslice(
        [s(bar_left - hook_h * 0.5), s(foot_top),
         s(bar_left + hook_h * 0.5), s(bottom)],
        start=90, end=270, fill=fill,
    )


def draw_m(d, x, dy=0, fill=WHITE):
    """M: two stems, with a V whose apex sits above the baseline."""
    top = TOP + dy
    bottom = BOTTOM + dy
    width = H * 0.92
    left = x
    right = x + width
    mid = x + width / 2.0
    apex_y = bottom - H * 0.30     # the V stops short of the baseline

    # outer stems
    rect(d, left, top, left + STROKE, bottom, fill)
    rect(d, right - STROKE, top, right, bottom, fill)

    # left arm: from the top of the left stem down to the apex
    poly(d, [
        (left + STROKE * 0.15, top),
        (left + STROKE, top),
        (mid + STROKE * 0.18, apex_y),
        (mid - STROKE * 0.18, apex_y),
    ], fill)

    # right arm: mirrored
    poly(d, [
        (right - STROKE, top),
        (right - STROKE * 0.15, top),
        (mid + STROKE * 0.18, apex_y),
        (mid - STROKE * 0.18, apex_y),
    ], fill)


def main():
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    d.rounded_rectangle(
        [s(4), s(4), s(SIZE - 4), s(SIZE - 4)],
        radius=s(104),
        fill=ORANGE,
        outline=ORANGE_DEEP,
        width=s(6),
    )

    # Lay the pair out as one block, then centre it on the tile.
    j_hook = STROKE * 2.2
    m_width = H * 0.92
    gap = 40
    total_w = j_hook + gap + m_width
    j_x = (SIZE - total_w) / 2.0 + j_hook - STROKE
    m_x = j_x + j_hook + gap

    off = 6
    draw_j(d, j_x, dy=off, fill=SHADOW)
    draw_m(d, m_x, dy=off, fill=SHADOW)
    draw_j(d, j_x)
    draw_m(d, m_x)

    icon = img.resize((SIZE, SIZE), Image.LANCZOS)
    icon_path = os.path.join(PLUGIN_DIR, 'icon.png')
    icon.save(icon_path)

    tile = icon.resize((180, 180), Image.LANCZOS)
    tile_path = os.path.join(PLUGIN_DIR, 'icon-180.png')
    tile.save(tile_path)

    print('icon', icon_path, os.path.getsize(icon_path))
    print('tile', tile_path, os.path.getsize(tile_path))


if __name__ == '__main__':
    main()
