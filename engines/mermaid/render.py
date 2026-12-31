"""Render Mermaid with a separately installed CLI and local Chromium."""

from __future__ import annotations

import json
import os
from pathlib import Path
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
ENGINE = Path(__file__).resolve().parent
FORMATS = {".svg", ".png", ".pdf"}


def cli_prefix() -> list[str] | None:
    node = shutil.which("node")
    configured = os.environ.get("STUDIO_MERMAID_BIN")
    optional = (
        ROOT
        / ".tools"
        / "mermaid"
        / "node_modules"
        / "@mermaid-js"
        / "mermaid-cli"
        / "src"
        / "cli.js"
    )
    binary = (
        (
            shutil.which(configured)
            or (str(Path(configured).resolve()) if Path(configured).is_file() else None)
        )
        if configured
        else (str(optional) if optional.is_file() else shutil.which("mmdc"))
    )
    if not binary:
        return None
    path = Path(binary)
    if path.suffix in {".js", ".mjs"}:
        return [node, str(path)] if node else None
    if path.suffix.lower() in {".cmd", ".bat", ".ps1"}:
        # npm Windows shims are scripts, not executables. Resolve the actual
        # documented CLI entrypoint and invoke Node directly without a shell.
        for base in (path.parent, path.parent.parent):
            script = base / "node_modules" / "@mermaid-js" / "mermaid-cli" / "src" / "cli.js"
            if script.is_file() and node:
                return [node, str(script)]
        return None
    return [str(path)]


def find_chromium() -> str | None:
    configured = os.environ.get("STUDIO_CHROMIUM_BIN") or os.environ.get(
        "PUPPETEER_EXECUTABLE_PATH"
    )
    if configured:
        return shutil.which(configured) or (
            str(Path(configured).resolve()) if Path(configured).is_file() else None
        )
    cache = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if cache and cache != "0":
        browser_cache = Path(cache)
    elif os.name == "nt":
        browser_cache = (
            Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData/Local")))
            / "ms-playwright"
        )
    elif sys.platform == "darwin":
        browser_cache = Path.home() / "Library/Caches/ms-playwright"
    else:
        browser_cache = (
            Path(os.environ.get("XDG_CACHE_HOME", str(Path.home() / ".cache"))) / "ms-playwright"
        )
    pattern = (
        "chrome-headless-shell-*/chrome-headless-shell.exe"
        if os.name == "nt"
        else "chrome-headless-shell-*/chrome-headless-shell"
    )
    # The browser cache is a small, well-known vendor directory. Looking up its
    # installed shells avoids importing the whole Playwright test runner during
    # every status check, and avoids full Chrome's GUI runtime dependencies.
    for build in sorted(
        browser_cache.glob("chromium_headless_shell-*"),
        key=lambda path: (
            int(path.name.rsplit("-", 1)[-1]) if path.name.rsplit("-", 1)[-1].isdigit() else 0
        ),
        reverse=True,
    ):
        for candidate in build.glob(pattern):
            if candidate.is_file():
                return str(candidate)
    node = shutil.which("node")
    if node and (ROOT / "node_modules" / "@playwright" / "test").is_dir():
        try:
            result = subprocess.run(
                [node, "-e", "console.log(require('@playwright/test').chromium.executablePath())"],
                cwd=ROOT,
                capture_output=True,
                text=True,
                timeout=3,
                **PROCESS_OPTIONS,
            )
            candidate = result.stdout.strip()
            if result.returncode == 0 and Path(candidate).is_file():
                full = Path(candidate)
                build = full.parent.parent.name.removeprefix("chromium-")
                shell_root = full.parent.parent.parent / ("chromium_headless_shell-" + build)
                pattern = (
                    "chrome-headless-shell-*/chrome-headless-shell.exe"
                    if os.name == "nt"
                    else "chrome-headless-shell-*/chrome-headless-shell"
                )
                shells = list(shell_root.glob(pattern))
                if shells:
                    return str(shells[0])
                return candidate
        except (OSError, subprocess.TimeoutExpired):
            pass
    candidates = []
    for name in ("chromium", "chromium-browser", "google-chrome", "chrome", "msedge"):
        binary = shutil.which(name)
        if binary:
            return binary
    if os.name == "nt":
        for base in (
            os.environ.get("ProgramFiles"),
            os.environ.get("ProgramFiles(x86)"),
            os.environ.get("LOCALAPPDATA"),
        ):
            if base:
                candidates += [
                    Path(base) / "Google/Chrome/Application/chrome.exe",
                    Path(base) / "Microsoft/Edge/Application/msedge.exe",
                ]
    elif sys.platform == "darwin":
        candidates = [
            Path("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"),
            Path("/Applications/Chromium.app/Contents/MacOS/Chromium"),
        ]
    for candidate in candidates:
        if candidate.is_file():
            return str(candidate)
    return None


