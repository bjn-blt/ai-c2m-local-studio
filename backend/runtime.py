"""Paths and child processes shared by browser and packaged desktop launches."""

from __future__ import annotations

import os
from pathlib import Path
import shutil
import subprocess


def resource_directory() -> Path:
    """Keep application resources separate from writable desktop user data."""
    configured = os.environ.get("STUDIO_RESOURCE_DIR")
    return (
        Path(configured).expanduser().resolve()
        if configured
        else Path(__file__).resolve().parent.parent
    )


def data_directory(resources: Path) -> Path:
    configured = os.environ.get("STUDIO_DATA_DIR")
    if configured:
        return Path(configured).expanduser().resolve()
    if os.environ.get("STUDIO_DESKTOP") == "1":
        # The desktop shell normally supplies STUDIO_DATA_DIR. This fallback
        # also prevents a direct packaged launch writing under Program Files.
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
        return (base / "AI C2M Studio" / "studio-data").resolve()
    return (resources / "studio-data").resolve()


def node_executable() -> str | None:
    """An explicit bundled runtime takes precedence over a system install."""
    configured = os.environ.get("STUDIO_NODE")
    if configured:
        path = Path(configured).expanduser()
        return str(path.resolve()) if path.is_file() else shutil.which(configured)
    return shutil.which("node")


def hidden_process_options() -> dict[str, int]:
    """Console subprocesses should not open terminal windows on Windows."""
    return {"creationflags": subprocess.CREATE_NO_WINDOW} if os.name == "nt" else {}
