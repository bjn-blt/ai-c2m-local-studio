"""Manim Community adapter. Runs trusted Python through Manim's public CLI."""

from __future__ import annotations

import ast
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

PROCESS_OPTIONS = (
    {"creationflags": subprocess.CREATE_NO_WINDOW}
    if os.name == "nt" and os.environ.get("STUDIO_DESKTOP") == "1"
    else {}
)

ROOT = Path(__file__).resolve().parents[2]
RENDER_OPTIONS = (
    {**PROCESS_OPTIONS, "stdout": sys.stdout, "stderr": sys.stderr} if PROCESS_OPTIONS else {}
)
FORMATS = {".mp4": "mp4", ".png": "png", ".gif": "gif"}


def command_prefix() -> list[str] | None:
    """Locate a separately configured install without importing Manim into the API."""
    configured = os.environ.get("STUDIO_MANIM_PYTHON")
    if configured:
        interpreter = shutil.which(configured)
        if not interpreter and Path(configured).is_file():
            interpreter = str(Path(configured).resolve())
        return [interpreter, "-m", "manim"] if interpreter else None
    configured_cli = os.environ.get("STUDIO_MANIM_BIN")
    if configured_cli:
        binary = shutil.which(configured_cli)
        if not binary and Path(configured_cli).is_file():
            binary = str(Path(configured_cli).resolve())
        return [binary] if binary else None
    optional = (
        ROOT / ".venv" / "manim" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    if optional.is_file():
        return [str(optional), "-m", "manim"]
    if importlib.util.find_spec("manim") is not None:
        return [sys.executable, "-m", "manim"]
    binary = shutil.which("manim")
    return [binary] if binary else None


def health_check() -> dict:
    prefix = command_prefix()
    if not prefix:
        return {
            "available": False,
            "version": None,
            "detail": "Manim Community is not installed. See docs/engines/MANIM.md; configure STUDIO_MANIM_PYTHON for a separate environment.",
        }
    try:
        # Importing Manim also imports SciPy and graphics libraries. Query wheel
        # metadata in the selected interpreter to keep startup checks cheap.
        if prefix[-2:] == ["-m", "manim"]:
            probe = [
                prefix[0],
                "-c",
                "from importlib.metadata import version; print('Manim Community v' + version('manim'))",
            ]
        else:
            probe = [*prefix, "--version"]
        result = subprocess.run(
            probe,
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=6,
            **PROCESS_OPTIONS,
        )
        text = (result.stdout + result.stderr).strip()
        match = re.search(r"Manim Community v?([0-9][\w.+-]*)", text, re.I)
        okay = result.returncode == 0 and match is not None
        return {
            "available": okay,
            "version": match.group(1) if match else None,
            "detail": text[-1500:] or "Manim did not report a version.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def load_settings(project: Path) -> dict:
    path = project / "manim.settings.json"
    if not path.exists():
        return {"quality": "l"}
    if path.stat().st_size > 65536:
        raise ValueError("manim.settings.json is too large.")
    settings = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(settings, dict):
        raise ValueError("manim.settings.json must contain an object.")
    unknown = set(settings) - {"scene", "quality", "fps", "width", "height"}
    if unknown:
        raise ValueError("Unknown Manim settings: " + ", ".join(sorted(unknown)))
    if settings.get("quality", "l") not in ("l", "m", "h", "p", "k"):
        raise ValueError("quality must be l, m, h, p, or k.")
    if "scene" in settings and (
        not isinstance(settings["scene"], str) or not settings["scene"].isidentifier()
    ):
        raise ValueError("scene must be a Python class name.")
    for name, maximum in (("fps", 120), ("width", 7680), ("height", 4320)):
        if name in settings and (
            type(settings[name]) is not int or not 1 <= settings[name] <= maximum
        ):
            raise ValueError(f"{name} must be an integer between 1 and {maximum}.")
    if ("width" in settings) != ("height" in settings):
        raise ValueError("Specify both width and height.")
    if any(settings.get(name, 2) % 2 for name in ("width", "height")):
        raise ValueError("width and height must be even for video export.")
    return settings


def select_scene(source: Path, settings: dict) -> str:
    """Inspect class declarations only; never execute project code during discovery."""
    tree = ast.parse(source.read_text(encoding="utf-8-sig"), filename=str(source))
    classes = [node for node in tree.body if isinstance(node, ast.ClassDef)]
    if settings.get("scene"):
        # Explicit selection also allows a Scene imported from a project module.
        return settings["scene"]
    candidates: set[str] = set()
    for node in classes:
        bases = [
            base.id
            if isinstance(base, ast.Name)
            else base.attr
            if isinstance(base, ast.Attribute)
            else ""
            for base in node.bases
        ]
        if any(base.endswith("Scene") or base in candidates for base in bases):
            candidates.add(node.name)
    if "StudioScene" in candidates:
        return "StudioScene"
    if len(candidates) == 1:
        return next(iter(candidates))
    if not candidates:
        raise ValueError(
            "No Scene subclass found. Define a Manim Scene, or set scene in manim.settings.json for an imported scene."
        )
    raise ValueError(
        "Multiple scenes found: "
        + ", ".join(sorted(candidates))
        + ". Select one with scene in manim.settings.json."
    )


def make_command(
    prefix: list[str], source: Path, output: Path, media_dir: Path, settings: dict
) -> list[str]:
    extension = output.suffix.lower()
    if extension not in FORMATS:
        raise ValueError("Manim output must be .mp4, .png, or .gif.")
    scene = select_scene(source, settings)
    command = [
        *prefix,
        "render",
        "--renderer",
        "cairo",
        "--disable_caching",
        "--media_dir",
        str(media_dir),
        "--output_file",
        "studio-output",
        "--quality",
        settings.get("quality", "l"),
        "--verbosity",
        "INFO",
    ]
    # -s works across supported 0.19+ releases, including the new output model.
    command += ["--save_last_frame"] if extension == ".png" else ["--format", FORMATS[extension]]
    if "fps" in settings:
        command += ["--fps", str(settings["fps"])]
    if "width" in settings:
        command += ["--resolution", f"{settings['width']},{settings['height']}"]
    return [*command, str(source.resolve()), scene]


def collect_artifact(media_dir: Path, output: Path) -> None:
    matches = [
        path
        for path in media_dir.rglob("studio-output*" + output.suffix.lower())
        if path.is_file() and "partial_movie_files" not in path.parts
    ]
    if len(matches) != 1:
        raise ValueError(
            f"Manim did not produce one {output.suffix} artifact (found {len(matches)}). A video Scene needs play() or wait()."
        )
    if matches[0].stat().st_size == 0:
        raise ValueError("Manim produced an empty artifact.")
    shutil.copyfile(matches[0], output)


def cleanup_temporary(output: Path) -> None:
    """Recover temp media after the backend force-stops the process tree."""
    record = output.parent / ".manim-temp.json"
    if not record.exists():
        return
    if record.is_symlink():
        raise ValueError("Refusing a symbolic-link Manim cleanup record.")
    info = json.loads(record.read_text(encoding="utf-8"))
    if (
        not isinstance(info, dict)
        or info.get("output") != str(output.resolve())
        or not isinstance(info.get("temporary_directory"), str)
    ):
        raise ValueError("Invalid Manim temporary-directory ownership record.")
    directory = Path(info["temporary_directory"])
    if (
        directory.is_symlink()
        or directory.resolve().parent != Path(tempfile.gettempdir()).resolve()
        or not directory.name.startswith("c2m-manim-")
    ):
        raise ValueError("Refusing cleanup outside an owned Manim system-temp directory.")
    if directory.exists():
        marker = directory / ".studio-owner.json"
        if (
            marker.is_symlink()
            or not marker.is_file()
            or json.loads(marker.read_text(encoding="utf-8")) != info
        ):
            raise ValueError("Manim temporary-directory ownership marker does not match.")
        shutil.rmtree(directory)
    record.unlink(missing_ok=True)


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    if len(args) == 2 and args[0] == "--cleanup":
        try:
            cleanup_temporary(Path(args[1]).resolve())
            return 0
        except (OSError, ValueError) as exc:
            print(f"Manim cleanup: {exc}", file=sys.stderr)
            return 2
    if len(args) != 2:
        print("Usage: render.py <scene.py> <output.mp4|output.png|output.gif>", file=sys.stderr)
        return 2
    source, output = (Path(arg).resolve() for arg in args)
    prefix = command_prefix()
    if not prefix:
        print(health_check()["detail"], file=sys.stderr)
        return 2
    try:
        project_root = Path(os.environ.get("STUDIO_PROJECT_ROOT", source.parent)).resolve()
        settings_dir = (
            source.parent if (source.parent / "manim.settings.json").is_file() else project_root
        )
        settings = load_settings(settings_dir)
        output.parent.mkdir(parents=True, exist_ok=True)
        # Manim adds several nested directories and long temporary filenames.
        # A short system-temp root avoids Windows MAX_PATH failures in native
        # media libraries when a project already lives under a deep directory.
        with tempfile.TemporaryDirectory(prefix="c2m-manim-") as directory:
            media_dir = Path(directory)
            ownership = {"output": str(output), "temporary_directory": str(media_dir)}
            (media_dir / ".studio-owner.json").write_text(json.dumps(ownership), encoding="utf-8")
            record = output.parent / ".manim-temp.json"
            temporary_record = record.with_suffix(".json.tmp")
            temporary_record.write_text(json.dumps(ownership), encoding="utf-8")
            temporary_record.replace(record)
            command = make_command(prefix, source, output, media_dir, settings)
            print("Manim: rendering scene " + command[-1] + " to " + output.name, flush=True)
            environment = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
            result = subprocess.run(
                command, cwd=source.parent, env=environment, check=False, **RENDER_OPTIONS
            )
            if result.returncode:
                return result.returncode
            collect_artifact(media_dir, output)
        print("Manim artifact ready: " + output.name, flush=True)
        return 0
    except (OSError, ValueError, SyntaxError) as exc:
        print(f"Manim adapter: {exc}", file=sys.stderr)
        return 2
    finally:
        try:
            cleanup_temporary(output)
        except (OSError, ValueError) as exc:
            print(f"Manim temporary cleanup: {exc}", file=sys.stderr)


if __name__ == "__main__":
    raise SystemExit(main())
