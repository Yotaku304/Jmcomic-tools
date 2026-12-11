"""Crop the plugin icon out of the supplied banner.

The banner's left figure is the icon: it is cropped as-is, not redrawn. The
source sits in the DSH attachment store, addressed by content hash.
"""

import os
from PIL import Image

SRC = (r'C:\Users\Mika\.dsh\attachments\v1\objects\40'
       r'\40b23a8f6753b1c4bd31070f739b81bb35901eb71c0971ca6db6f2b89cde5922')

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN_DIR = os.path.dirname(HERE)

# The card's own bounds inside the banner.
CROP_BOX = (0, 0, 237, 263)


def main():
    im = Image.open(SRC).convert('RGBA')
    card = im.crop(CROP_BOX)

    # Square canvas so the tile is not distorted: pad with transparency rather
    # than stretching, keeping the artwork at its original aspect.
    side = max(card.size)
    square = Image.new('RGBA', (side, side), (0, 0, 0, 0))
    square.paste(card, ((side - card.width) // 2, (side - card.height) // 2))

    icon = square.resize((512, 512), Image.LANCZOS)
    icon_path = os.path.join(PLUGIN_DIR, 'icon.png')
    icon.save(icon_path)

    tile = square.resize((180, 180), Image.LANCZOS)
    tile_path = os.path.join(PLUGIN_DIR, 'icon-180.png')
    tile.save(tile_path)

    print('icon', icon_path, os.path.getsize(icon_path))
    print('tile', tile_path, os.path.getsize(tile_path))


if __name__ == '__main__':
    main()
