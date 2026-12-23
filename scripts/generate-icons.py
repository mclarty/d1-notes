#!/usr/bin/env python3
"""Generate simple PNG icons for the D1 Notes PWA."""
from pathlib import Path

try:
    from PIL import Image, ImageDraw
except ImportError:
    raise SystemExit("Pillow is required to generate icons")

ROOT = Path(__file__).resolve().parents[1] / "public" / "icons"
ROOT.mkdir(parents=True, exist_ok=True)


def draw(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (22, 52, 58, 255))
    d = ImageDraw.Draw(img)
    m = size / 128
    d.rounded_rectangle((30 * m, 24 * m, 98 * m, 104 * m), radius=8 * m, fill=(244, 239, 230, 255))
    d.rounded_rectangle((42 * m, 40 * m, 86 * m, 46 * m), radius=3 * m, fill=(31, 111, 120, 255))
    d.rounded_rectangle((42 * m, 56 * m, 78 * m, 62 * m), radius=3 * m, fill=(138, 160, 164, 255))
    d.rounded_rectangle((42 * m, 72 * m, 82 * m, 78 * m), radius=3 * m, fill=(138, 160, 164, 255))
    d.ellipse((74 * m, 74 * m, 110 * m, 110 * m), fill=(217, 119, 58, 255))
    return img


for size, name in [(192, "icon-192.png"), (512, "icon-512.png"), (180, "apple-touch-icon.png")]:
    draw(size).save(ROOT / name)
print("wrote icons")
