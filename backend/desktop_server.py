"""Private loopback API owned by the desktop application's parent process."""

from __future__ import annotations

import argparse
import os
import sys
from threading import Thread
from typing import BinaryIO

import uvicorn


def configuration(port: int) -> uvicorn.Config:
    if not 1024 <= port <= 65535:
        raise ValueError("Desktop port must be between 1024 and 65535")
    return uvicorn.Config(
        "backend.app:app",
        host="127.0.0.1",
        port=port,
        access_log=False,
        log_level="warning",
        server_header=False,
        timeout_graceful_shutdown=5,
    )


def watch_parent(server: uvicorn.Server, stream: BinaryIO) -> None:
    """EOF on Electron's inherited pipe also covers an unexpected parent exit."""
    try:
        descriptor = stream.fileno()
    except (AttributeError, OSError, ValueError):
        descriptor = None
    try:
        # Avoid holding stdin's BufferedReader lock in a daemon thread when
        # Uvicorn exits for another reason while the parent is still alive.
        while os.read(descriptor, 1) if descriptor is not None else stream.read(1):
            pass
    except (OSError, ValueError):
        # A closed or failed parent pipe has the same lifetime meaning as EOF.
        pass
    finally:
        server.should_exit = True


def main(arguments: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="AI C2M Studio desktop backend")
    parser.add_argument("--port", type=int, required=True)
    options = parser.parse_args(arguments)
    try:
        config = configuration(options.port)
    except ValueError as error:
        parser.error(str(error))
    os.environ["STUDIO_DESKTOP"] = "1"
    server = uvicorn.Server(config)
    stream = getattr(sys.stdin, "buffer", sys.stdin)
    if stream is None:
        parser.error("Desktop backend requires its parent process stdin pipe")
    Thread(target=watch_parent, args=(server, stream), daemon=True, name="desktop-parent").start()
    server.run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
