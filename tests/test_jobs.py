import json
import time

import pytest
from fastapi.testclient import TestClient

import backend.app as studio


@pytest.fixture
def job_setup(tmp_path, monkeypatch):
    projects = tmp_path / "projects"
    plugin_dir = tmp_path / "plugins" / "slow"
    plugin_dir.mkdir(parents=True)
    (plugin_dir / "render.py").write_text(
        "import pathlib, sys, time\n"
        "delay = float(pathlib.Path(sys.argv[1]).read_text())\n"
        'print("started", flush=True)\n'
        "time.sleep(delay)\n"
        'pathlib.Path(sys.argv[2]).write_text("rendered")\n',
        encoding="utf-8",
    )
    manifest = {
        "api_version": 1,
        "id": "slow",
        "name": "Slow test",
        "version": "1",
        "license": "MIT",
        "language": "text",
        "input_extension": ".txt",
        "output_extension": ".txt",
        "output_mime": "text/plain",
        "executable": "{python}",
        "args": ["{plugin_dir}/render.py", "{input}", "{output}"],
        "timeout_seconds": 30,
        "installation": "",
        "template": "10",
    }
    (plugin_dir / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(studio, "PROJECTS", projects)
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [plugin_dir.parent])
    return projects


def wait_for(client, job_id, statuses):
    for _ in range(200):
        job = client.get(f"/api/jobs/{job_id}").json()
        if job["status"] in statuses:
            return job
        time.sleep(0.025)
    pytest.fail(f"Job did not reach {statuses}: {job}")


def project(client):
    return client.post("/api/projects", json={"name": "Test", "engine": "slow"}).json()["id"]


def render(client, project_id):
    return client.post(
        f"/api/projects/{project_id}/render", json={"approved_native_execution": True}
    ).json()["id"]


def test_restart_restores_history_and_artifact(job_setup):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project_id = project(client)
        client.put(f"/api/projects/{project_id}/file", json={"path": "main.txt", "content": "0"})
        job_id = render(client, project_id)
        job = wait_for(client, job_id, {"succeeded", "failed"})
        assert job["status"] == "succeeded", job
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        assert client.get(f"/api/jobs/{job_id}").json()["status"] == "succeeded"
        assert client.get(f"/api/projects/{project_id}/jobs").json()[0]["id"] == job_id
        assert client.get(f"/api/artifacts/{job_id}").text == "rendered"


def test_cancel_queued_and_supersede_running_job(job_setup):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        first_project, second_project = project(client), project(client)
        first = render(client, first_project)
        wait_for(client, first, {"running"})
        queued = render(client, second_project)
        assert client.get(f"/api/jobs/{queued}").json()["status"] == "queued"
        assert client.post(f"/api/jobs/{queued}/cancel").json()["status"] == "cancelled"
        client.put(f"/api/projects/{first_project}/file", json={"path": "main.txt", "content": "0"})
        newest = render(client, first_project)
        assert wait_for(client, newest, {"succeeded", "failed"})["status"] == "succeeded"
        assert client.get(f"/api/jobs/{first}").json()["status"] == "cancelled"
        assert client.get(f"/api/jobs/{queued}").json()["status"] == "cancelled"
        assert client.get(f"/api/artifacts/{first}").status_code == 404
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        assert client.get(f"/api/jobs/{queued}").json()["status"] == "cancelled"


def test_interrupted_record_recovers_as_failed_and_rejects_artifact_traversal(job_setup):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project_id = project(client)
    job_id = "a" * 32
    folder = job_setup / project_id / ".renders" / job_id
    folder.mkdir(parents=True)
    record = {
        "id": job_id,
        "project_id": project_id,
        "status": "running",
        "log": "old",
        "artifact": None,
        "created": 1,
    }
    (folder / ".job.json").write_text(json.dumps(record), encoding="utf-8")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        job = client.get(f"/api/jobs/{job_id}").json()
        assert job["status"] == "failed"
        assert "interrupted" in job["log"]
        studio.JOBS[job_id]["artifact"] = {"name": "../main.txt", "mime": "text/plain"}
        assert client.get(f"/api/artifacts/{job_id}").status_code == 404


def test_shutdown_cancels_running_job_and_persists_status(job_setup):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project_id = project(client)
        job_id = render(client, project_id)
        wait_for(client, job_id, {"running"})
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        assert client.get(f"/api/jobs/{job_id}").json()["status"] == "cancelled"
        assert client.get(f"/api/artifacts/{job_id}").status_code == 404
