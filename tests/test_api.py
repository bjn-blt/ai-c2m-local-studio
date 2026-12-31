import time
import xml.etree.ElementTree as ET

import pytest
from fastapi.testclient import TestClient

import backend.app as studio


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    studio.JOBS.clear()
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        yield client


@pytest.mark.parametrize("name", ["index.js", "pdf.worker.min.mjs"])
def test_frontend_modules_use_javascript_mime_even_with_bad_os_defaults(
    client, tmp_path, monkeypatch, name
):
    monkeypatch.setattr(studio, "ROOT", tmp_path)
    assets = tmp_path / "dist" / "assets"
    assets.mkdir(parents=True)
    (assets / name).write_text("export default 1", encoding="utf-8")
    monkeypatch.setattr("starlette.responses.guess_type", lambda _: ("text/plain", None))

    response = client.get(f"/assets/{name}")
    assert response.status_code == 200
    assert response.headers["content-type"].split(";")[0] == "text/javascript"
    assert response.headers["x-content-type-options"] == "nosniff"


def test_external_plugin_render_save_and_export(client):
    engines = client.get("/api/engines").json()["engines"]
    assert any(e["id"] == "svg-example" and e["available"] for e in engines)
    project = client.post("/api/projects", json={"name": "Test", "engine": "svg-example"}).json()
    project_id = project["id"]
    source = '{"title":"Test & <media>","background":"#101b2d","accent":"#55c7ef"}'
    assert (
        client.put(
            f"/api/projects/{project_id}/file", json={"path": "main.json", "content": source}
        ).status_code
        == 200
    )
    assert (
        client.get(f"/api/projects/{project_id}/file", params={"path": "main.json"}).json()[
            "content"
        ]
        == source
    )
    assert client.post(f"/api/projects/{project_id}/render", json={}).status_code == 403
    job = client.post(
        f"/api/projects/{project_id}/render", json={"approved_native_execution": True}
    ).json()
    for _ in range(100):
        state = client.get("/api/jobs/" + job["id"]).json()
        if state["status"] in ("succeeded", "failed"):
            break
        time.sleep(0.05)
    assert state["status"] == "succeeded", state["log"]
    assert state["artifact"]["mime"] == "image/svg+xml"
    result = client.get(state["artifact"]["url"] + "?download=true")
    assert result.status_code == 200
    assert result.headers["content-type"].startswith("image/svg+xml")
    assert "attachment" in result.headers["content-disposition"]
    assert ET.fromstring(result.content).tag.endswith("svg")
    assert "Test &amp; &lt;media&gt;" in result.text


def test_path_and_origin_protections(client):
    project = client.post("/api/projects", json={"name": "Test", "engine": "svg-example"}).json()
    assert (
        client.put(
            f"/api/projects/{project['id']}/file", json={"path": "../outside.txt", "content": "bad"}
        ).status_code
        == 400
    )
    assert (
        client.get("/api/projects", headers={"origin": "https://evil.example"}).status_code == 403
    )
    assert (
        client.post(
            "/api/projects",
            headers={"x-studio-request": ""},
            json={"name": "x", "engine": "svg-example"},
        ).status_code
        == 403
    )


def test_render_error_is_reported(client):
    project = client.post("/api/projects", json={"name": "Invalid", "engine": "svg-example"}).json()
    client.put(
        f"/api/projects/{project['id']}/file", json={"path": "main.json", "content": "not json"}
    )
    job_id = client.post(
        f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
    ).json()["id"]
    for _ in range(100):
        job = client.get("/api/jobs/" + job_id).json()
        if job["status"] in ("succeeded", "failed"):
            break
        time.sleep(0.05)
    assert job["status"] == "failed"
    assert "JSONDecodeError" in job["log"]
