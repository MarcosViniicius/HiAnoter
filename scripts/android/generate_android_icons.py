"""Generate HiAnoter's Android icons, splash, favicon, and store graphics."""

from __future__ import annotations

import sys
from math import exp
from pathlib import Path

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit("Pillow is required: python -m pip install pillow")

ROOT = Path(__file__).resolve().parents[2]
FRONTEND = ROOT / "frontend"
RES = FRONTEND / "android" / "app" / "src" / "main" / "res"
PLAY = FRONTEND / "android" / "play-assets"
MARK = FRONTEND / "src" / "assets" / "hianoter-mark.png"
NIGHT = (30, 27, 21)
CREAM = (245, 242, 237)
MINT = (150, 222, 192)

DENSITIES = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def center_mark(canvas: Image.Image, mark: Image.Image, fraction: float) -> None:
    size = round(canvas.width * fraction)
    image = mark.resize((size, size), Image.Resampling.LANCZOS)
    canvas.alpha_composite(image, ((canvas.width - size) // 2, (canvas.height - size) // 2))


def launcher_icon(size: int, mark: Image.Image, rounded: bool) -> Image.Image:
    # Oversample the Android masks so the small legacy icons retain clean edges.
    side = size * 3
    canvas = Image.new("RGBA", (side, side))
    draw = ImageDraw.Draw(canvas)
    box = (0, 0, side - 1, side - 1)
    if rounded:
        draw.ellipse(box, fill=NIGHT + (255,))
    else:
        draw.rounded_rectangle(box, radius=round(side * 0.22), fill=NIGHT + (255,))
    center_mark(canvas, mark, 0.78)
    return canvas.resize((size, size), Image.Resampling.LANCZOS)


def adaptive_foreground(size: int, mark: Image.Image) -> Image.Image:
    canvas = Image.new("RGBA", (size, size))
    # Keep the rotated tile within Android's circular 66dp safe area.
    center_mark(canvas, mark, 0.58)
    return canvas


def feature_font(size: int, *names: str) -> ImageFont.FreeTypeFont:
    for name in names:
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def feature_graphic() -> Image.Image:
    width, height = 1024, 500
    canvas = Image.new("RGB", (width, height))
    pixels = canvas.load()
    for y in range(height):
        for x in range(width):
            glow = exp(-((x - 825) / 325) ** 2 - ((y - 220) / 300) ** 2)
            pixels[x, y] = (round(23 + 3 * glow), round(25 + 70 * glow), round(20 + 53 * glow))

    draw = ImageDraw.Draw(canvas)
    # A wider waveform extends the icon's visual language across the banner.
    for index, bar_height in enumerate((60, 115, 182, 258, 195, 124, 65)):
        left = 629 + index * 42
        top = (height - bar_height) // 2
        box = (left, top, left + 23, top + bar_height)
        draw.rounded_rectangle(box, radius=12, fill=(43, 125, 104), outline=(91, 176, 147), width=1)
        draw.rounded_rectangle((left + 2, top + 2, left + 12, top + bar_height - 3), radius=5, fill=(73, 156, 131))
    draw.ellipse((881, 105, 906, 130), fill=(139, 225, 190))

    draw.text((83, 102), "HiAnoter", font=feature_font(29, "seguisb.ttf", "DejaVuSans.ttf"), fill=MINT)
    draw.multiline_text(
        (80, 164), "Da gravação\nàs suas notas",
        font=feature_font(67, "georgiab.ttf", "DejaVuSerif-Bold.ttf"),
        fill=CREAM,
        spacing=5,
    )
    draw.text(
        (84, 365), "Áudio, transcrição e resumos",
        font=feature_font(23, "segoeui.ttf", "DejaVuSans.ttf"),
        fill=(199, 219, 207),
    )
    return canvas


def main() -> None:
    with Image.open(MARK) as source:
        mark = source.convert("RGBA")
    PLAY.mkdir(parents=True, exist_ok=True)

    for density, factor in DENSITIES.items():
        folder = RES / f"mipmap-{density}"
        folder.mkdir(parents=True, exist_ok=True)
        size = int(48 * factor)
        launcher_icon(size, mark, rounded=False).save(folder / "ic_launcher.png")
        launcher_icon(size, mark, rounded=True).save(folder / "ic_launcher_round.png")
        adaptive_foreground(int(108 * factor), mark).save(folder / "ic_launcher_foreground.png")

    splash = RES / "drawable-xxxhdpi"
    splash.mkdir(parents=True, exist_ok=True)
    adaptive_foreground(384, mark).save(splash / "splash_mark.png", optimize=True)

    store_icon = Image.new("RGBA", (512, 512), NIGHT + (255,))
    center_mark(store_icon, mark, 0.85)
    store_icon.save(PLAY / "icon-512.png", optimize=True)
    feature_graphic().save(PLAY / "feature-graphic-1024x500.png", optimize=True)
    mark.resize((64, 64), Image.Resampling.LANCZOS).save(FRONTEND / "public" / "favicon.png", optimize=True)
    print(f"Android, favicon and Play Store assets saved from {MARK.name}.")


if __name__ == "__main__":
    main()
