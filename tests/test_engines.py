import time
import pytest
from fastapi.testclient import TestClient
import backend.app as studio


def test_p5_bundles_a_self_contained_sketch(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        info = next(e for e in client.get("/api/engines").json()["engines"] if e["id"] == "p5")
        if not info["available"]:
            pytest.skip("p5 npm dependency is not installed")
        project = client.post("/api/projects", json={"name": "p5 smoke", "engine": "p5"}).json()
        job_id = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        ).json()["id"]
        for _ in range(100):
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert artifact.headers["content-type"].startswith("text/html")
        assert "connect-src data: blob:" in artifact.headers["content-security-policy"]
        assert len(artifact.content) > 1000000


def test_three_bundles_a_scene(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        info = next(e for e in client.get("/api/engines").json()["engines"] if e["id"] == "three")
        if not info["available"]:
            pytest.skip("Node.js, Three.js or esbuild is unavailable")
        project = client.post(
            "/api/projects", json={"name": "three smoke", "engine": "three"}
        ).json()
        job_id = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        ).json()["id"]
        for _ in range(100):
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.1)
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert artifact.headers["content-type"].startswith("text/html")
        assert len(artifact.content) > 100000


@pytest.mark.parametrize(
    ("engine", "binary", "signature"),
    [
        ("typst", "typst", b"%PDF"),
        ("openscad", "openscad", None),
    ],
)
def test_installed_native_engines(tmp_path, monkeypatch, engine, binary, signature):
    registered, _ = studio.plugins()
    plugin, folder = registered[engine]
    if not studio.available(plugin, folder):
        pytest.skip(f"{engine} native runtime is not installed")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post("/api/projects", json={"name": "Smoke test", "engine": engine}).json()
        job_id = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        ).json()["id"]
        for _ in range(600):
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.1)
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert len(artifact.content) > 80
        if signature:
            assert artifact.content.startswith(signature)
