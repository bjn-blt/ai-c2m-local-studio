"""Compile ordinary Typst source with a separate CLI or Python binding."""

from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

PROCESS_OPTIONS = (
    {"creationflags": subprocess.CREATE_NO_WINDOW}
    if os.name == "nt" and os.environ.get("STUDIO_DESKTOP") == "1"
    else {}
)

ROOT = Path(__file__).resolve().parents[2]
RENDER_OPTIONS = (
    {**PROCESS_OPTIONS, "stdout": sys.stdout, "stderr": sys.stderr} if PROCESS_OPTIONS else {}
)
FORMATS = {".pdf", ".svg", ".png"}


def runtime() -> tuple[str, str] | None:
    configured = os.environ.get("STUDIO_TYPST_BIN")
    if configured:
        binary = shutil.which(configured) or (
            str(Path(configured).resolve()) if Path(configured).is_file() else None
        )
        return ("cli", binary) if binary else None
    configured_python = os.environ.get("STUDIO_TYPST_PYTHON")
    if configured_python:
        binary = shutil.which(configured_python) or (
            str(Path(configured_python).resolve()) if Path(configured_python).is_file() else None
        )
        return ("python", binary) if binary else None
    binary = shutil.which("typst")
    if binary:
        return ("cli", binary)
    optional = (
        ROOT / ".venv" / "media" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    if optional.is_file():
        return ("python", str(optional))
    if importlib.util.find_spec("typst") is not None:
        return ("python", sys.executable)
    return None


def health_check() -> dict:
    selected = runtime()
    if not selected:
        return {
            "available": False,
            "version": None,
            "detail": "Typst is unavailable. Install Typst or configure STUDIO_TYPST_BIN/STUDIO_TYPST_PYTHON. See docs/engines/TYPST.md.",
        }
    kind, binary = selected
    command = (
        [binary, "--version"]
        if kind == "cli"
        else [
            binary,
            "-c",
            "from importlib.metadata import version; print('typst ' + version('typst'))",
        ]
    )
    try:
        result = subprocess.run(
            command,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=6,
            **PROCESS_OPTIONS,
        )
        text = (result.stdout + result.stderr).strip()
        match = re.search(r"typst ([0-9][\w.+-]*)", text, re.I)
        return {
            "available": result.returncode == 0 and match is not None,
            "version": match.group(1) if match else None,
            "detail": text[-1200:] or "Typst did not report a version.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def source_root(source: Path) -> Path:
    root = Path(os.environ.get("STUDIO_PROJECT_ROOT", source.parent)).resolve()
    if not source.resolve().is_relative_to(root):
        raise ValueError("Typst entrypoint must be inside the project root.")
    return root


def make_command(selected: tuple[str, str], source: Path, output: Path) -> list[str]:
    if output.suffix.lower() not in FORMATS:
        raise ValueError("Typst output must be .pdf, .svg, or .png.")
    kind, binary = selected
    if kind == "cli":
        command = [
            binary,
            "compile",
            "--root",
            str(source_root(source)),
            "--format",
            output.suffix[1:],
        ]
        if output.suffix.lower() != ".pdf":
            # The universal image viewer is a single image. PDF preserves all
            # pages; image exports intentionally use the first page.
            command += ["--pages", "1"]
        return [*command, str(source), str(output)]
    return [binary, str(Path(__file__).resolve()), "--compile", str(source), str(output)]


def compile_binding(source: Path, output: Path) -> None:
    import typst

    kwargs = {"root": str(source_root(source)), "format": output.suffix[1:]}
    # typst-py's single-image return value handles a one-page document. For
    # multi-page documents it returns a list, from which we select page one.
    data = typst.compile(str(source), **kwargs)
    if isinstance(data, list):
        if not data:
            raise ValueError("Typst produced no pages.")
        data = data[0]
    output.write_bytes(data)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    binding = bool(args and args[0] == "--compile")
    if binding:
        args = args[1:]
    if len(args) != 2:
        print("Usage: render.py <document.typ> <output.pdf|output.svg|output.png>", file=sys.stderr)
        return 2
    source, output = (Path(arg).resolve() for arg in args)
    try:
        if output.suffix.lower() not in FORMATS:
            raise ValueError("Typst output must be .pdf, .svg, or .png.")
        output.parent.mkdir(parents=True, exist_ok=True)
        if binding:
            compile_binding(source, output)
            return 0
        selected = runtime()
        if not selected:
            raise ValueError(health_check()["detail"])
        result = subprocess.run(
            make_command(selected, source, output),
            cwd=source.parent,
            check=False,
            **RENDER_OPTIONS,
        )
        if result.returncode:
            return result.returncode
        if not output.is_file() or not output.stat().st_size:
            raise ValueError("Typst finished without producing a nonempty artifact.")
        print("Typst artifact ready: " + output.name, flush=True)
        return 0
    except Exception as exc:
        # The Rust binding exposes TypstError, not necessarily ValueError.
        print(f"Typst compile error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
