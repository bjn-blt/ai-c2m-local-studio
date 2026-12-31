"""Headless Blender adapter. Blender is separately installed and never bundled."""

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

DRIVER = Path(__file__).with_name("driver.py")
RENDER_OPTIONS = (
    {**PROCESS_OPTIONS, "stdout": sys.stdout, "stderr": sys.stderr} if PROCESS_OPTIONS else {}
)
FORMATS = {".png", ".mp4", ".glb", ".blend"}


def find_blender() -> str | None:
    configured = os.environ.get("STUDIO_BLENDER_BIN")
    if configured:
        binary = shutil.which(configured)
        if not binary and Path(configured).is_file():
            binary = str(Path(configured).resolve())
        return binary
    binary = shutil.which("blender")
    if binary:
        return binary
    # Conventional vendor locations only. Do not scan drives or user projects.
    candidates = []
    if os.name == "nt":
        vendor = Path(os.environ.get("ProgramFiles", "C:/Program Files")) / "Blender Foundation"
        if vendor.is_dir():
            candidates = list(vendor.glob("Blender */blender.exe"))
    elif sys.platform == "darwin":
        candidates = [Path("/Applications/Blender.app/Contents/MacOS/Blender")]
    else:
        candidates = [Path("/snap/bin/blender"), Path("/opt/blender/blender")]
    for candidate in sorted(
        candidates, key=lambda p: tuple(int(n) for n in re.findall(r"\d+", str(p))), reverse=True
    ):
        if candidate.is_file():
            return str(candidate)
    return None


def health_check() -> dict:
    binary = find_blender()
    if not binary:
        return {
            "available": False,
            "version": None,
            "detail": "Blender is not installed. Install Blender separately; add it to PATH or configure STUDIO_BLENDER_BIN. See docs/engines/BLENDER.md.",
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
        match = re.search(r"Blender ([0-9]+(?:\.[0-9]+){1,2})", text)
        okay = result.returncode == 0 and match is not None
        return {
            "available": okay,
            "version": match.group(1) if match else None,
            "detail": text.splitlines()[0] if text else "Blender did not report a version.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def make_command(binary: str, source: Path, output: Path) -> list[str]:
    if output.suffix.lower() not in FORMATS:
        raise ValueError("Blender output must be .png, .mp4, .glb, or .blend.")
    if not source.is_file():
        raise ValueError("Blender source file does not exist.")
    # Argument order matters in Blender. Configure error handling before the
    # driver executes; all paths after -- belong to the driver, not the CLI.
    return [
        binary,
        "--background",
        "--factory-startup",
        "--disable-autoexec",
        "--python-exit-code",
        "1",
        "--python",
        str(DRIVER),
        "--",
        str(source.resolve()),
        str(output.resolve()),
    ]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    if len(args) != 2:
        print(
            "Usage: render.py <scene.py> <output.png|output.mp4|output.glb|output.blend>",
            file=sys.stderr,
        )
        return 2
    binary = find_blender()
    if not binary:
        print(health_check()["detail"], file=sys.stderr)
        return 2
    try:
        source, output = (Path(arg).resolve() for arg in args)
        command = make_command(binary, source, output)
        output.parent.mkdir(parents=True, exist_ok=True)
        print("Blender: headless " + output.suffix[1:].upper() + " export", flush=True)
        result = subprocess.run(command, cwd=source.parent, check=False, **RENDER_OPTIONS)
        if result.returncode:
            return result.returncode
        if not output.is_file() or output.stat().st_size == 0:
            raise ValueError("Blender finished without producing the expected artifact.")
        print("Blender artifact ready: " + output.name, flush=True)
        return 0
    except (OSError, ValueError) as exc:
        print(f"Blender adapter: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
