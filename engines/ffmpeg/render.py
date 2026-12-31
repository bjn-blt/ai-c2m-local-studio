"""Process actual project assets using structured, validated FFmpeg arguments."""

from __future__ import annotations

import json
import math
import os
from pathlib import Path, PurePosixPath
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
FORMATS = {".mp4", ".webm", ".gif", ".wav"}


def find_ffmpeg() -> str | None:
    configured = os.environ.get("STUDIO_FFMPEG_BIN")
    if configured:
        return shutil.which(configured) or (
            str(Path(configured).resolve()) if Path(configured).is_file() else None
        )
    binary = shutil.which("ffmpeg")
    if binary:
        return binary
    optional = (
        ROOT / ".venv" / "media" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    )
    if optional.is_file():
        try:
            result = subprocess.run(
                [
                    str(optional),
                    "-c",
                    "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())",
                ],
                capture_output=True,
                text=True,
                timeout=4,
                **PROCESS_OPTIONS,
            )
            candidate = result.stdout.strip()
            if result.returncode == 0 and Path(candidate).is_file():
                return candidate
        except (OSError, subprocess.TimeoutExpired):
            pass
    return None


def health_check() -> dict:
    binary = find_ffmpeg()
    if not binary:
        return {
            "available": False,
            "version": None,
            "detail": "FFmpeg is unavailable. Install separately or configure STUDIO_FFMPEG_BIN. See docs/engines/FFMPEG.md.",
        }
    try:
        result = subprocess.run(
            [binary, "-version"],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=3,
            **PROCESS_OPTIONS,
        )
        text = result.stdout + result.stderr
        match = re.search(r"ffmpeg version (\S+)", text)
        return {
            "available": result.returncode == 0 and match is not None,
            "version": match.group(1) if match else None,
            "detail": text.splitlines()[0] if text else "FFmpeg did not report a version.",
        }
    except (OSError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def number(config: dict, name: str, default: float, low: float, high: float, integer: bool = False):
    value = config.get(name, default)
    if type(value) not in (int, float) or not math.isfinite(value) or not low <= value <= high:
        raise ValueError(f"{name} must be between {low} and {high}.")
    if integer and type(value) is not int:
        raise ValueError(f"{name} must be an integer.")
    return value


def asset(project: Path, source: object, field: str = "input") -> Path:
    if not isinstance(source, str) or not source or "\\" in source or ":" in source:
        raise ValueError(field + " must be a project-relative file path using forward slashes.")
    parts = PurePosixPath(source).parts
    if source.startswith("/") or any(part in (".", "..") or part.startswith(".") for part in parts):
        raise ValueError(
            field + " must be a project-relative path without hidden or parent components."
        )
    project = project.resolve()
    path = (project / source).resolve()
    if not path.is_relative_to(project) or not path.is_file():
        raise ValueError(field + " asset does not exist within the project: " + source)
    return path


def filters(items: object, audio: bool = False) -> list[str]:
    if not isinstance(items, list) or len(items) > 30:
        raise ValueError("filters must be an array of at most 30 filter objects.")
    result = []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("name"), str):
            raise ValueError("Each filter needs a name and structured numeric options.")
        name = item["name"]
        accepted = {"name"}
        if not audio and name in {"hflip", "vflip", "negate"}:
            expression = name
        elif not audio and name == "grayscale":
            expression = "hue=s=0"
        elif not audio and name == "crop":
            accepted |= {"width", "height", "x", "y"}
            width = number(item, "width", 640, 2, 7680, True)
            height = number(item, "height", 360, 2, 4320, True)
            if width % 2 or height % 2:
                raise ValueError("Crop width and height must be even.")
            x = number(item, "x", 0, 0, 7680, True)
            y = number(item, "y", 0, 0, 4320, True)
            expression = f"crop={width}:{height}:{x}:{y}"
        elif not audio and name == "transpose":
            accepted.add("direction")
            direction = item.get("direction", "clockwise")
            if direction not in {"clockwise", "counterclockwise"}:
                raise ValueError("transpose direction must be clockwise or counterclockwise.")
            expression = "transpose=" + ("1" if direction == "clockwise" else "2")
        elif audio and name == "volume":
            accepted.add("gain")
            expression = "volume=" + str(number(item, "gain", 1, 0, 4))
        elif audio and name == "tempo":
            accepted.add("factor")
            expression = "atempo=" + str(number(item, "factor", 1, 0.5, 2))
        elif name == "fade":
            accepted |= {"type", "start", "duration"}
            direction = item.get("type", "in")
            if direction not in {"in", "out"}:
                raise ValueError("fade type must be in or out.")
            start = number(item, "start", 0, 0, 3600)
            duration = number(item, "duration", 1, 0.01, 3600)
            expression = ("afade" if audio else "fade") + f"=t={direction}:st={start}:d={duration}"
        else:
            raise ValueError("Unsupported " + ("audio" if audio else "video") + " filter: " + name)
        if set(item) - accepted:
            raise ValueError(
                "Unknown options for filter "
                + name
                + ": "
                + ", ".join(sorted(set(item) - accepted))
            )
        result.append(expression)
    return result


