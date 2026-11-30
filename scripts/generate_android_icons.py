"""Gera os ícones do Android (legado + adaptativo) e assets da Play Store.

Desenha o logotipo do HiAnoter (três barras + ponto teal) com Pillow — sem
depender de rasterizadores de SVG. Rode com:  py scripts/generate_android_icons.py
"""

from __future__ import annotations

import sys
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("Pillow não instalado. Rode: py -m pip install pillow")

ROOT = Path(__file__).resolve().parent.parent
RES = ROOT / "frontend" / "android" / "app" / "src" / "main" / "res"
PLAY = ROOT / "frontend" / "android" / "play-assets"

NIGHT = (30, 27, 21, 255)      # #1E1B15
CREAM = (236, 231, 218, 255)   # #ECE7DA
ACCENT = (13, 114, 102, 255)   # #0D7266
PAPER = (245, 242, 237, 255)   # #F5F2ED

DENSITIES = {
    "mdpi": 1.0,
    "hdpi": 1.5,
    "xhdpi": 2.0,
    "xxhdpi": 3.0,
    "xxxhdpi": 4.0,
}


def blend(color: tuple, opacity: float, base: tuple) -> tuple:
    return tuple(int(c * opacity + b * (1 - opacity)) for c, b in zip(color, base)) + (255,)


def draw_mark_v2(draw: ImageDraw.ImageDraw, scale: float, ox: float, oy: float, base: tuple) -> None:
    unit = scale / 32.0

    def bar(x_units: float, h_units: float, opacity: float) -> None:
        w = 2.4 * unit
        h = h_units * unit
        x = ox + x_units * unit
        y = oy + (16 - h_units / 2) * unit
        draw.rounded_rectangle([x - w / 2, y, x + w / 2, y + h], radius=w / 2, fill=blend(CREAM, opacity, base))

    for x_units, h_units, opacity in ((10, 8, 0.55), (16, 10, 0.9), (22, 6, 0.7)):
        bar(x_units, h_units, opacity)

    r = 3 * unit
    cx = ox + 25 * unit
    cy = oy + 7 * unit
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=ACCENT)


def legacy_icon(size: int, rounded: bool) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    margin = 0
    radius = int(size * 0.22)
    if rounded:
        draw.ellipse([margin, margin, size - 1 - margin, size - 1 - margin], fill=NIGHT)
    else:
        draw.rounded_rectangle([margin, margin, size - 1 - margin, size - 1 - margin], radius=radius, fill=NIGHT)

    scale = size * 0.62
    ox = (size - scale) / 2
    oy = (size - scale) / 2
    draw_mark_v2(draw, scale, ox, oy, NIGHT[:3])
    return img


def adaptive_foreground(size: int) -> Image.Image:
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    # Zona segura do ícone adaptativo: 66/108 do canvas.
    scale = size * (66.0 / 108.0)
    ox = (size - scale) / 2
    oy = (size - scale) / 2
    draw_mark_v2(draw, scale, ox, oy, NIGHT[:3])
    return img


def feature_graphic(width: int = 1024, height: int = 500) -> Image.Image:
    img = Image.new("RGBA", (width, height), NIGHT)
    draw = ImageDraw.Draw(img)
    scale = 220
    draw_mark_v2(draw, scale, 120, (height - scale) / 2, NIGHT[:3])

    font_big = None
    font_small = None
    for name in ("seguisb.ttf", "segoeuib.ttf", "arialbd.ttf", "georgiab.ttf"):
        try:
            font_big = ImageFont.truetype(name, 96)
            font_small = ImageFont.truetype(name, 34)
            break
        except OSError:
            continue
    if font_big is None:
        font_big = ImageFont.load_default()
        font_small = ImageFont.load_default()

    draw.text((430, 175), "HiAnoter", font=font_big, fill=CREAM)
    draw.text((434, 290), "Aulas e reuniões em conhecimento", font=font_small, fill=(168, 161, 146, 255))
    return img


def main() -> None:
    RES.mkdir(parents=True, exist_ok=True)
    PLAY.mkdir(parents=True, exist_ok=True)

    for density, factor in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)

        legacy = int(48 * factor)
        legacy_icon(legacy, rounded=False).save(folder / "ic_launcher.png", "PNG")
        legacy_icon(legacy, rounded=True).save(folder / "ic_launcher_round.png", "PNG")

        fg = int(108 * factor)
        adaptive_foreground(fg).save(folder / "ic_launcher_foreground.png", "PNG")

        print(f"mipmap-{density}: ic_launcher {legacy}px, foreground {fg}px")

    legacy_icon(512, rounded=False).save(PLAY / "icon-512.png", "PNG")
    feature_graphic().save(PLAY / "feature-graphic-1024x500.png", "PNG")
    print(f"Play Store: {PLAY}")
    print("OK")


if __name__ == "__main__":
    main()
