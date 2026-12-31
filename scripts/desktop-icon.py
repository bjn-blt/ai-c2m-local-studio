"""Regenerate the Windows icon from the studio's minimal vector mark (Pillow)."""

from pathlib import Path

from PIL import Image, ImageDraw

root = Path(__file__).resolve().parents[1]
scale = 16
icon = Image.new("RGBA", (32 * scale, 32 * scale))
draw = ImageDraw.Draw(icon)
draw.rounded_rectangle((0, 0, 32 * scale - 1, 32 * scale - 1), radius=6 * scale, fill="#0a0a0a")
for points in (((10, 9), (5, 16), (10, 23)), ((22, 9), (27, 16), (22, 23))):
    scaled = [(x * scale, y * scale) for x, y in points]
    draw.line(scaled, fill="white", width=2 * scale, joint="curve")
    for x, y in (scaled[0], scaled[-1]):
        draw.ellipse((x - scale, y - scale, x + scale, y + scale), fill="white")
draw.polygon(
    [(14 * scale, 11 * scale), (21 * scale, 16 * scale), (14 * scale, 21 * scale)], fill="white"
)
icon.resize((256, 256), Image.Resampling.LANCZOS).save(root / "desktop/icon.png")
icon.save(
    root / "desktop/icon.ico",
    sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
)
