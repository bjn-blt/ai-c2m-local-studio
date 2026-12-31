"""Embed project-local p5 assets and explicitly included classic JS helpers."""

import base64
import ast
import json
import mimetypes
import os
from pathlib import Path
import re

ASSETS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".svg",
    ".avif",
    ".bmp",
    ".wav",
    ".mp3",
    ".ogg",
    ".m4a",
    ".mp4",
    ".webm",
    ".ogv",
    ".ttf",
    ".otf",
    ".woff",
    ".woff2",
    ".json",
    ".csv",
    ".txt",
    ".vert",
    ".frag",
    ".glsl",
}


def package_files(source: Path):
    source = source.resolve()
    root = Path(os.environ.get("STUDIO_PROJECT_ROOT", source.parent)).resolve()
    if not source.is_relative_to(root):
        raise ValueError("p5 entrypoint must be inside the project root")

    def references(text):
        # Inspect literal references without rewriting user code. Skip comments;
        # computed paths can be declared explicitly in p5.assets.json.
        tokens = re.finditer(
            r"""//[^\n]*|/\*[\s\S]*?\*/|'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`[^`]*`""", text
        )
        for match in tokens:
            token = match.group()
            if token.startswith(("/", "`")):
                if token.startswith("`") and "${" not in token:
                    yield token[1:-1]
                continue
            try:
                value = ast.literal_eval(token)
                if isinstance(value, str):
                    yield value
            except (ValueError, SyntaxError):
                pass

    def file_literal(value):
        return 0 < len(value) <= 500 and ":" not in value and not any(ord(c) < 32 for c in value)

    pending = {
        (source.parent / value).resolve()
        for value in references(source.read_text("utf-8-sig"))
        if file_literal(value)
    }
    manifest = source.parent / "p5.assets.json"
    if not manifest.exists():
        manifest = root / "p5.assets.json"
    if manifest.exists():
        if manifest.is_symlink() or manifest.stat().st_size > 64000:
            raise ValueError("p5.assets.json must be a small local file")
        value = json.loads(manifest.read_text("utf-8-sig"))
        declared = value.get("files") if isinstance(value, dict) else None
        if (
            not isinstance(declared, list)
            or len(declared) > 256
            or any(not isinstance(name, str) for name in declared)
        ):
            raise ValueError("p5.assets.json needs a files array of project-relative paths")
        for name in declared:
            if Path(name).is_absolute() or "\\" in name or ":" in name:
                raise ValueError("p5 asset declarations must use project-relative paths")
            file = (root / name).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                raise ValueError("A declared p5 asset is missing or outside the project: " + name)
            pending.add(file)
    assets, helpers, total, visited = {}, {}, 0, set()
    while pending:
        file = pending.pop()
        if file in visited:
            continue
        visited.add(file)
        if not file.is_relative_to(root):
            continue
        relative = file.relative_to(root)
        if any(
            part.startswith(".") or part in {"node_modules", "__pycache__"}
            for part in relative.parts
        ):
            continue
        if file.is_symlink() or not file.is_file() or not file.resolve().is_relative_to(root):
            continue
        suffix = file.suffix.lower()
        if file == source or suffix not in ASSETS | {".js"}:
            continue
        size = file.stat().st_size
        total += size
        if size > 20 * 1024 * 1024 or total > 64 * 1024 * 1024 or len(assets) + len(helpers) >= 256:
            raise ValueError("p5 embedded files exceed 20 MiB per file, 64 MiB total or 256 files")
        data = file.read_bytes()
        encoded = base64.b64encode(data).decode("ascii")
        if suffix == ".js":
            data.decode("utf-8-sig")
            helpers[relative.as_posix()] = encoded
            pending.update(
                (source.parent / value).resolve()
                for value in references(data.decode("utf-8-sig"))
                if file_literal(value)
            )
        else:
            mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
            if suffix in {".vert", ".frag", ".glsl"}:
                mime = "text/plain"
            assets[relative.as_posix()] = f"data:{mime};base64,{encoded}"
    return {"assets": assets, "helpers": helpers, "entrypoint": source.relative_to(root).as_posix()}
