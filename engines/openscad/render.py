"""Headless OpenSCAD CLI adapter; the native CAD tool remains optional."""

from __future__ import annotations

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

FORMATS = {".stl", ".3mf", ".png"}
RENDER_OPTIONS = (
    {**PROCESS_OPTIONS, "stdout": sys.stdout, "stderr": sys.stderr} if PROCESS_OPTIONS else {}
)


def find_openscad() -> str | None:
    configured = os.environ.get("STUDIO_OPENSCAD_BIN")
    if configured:
        return shutil.which(configured) or (
            str(Path(configured).resolve()) if Path(configured).is_file() else None
        )
    binary = shutil.which("openscad")
    if binary:
        return binary
    candidates = [Path("/Applications/OpenSCAD.app/Contents/MacOS/OpenSCAD")]
    if os.name == "nt":
        base = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "OpenSCAD"
        # OpenSCAD's console wrapper preserves stdout/stderr on Windows.
        candidates = [base / "openscad.com", base / "openscad.exe"]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def health_check() -> dict:
    binary = find_openscad()
    if not binary:
        return {
            "available": False,
            "version": None,
            "detail": "OpenSCAD is not installed. Install separately and add it to PATH or configure STUDIO_OPENSCAD_BIN. See docs/engines/OPENSCAD.md.",
        }
    try:
        result = subprocess.run(
            [binary, "--version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=6,
            **PROCESS_OPTIONS,
        )
        text = (result.stdout + result.stderr).strip()
        match = re.search(r"OpenSCAD version (\S+)", text, re.I)
        return {
            "available": result.returncode == 0 and match is not None,
            "version": match.group(1) if match else None,
            "detail": text[-1200:] or "OpenSCAD did not report a version.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def make_command(binary: str, source: Path, output: Path) -> list[str]:
    if output.suffix.lower() not in FORMATS:
        raise ValueError("OpenSCAD output must be .stl, .3mf, or .png.")
    command = [binary, "-o", str(output)]
    if output.suffix.lower() == ".png":
        command += ["--render", "--imgsize=854,480", "--autocenter", "--viewall"]
    return [*command, str(source)]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    if len(args) != 2:
        print("Usage: render.py <model.scad> <output.stl|output.3mf|output.png>", file=sys.stderr)
        return 2
    source, output = (Path(arg).resolve() for arg in args)
    try:
        binary = find_openscad()
        if not binary:
            raise ValueError(health_check()["detail"])
        command = make_command(binary, source, output)
        output.parent.mkdir(parents=True, exist_ok=True)
        environment = dict(os.environ)
        if sys.platform.startswith("linux") and not environment.get("DISPLAY"):
            environment.setdefault("QT_QPA_PLATFORM", "offscreen")
        result = subprocess.run(
            command, cwd=source.parent, env=environment, check=False, **RENDER_OPTIONS
        )
        if result.returncode:
            return result.returncode
        if not output.is_file() or not output.stat().st_size:
            raise ValueError("OpenSCAD finished without producing a nonempty artifact.")
        print("OpenSCAD artifact ready: " + output.name, flush=True)
        return 0
    except (OSError, ValueError) as exc:
        print(f"OpenSCAD adapter: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