def health_check() -> dict:
    prefix = cli_prefix()
    if not prefix:
        return {
            "available": False,
            "version": None,
            "detail": "Mermaid CLI is unavailable. Install @mermaid-js/mermaid-cli separately or configure STUDIO_MERMAID_BIN. See docs/engines/MERMAID.md.",
        }
    try:
        package = Path(prefix[-1]).parent.parent / "package.json" if len(prefix) == 2 else None
        if package and package.is_file():
            metadata = json.loads(package.read_text(encoding="utf-8"))
            if metadata.get("name") != "@mermaid-js/mermaid-cli":
                raise ValueError(
                    "Configured Mermaid script is not a Mermaid CLI package entrypoint."
                )
            version = metadata["version"]
        else:
            result = subprocess.run(
                [*prefix, "--version"],
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=4,
                **PROCESS_OPTIONS,
            )
            version = result.stdout.strip()
            if result.returncode:
                return {
                    "available": False,
                    "version": None,
                    "detail": (result.stdout + result.stderr)[-1200:],
                }
        browser = find_chromium()
        if not browser:
            return {
                "available": False,
                "version": version,
                "detail": "Mermaid CLI is installed; configure STUDIO_CHROMIUM_BIN to a local Chromium/Chrome/Edge browser.",
            }
        return {
            "available": True,
            "version": version,
            "detail": "Mermaid CLI " + version + "; Chromium: " + browser,
        }
    except (OSError, ValueError, KeyError, subprocess.TimeoutExpired) as exc:
        return {"available": False, "version": None, "detail": str(exc)}


def make_command(
    prefix: list[str], source: Path, output: Path, puppeteer_config: Path
) -> list[str]:
    if output.suffix.lower() not in FORMATS:
        raise ValueError("Mermaid output must be .svg, .png, or .pdf.")
    return [
        *prefix,
        "--input",
        str(source),
        "--output",
        str(output),
        "--backgroundColor",
        "#000000",
        "--configFile",
        str(ENGINE / "mermaid-config.json"),
        "--puppeteerConfigFile",
        str(puppeteer_config),
    ]


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if args == ["--check"]:
        result = health_check()
        print(json.dumps(result), flush=True)
        return 0 if result["available"] else 1
    if len(args) != 2:
        print("Usage: render.py <diagram.mmd> <output.svg|output.png|output.pdf>", file=sys.stderr)
        return 2
    source, output = (Path(arg).resolve() for arg in args)
    try:
        prefix, browser = cli_prefix(), find_chromium()
        if not prefix or not browser:
            raise ValueError(health_check()["detail"])
        config = json.loads((ENGINE / "puppeteer-config.json").read_text(encoding="utf-8"))
        config["executablePath"] = browser
        output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(prefix="c2m-mermaid-") as directory:
            puppeteer = Path(directory) / "puppeteer.json"
            puppeteer.write_text(json.dumps(config), encoding="utf-8")
            command = make_command(prefix, source, output, puppeteer)
            result = subprocess.run(command, cwd=source.parent, check=False, **RENDER_OPTIONS)
            if result.returncode:
                return result.returncode
        if not output.is_file() or not output.stat().st_size:
            raise ValueError("Mermaid finished without producing a nonempty artifact.")
        print("Mermaid artifact ready: " + output.name, flush=True)
        return 0
    except (OSError, ValueError) as exc:
        print(f"Mermaid adapter: {exc}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
