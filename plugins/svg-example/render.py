"""An independent CLI plugin: JSON input, SVG output."""

import html
import json
import re
import sys
from pathlib import Path

source, target = map(Path, sys.argv[1:3])
data = json.loads(source.read_text(encoding="utf-8"))


def color(key, default):
    value = data.get(key, default)
    if not isinstance(value, str) or not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError(f"{key} must be a six-digit hex color")
    return value


title = html.escape(str(data.get("title", "Hello"))[:100])
target.write_text(
    f'''<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><rect width="960" height="540" fill="{color("background", "#080808")}"/><circle cx="480" cy="225" r="105" fill="none" stroke="{color("accent", "#ffffff")}" stroke-width="3"/><circle cx="480" cy="225" r="68" fill="{color("accent", "#ffffff")}" opacity="0.15"/><text x="480" y="410" fill="#ffffff" text-anchor="middle" font-family="sans-serif" font-size="36">{title}</text></svg>''',
    encoding="utf-8",
)
print("SVG created:", target.name)
