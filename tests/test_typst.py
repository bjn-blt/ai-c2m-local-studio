import importlib.util
from pathlib import Path
import subprocess
import sys
import time

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "typst_adapter", ROOT / "engines" / "typst" / "render.py"
)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def test_typst_configuration_and_cli_arguments(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_TYPST_BIN", str(tmp_path / "missing"))
    assert adapter.runtime() is None
    assert adapter.health_check()["available"] is False
    source, output = tmp_path / "source file.typ", tmp_path / "output file.png"
    command = adapter.make_command(("cli", "typst"), source, output)
    assert command[:2] == ["typst", "compile"]
    assert command[command.index("--root") + 1] == str(tmp_path)
    assert command[command.index("--pages") + 1] == "1"
    assert command[-2:] == [str(source), str(output)]
    with pytest.raises(ValueError):
        adapter.make_command(("cli", "typst"), source, tmp_path / "output.exe")


@pytest.mark.parametrize(
    ("extension", "mime", "signature"),
    [
        (".pdf", "application/pdf", b"%PDF"),
        (".png", "image/png", b"\x89PNG"),
        (".svg", "image/svg+xml", b"<svg"),
    ],
)
def test_typst_actual_api_render_and_export(tmp_path, monkeypatch, extension, mime, signature):
    health = adapter.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        engines = {entry["id"]: entry for entry in client.get("/api/engines").json()["engines"]}
        assert engines["typst"]["available"]
        project = client.post(
            "/api/projects", json={"name": "Typst integration", "engine": "typst"}
        ).json()
        response = client.post(
            f"/api/projects/{project['id']}/render",
            json={"approved_native_execution": True, "format": extension},
        )
        assert response.status_code == 200, response.text
        job_id = response.json()["id"]
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job["log"]
        output = client.get(job["artifact"]["url"], params={"download": True})
        assert output.headers["content-type"].startswith(mime)
        assert signature in output.content[:100]
        assert "attachment" in output.headers["content-disposition"]


@pytest.mark.parametrize("extension", [".png", ".svg"])
def test_typst_multipage_image_exports_first_page(tmp_path, extension):
    if not adapter.health_check()["available"]:
        pytest.skip("Typst is not installed")
    source = tmp_path / "main.typ"
    source.write_text("= First\n#pagebreak()\n= Second\n", encoding="utf-8")
    output = tmp_path / ("output" + extension)
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines" / "typst" / "render.py"), str(source), str(output)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert output.stat().st_size > 100


def test_typst_invalid_source_reports_compiler_error(tmp_path):
    if not adapter.health_check()["available"]:
        pytest.skip("Typst is not installed")
    source = tmp_path / "main.typ"
    source.write_text("#missing-function()", encoding="utf-8")
    output = tmp_path / "output.pdf"
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines" / "typst" / "render.py"), str(source), str(output)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode != 0
    assert "unknown variable" in (result.stdout + result.stderr).lower()
    assert not output.exists()