def make_command(config: object, project: Path, output: Path, ffmpeg: str) -> list[str]:
    if not isinstance(config, dict):
        raise ValueError("The workflow must be a JSON object.")
    permitted = {
        "input",
        "input_type",
        "audio_input",
        "duration_seconds",
        "start_seconds",
        "fps",
        "width",
        "height",
        "video_filters",
        "audio_filters",
        "sample_rate",
        "channels",
    }
    if set(config) - permitted:
        raise ValueError("Unknown workflow field(s): " + ", ".join(sorted(set(config) - permitted)))
    input_path = asset(project, config.get("input"))
    input_type = config.get("input_type", "video")
    if input_type not in ("image", "video", "audio"):
        raise ValueError("input_type must be image, video, or audio.")
    extension = output.suffix.lower()
    if extension not in FORMATS:
        raise ValueError("Output must be .mp4, .webm, .wav, or .gif.")
    if extension != ".wav" and input_type == "audio":
        raise ValueError("Video and GIF export need an image or video input.")
    audio_path = (
        asset(project, config["audio_input"], "audio_input") if "audio_input" in config else None
    )
    if extension == ".wav" and input_type == "image" and audio_path is None:
        raise ValueError("WAV export needs an audio/video input or audio_input asset.")
    duration = number(config, "duration_seconds", 3, 0.1, 3600)
    start = number(config, "start_seconds", 0, 0, 3600)
    fps = number(config, "fps", 24, 1, 120, True)
    width = number(config, "width", 640, 16, 3840, True)
    height = number(config, "height", 360, 16, 2160, True)
    if width % 2 or height % 2:
        raise ValueError("width and height must be even.")
    sample_rate = number(config, "sample_rate", 44100, 8000, 192000, True)
    channels = number(config, "channels", 2, 1, 2, True)
    video_filters = filters(config.get("video_filters", []))
    audio_filters = filters(config.get("audio_filters", []), audio=True)
    command = [ffmpeg, "-hide_banner", "-nostdin", "-y"]
    if input_type == "image":
        command += ["-loop", "1", "-framerate", str(fps)]
    else:
        command += ["-ss", str(start)]
    # Limit demuxed input as well as output. Palette generation must receive
    # EOF; an indefinitely looped image would otherwise never finish a GIF.
    command += ["-t", str(duration), "-i", str(input_path)]
    if audio_path is not None:
        command += ["-ss", str(start), "-t", str(duration), "-i", str(audio_path)]
    command += ["-t", str(duration)]
    audio_index = "1" if audio_path is not None else "0"
    if extension == ".wav":
        command += [
            "-map",
            audio_index + ":a:0",
            "-vn",
            "-c:a",
            "pcm_s16le",
            "-ar",
            str(sample_rate),
            "-ac",
            str(channels),
        ]
    else:
        chain = [
            *video_filters,
            f"scale={width}:{height}:force_original_aspect_ratio=decrease",
            f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black",
            "setsar=1",
            f"fps={fps}",
        ]
        if extension == ".gif":
            graph = (
                "[0:v:0]" + ",".join(chain) + ",split[a][b];[a]palettegen[p];[b][p]paletteuse[out]"
            )
            command += ["-filter_complex", graph, "-map", "[out]", "-an", "-loop", "0"]
        else:
            command += ["-map", "0:v:0"]
            if audio_path is not None or input_type == "video":
                command += ["-map", audio_index + ":a:0" + ("?" if audio_path is None else "")]
            command += ["-vf", ",".join(chain), "-pix_fmt", "yuv420p"]
            if extension == ".mp4":
                command += [
                    "-c:v",
                    "libx264",
                    "-preset",
                    "fast",
                    "-crf",
                    "20",
                    "-c:a",
                    "aac",
                    "-movflags",
                    "+faststart",
                ]
            else:
                command += [
                    "-c:v",
                    "libvpx-vp9",
                    "-deadline",
                    "realtime",
                    "-cpu-used",
                    "5",
                    "-crf",
                    "32",
                    "-b:v",
                    "0",
                    "-c:a",
                    "libopus",
                ]
    if audio_filters and extension != ".gif":
        command += ["-af", ",".join(audio_filters)]
    return [*command, str(output)]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    if len(args) != 2:
        print(
            "Usage: render.py <workflow.json> <output.mp4|output.webm|output.wav|output.gif>",
            file=sys.stderr,
        )
        return 2
    workflow, output = (Path(arg).resolve() for arg in args)
    ffmpeg = find_ffmpeg()
    if not ffmpeg:
        print(health_check()["detail"], file=sys.stderr)
        return 2
    try:
        config = json.loads(workflow.read_text(encoding="utf-8"))
        project = Path(os.environ.get("STUDIO_PROJECT_ROOT", workflow.parent)).resolve()
        if not workflow.is_relative_to(project):
            raise ValueError("FFmpeg workflow must be inside the project root.")
        command = make_command(config, project, output, ffmpeg)
        output.parent.mkdir(parents=True, exist_ok=True)
        return subprocess.run(
            command, cwd=workflow.parent, check=False, **RENDER_OPTIONS
        ).returncode
    except (OSError, ValueError) as exc:
        print(f"FFmpeg workflow error: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
