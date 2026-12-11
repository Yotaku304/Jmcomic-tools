"""Generate the plugin icon: an orange "JM" wordmark.

A solid rounded tile in the JMComic orange, with the letters in white so the
mark stays legible at the 180px tile size the plugin market renders.
"""

import os
from PIL import Image, ImageDraw, ImageFont

SIZE = 512
SS = 4  # supersampling for smooth edges
W = SIZE * SS

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN_DIR = os.path.dirname(HERE)

# JMComic orange, plus a slightly deeper shade for the rim.
ORANGE = (255, 140, 40, 255)
ORANGE_DEEP = (226, 106, 18, 255)

FONT_CANDIDATES = [
    r'C:\Windows\Fonts\ariblk.ttf',
    r'C:\Windows\Fonts\arialbd.ttf',
    r'C:\Windows\Fonts\segoeuib.ttf',
]


def load_font(px):
    for path in FONT_CANDIDATES:
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, px)
            except OSError:
                continue
    return ImageFont.load_default()


def main():
    img = Image.new('RGBA', (W, W), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)

    # Rounded tile
    d.rounded_rectangle(
        [4 * SS, 4 * SS, (SIZE - 4) * SS, (SIZE - 4) * SS],
        radius=104 * SS,
        fill=ORANGE,
        outline=ORANGE_DEEP,
        width=6 * SS,
    )

    # Letters sized to fill most of the tile, then centered on their own bbox so
    # the optical weight looks even rather than the metrics deciding.
    text = 'JM'
    font = load_font(260 * SS)
    left, top, right, bottom = d.textbbox((0, 0), text, font=font)
    x = (W - (right - left)) / 2 - left
    y = (W - (bottom - top)) / 2 - top

    # Subtle drop shadow for depth at small sizes
    d.text((x + 4 * SS, y + 6 * SS), text, font=font, fill=(150, 60, 0, 90))
    d.text((x, y), text, font=font, fill=(255, 255, 255, 255))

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
