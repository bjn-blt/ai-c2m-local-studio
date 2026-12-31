import time
import importlib.util
from pathlib import Path
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ENGINE = Path(__file__).resolve().parents[1] / "engines" / "mermaid"
spec = importlib.util.spec_from_file_location("mermaid_adapter", ENGINE / "render.py")
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def test_mermaid_registration_and_template(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        engine = next(
            e for e in client.get("/api/engines").json()["engines"] if e["id"] == "mermaid"
        )
        assert engine["available"] == adapter.health_check()["available"]
        assert engine["output_mime"] == "image/svg+xml"
        project = client.post("/api/projects", json={"name": "Diagram", "engine": "mermaid"}).json()
        assert project["entrypoint"] == "main.mmd"
        source = client.get(
            f"/api/projects/{project['id']}/file", params={"path": "main.mmd"}
        ).json()["content"]
        assert "flowchart LR" in source
        if not engine["available"]:
            result = client.post(
                f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
            )
            assert result.status_code == 400
            assert "Mermaid CLI" in result.json()["detail"]


@pytest.mark.parametrize(
    ("extension", "mime", "signature"),
    [
        (".svg", "image/svg+xml", b"<svg"),
        (".png", "image/png", b"\x89PNG"),
        (".pdf", "application/pdf", b"%PDF"),
    ],
)
def test_mermaid_real_render_and_invalid_source(tmp_path, monkeypatch, extension, mime, signature):
    health = adapter.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post("/api/projects", json={"name": "Diagram", "engine": "mermaid"}).json()

        def render():
            response = client.post(
                f"/api/projects/{project['id']}/render",
                json={"approved_native_execution": True, "format": extension},
            )
            assert response.status_code == 200, response.text
            job_id = response.json()["id"]
            for _ in range(600):
                job = client.get("/api/jobs/" + job_id).json()
                if job["status"] in ("succeeded", "failed"):
                    return job
                time.sleep(0.1)
            pytest.fail("Mermaid render did not finish")

        job = render()
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert artifact.headers["content-type"].startswith(mime)
        assert signature in artifact.content[:100]
        if extension == ".svg":
            assert b"Render locally" in artifact.content
        exported = client.get(job["artifact"]["url"], params={"download": True})
        assert "attachment" in exported.headers["content-disposition"]

        client.put(
            f"/api/projects/{project['id']}/file",
            json={"path": "main.mmd", "content": "flowchart LR\n A --> [broken\n"},
        )
        invalid = render()
        assert invalid["status"] == "failed"
        assert invalid["log"]


def test_mermaid_configuration_and_structured_arguments(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_MERMAID_BIN", str(tmp_path / "missing"))
    assert adapter.cli_prefix() is None
    assert adapter.health_check()["available"] is False
    monkeypatch.setenv("STUDIO_CHROMIUM_BIN", str(tmp_path / "missing-browser"))
    assert adapter.find_chromium() is None
    command = adapter.make_command(
        ["node", "cli with spaces.js"],
        tmp_path / "diagram.mmd",
        tmp_path / "output.png",
        tmp_path / "browser.json",
    )
    assert command[:2] == ["node", "cli with spaces.js"]
    assert command[command.index("--backgroundColor") + 1] == "#000000"
    assert command[command.index("--input") + 1] == str(tmp_path / "diagram.mmd")
    with pytest.raises(ValueError):
        adapter.make_command(
            ["node", "cli.js"],
            tmp_path / "diagram.mmd",
            tmp_path / "output.exe",
            tmp_path / "browser.json",
        )


def test_mermaid_math_with_selected_katex_runtime(tmp_path):
    health = adapter.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    source, output = tmp_path / "math.mmd", tmp_path / "math.svg"
    source.write_text(
        'flowchart LR\n A["$$x^2 + y^2 = z^2$$"] --> B["$$E = mc^2$$"]\n', encoding="utf-8"
    )
    result = subprocess.run(
        [sys.executable, str(ENGINE / "render.py"), str(source), str(output)],
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert "katex" in output.read_text(encoding="utf-8")
