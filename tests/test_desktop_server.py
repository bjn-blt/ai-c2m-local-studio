"""A desktop backend belongs to exactly one parent application instance."""

from io import BytesIO
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time
from types import SimpleNamespace
from urllib.error import URLError
from urllib.request import Request, urlopen

from fastapi.testclient import TestClient
import pytest

import backend.app as studio
from backend import desktop_server
from backend.runtime import hidden_process_options


def test_configuration_binds_only_loopback_with_bounded_shutdown():
    config = desktop_server.configuration(18765)
    assert config.host == "127.0.0.1"
    assert config.port == 18765
    assert config.access_log is False
    assert config.timeout_graceful_shutdown == 5
    for port in (0, 80, 65536):
        with pytest.raises(ValueError, match="port"):
            desktop_server.configuration(port)


def test_parent_pipe_requests_shutdown_on_eof_and_closed_pipe():
    for pipe in (BytesIO(b"parent still alive"), BytesIO()):
        server = SimpleNamespace(should_exit=False)
        desktop_server.watch_parent(server, pipe)
        assert server.should_exit
    closed = BytesIO()
    closed.close()
    server = SimpleNamespace(should_exit=False)
    desktop_server.watch_parent(server, closed)
    assert server.should_exit


def test_health_identifies_desktop_instance_without_changing_cli_response(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path / "data")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "data" / "projects")
    with TestClient(studio.app) as client:
        monkeypatch.delenv("STUDIO_DESKTOP_INSTANCE", raising=False)
        assert client.get("/api/health").json() == {
            "status": "ok",
            "version": "0.1.0",
            "privacy": "local",
        }
        monkeypatch.setenv("STUDIO_DESKTOP_INSTANCE", "desktop-test-instance")
        assert client.get("/api/health").json()["instance"] == "desktop-test-instance"


def test_real_desktop_server_exits_when_parent_pipe_closes(tmp_path):
    plugin = tmp_path / "plugins" / "desktop-slow"
    plugin.mkdir(parents=True)
    (plugin / "render.py").write_text("import time\ntime.sleep(30)\n", encoding="utf-8")
    (plugin / "plugin.json").write_text(
        json.dumps(
            {
                "api_version": 1,
                "id": "desktop-slow",
                "name": "Desktop lifetime test",
                "version": "1",
                "license": "MIT",
                "language": "plaintext",
                "input_extension": ".txt",
                "output_extension": ".txt",
                "output_mime": "text/plain",
                "executable": "{python}",
                "args": ["{plugin_dir}/render.py"],
                "timeout_seconds": 40,
                "installation": "Test fixture",
                "template": "wait",
            }
        ),
        encoding="utf-8",
    )
    # Desktop's parent pipe is reserved for lifetime monitoring. Native child
    # initialization must not inherit it while the watcher is blocked reading.
    resources = tmp_path / "resources"
    probe = resources / "engines" / "desktop-probe"
    probe.mkdir(parents=True)
    manifest = json.loads((plugin / "plugin.json").read_text(encoding="utf-8"))
    manifest.update(
        id="desktop-probe",
        name="Noninteractive child test",
        input_extension=".py",
        args=["{input}", "{output}"],
        template="import pathlib,sys; pathlib.Path(sys.argv[1]).write_text('completed')",
        dependency_probe=[
            "{python}",
            "-c",
            "import json; print(json.dumps(dict(available=True, version='1')))",
        ],
    )
    (probe / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    environment = {
        **os.environ,
        "STUDIO_DATA_DIR": str(tmp_path / "desktop-data"),
        "STUDIO_DESKTOP_INSTANCE": "parent-lifetime-test",
        "STUDIO_PLUGIN_DIRS": str(plugin.parent),
        "STUDIO_RESOURCE_DIR": str(resources),
    }
    process = subprocess.Popen(
        [sys.executable, "-m", "backend.desktop_server", "--port", str(port)],
        cwd=Path(__file__).resolve().parents[1],
        env=environment,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        **hidden_process_options(),
    )
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if process.poll() is not None:
                pytest.fail(
                    "Desktop backend exited during startup: " + process.stderr.read().decode()
                )
            try:
                with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=0.5) as response:
                    health = json.load(response)
                break
            except (URLError, TimeoutError):
                time.sleep(0.05)
        else:
            pytest.fail("Desktop backend did not become healthy")
        assert health["instance"] == "parent-lifetime-test"
        assert (tmp_path / "desktop-data" / "projects").is_dir()

        def api(path, body=None):
            request = Request(
                f"http://127.0.0.1:{port}/api/{path}",
                data=json.dumps(body).encode() if body is not None else None,
                headers={"content-type": "application/json", "x-studio-request": "1"},
            )
            with urlopen(request, timeout=12) as response:
                return json.load(response)

        engines = api("engines")
        status = next(item for item in engines["engines"] if item["id"] == "desktop-probe")
        assert status["available"], status
        quick_project = api(
            "projects", {"name": "Interactive stdin is not inherited", "engine": "desktop-probe"}
        )
        quick_job = api(
            f"projects/{quick_project['id']}/render", {"approved_native_execution": True}
        )
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            finished = api(f"jobs/{quick_job['id']}")
            if finished["status"] not in {"queued", "running"}:
                break
            time.sleep(0.05)
        assert finished["status"] == "succeeded", finished
        project = api("projects", {"name": "Quit during render", "engine": "desktop-slow"})
        job = api(f"projects/{project['id']}/render", {"approved_native_execution": True})
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            if api(f"jobs/{job['id']}")["status"] == "running":
                break
            time.sleep(0.05)
        else:
            pytest.fail("Desktop render did not start before parent shutdown")
        process.stdin.close()
        assert process.wait(timeout=8) == 0
        saved_job = (
            tmp_path
            / "desktop-data"
            / "projects"
            / project["id"]
            / ".renders"
            / job["id"]
            / ".job.json"
        )
        assert json.loads(saved_job.read_text(encoding="utf-8"))["status"] == "cancelled"
    finally:
        if process.poll() is None:
            process.kill()
            process.wait(timeout=5)
        if not process.stdin.closed:
            process.stdin.close()
        process.stdout.close()
        process.stderr.close()
