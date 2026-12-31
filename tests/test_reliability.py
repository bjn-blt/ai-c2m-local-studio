"""Portable project round trips and renderer containment, using real processes."""

import io
import json
import os
import time
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from threading import Event
from types import SimpleNamespace

from fastapi.testclient import TestClient
import pytest
import backend.app as studio


@pytest.fixture
def cache_project(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path / "data")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "data" / "projects")
    folder = tmp_path / "plugins" / "cache-reliability"
    folder.mkdir(parents=True)
    (folder / "render.py").write_text(
        """import html,json,pathlib,sys,time
value=json.loads(pathlib.Path(sys.argv[1]).read_text())
print("cache-render-ready "+value["title"],flush=True)
time.sleep(value.get("delay",0))
pathlib.Path(sys.argv[2]).write_text('<svg xmlns="http://www.w3.org/2000/svg"><text>'+html.escape(value["title"])+'</text></svg>')
""",
        encoding="utf-8",
    )
    manifest = {
        "api_version": 1,
        "id": "cache-reliability",
        "name": "Cache reliability",
        "version": "1.0.0",
        "license": "MIT",
        "language": "json",
        "input_extension": ".json",
        "output_extension": ".svg",
        "output_mime": "image/svg+xml",
        "executable": "{python}",
        "args": ["{plugin_dir}/render.py", "{input}", "{output}"],
        "timeout_seconds": 30,
        "installation": "Uses the studio Python interpreter.",
        "template": '{"title":"A","delay":0}',
    }
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [folder.parent])
    return studio.Plugin.model_validate(manifest), folder


def wait_for_render(client, job_id, predicate):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        job = client.get("/api/jobs/" + job_id).json()
        if predicate(job):
            return job
        time.sleep(0.02)
    pytest.fail("Render did not reach the expected state: " + str(job))


def test_snapshot_fingerprint_uses_the_exact_copied_bytes(tmp_path, monkeypatch, cache_project):
    plugin, _ = cache_project
    project = tmp_path / "live-project"
    project.mkdir()
    source = project / "main.json"
    original = b'{"title":"A","delay":0}'
    changed = b'{"title":"B","delay":0}'
    assert len(original) == len(changed)
    source.write_bytes(original)
    original_open = Path.open
    mutation_done = False

    class MutatingReader:
        def __init__(self, stream):
            self.stream = stream

        def __enter__(self):
            self.stream.__enter__()
            return self

        def __exit__(self, *args):
            return self.stream.__exit__(*args)

        def read(self, size=-1):
            nonlocal mutation_done
            content = self.stream.read(size)
            if content and not mutation_done:
                mutation_done = True
                # Force an editor save after this source chunk was read but
                # before the snapshot/hash operations can proceed.
                with original_open(source, "wb") as updated:
                    updated.write(changed)
            return content

    def changing_open(path, mode="r", *args, **kwargs):
        stream = original_open(path, mode, *args, **kwargs)
        return MutatingReader(stream) if path == source and mode == "rb" else stream

    snapshot = tmp_path / "snapshot-one"
    monkeypatch.setattr(Path, "open", changing_open)
    fingerprint = studio.project_fingerprint(project, plugin, "default", snapshot)
    monkeypatch.setattr(Path, "open", original_open)
    assert mutation_done and source.read_bytes() == changed
    assert (snapshot / "main.json").read_bytes() == original
    assert fingerprint == studio.project_fingerprint(
        snapshot, plugin, "default", tmp_path / "snapshot-two"
    )
    assert fingerprint != studio.project_fingerprint(
        project, plugin, "default", tmp_path / "snapshot-three"
    )


def test_returning_a_cached_render_cancels_obsolete_work(cache_project):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Cached selection", "engine": "cache-reliability"}
        ).json()
        url = f"/api/projects/{project['id']}"
        original = client.get(url + "/file", params={"path": "main.json"}).json()["content"]
        first = client.post(url + "/render", json={"approved_native_execution": True}).json()
        completed = wait_for_render(
            client, first["id"], lambda job: job["status"] in {"succeeded", "failed"}
        )
        assert completed["status"] == "succeeded", completed["log"]
        client.put(url + "/file", json={"path": "main.json", "content": '{"title":"B","delay":20}'})
        slow = client.post(url + "/render", json={"approved_native_execution": True}).json()
        running = wait_for_render(
            client,
            slow["id"],
            lambda job: "cache-render-ready B" in job["log"] or job["status"] == "failed",
        )
        assert running["status"] == "running", running["log"]
        client.put(url + "/file", json={"path": "main.json", "content": original})
        cached = client.post(url + "/render", json={"approved_native_execution": True})
        assert cached.status_code == 200, cached.text
        assert cached.json() == {"id": first["id"], "cached": True}
        assert client.get("/api/jobs/" + slow["id"]).json()["status"] == "cancelled"
        assert studio.JOBS[slow["id"]]["task"].done()
        assert client.get("/api/artifacts/" + slow["id"]).status_code == 404


def test_project_mutations_are_blocked_during_snapshot_preparation(cache_project, monkeypatch):
    entered, resume = Event(), Event()
    original_fingerprint = studio.project_fingerprint

    def paused_copy(*args, **kwargs):
        entered.set()
        if not resume.wait(8):
            raise RuntimeError("Test did not release the snapshot worker")
        return original_fingerprint(*args, **kwargs)

    monkeypatch.setattr(studio, "project_fingerprint", paused_copy)
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Preparing snapshot", "engine": "cache-reliability"}
        ).json()
        url = f"/api/projects/{project['id']}"
        original = client.get(url + "/file", params={"path": "main.json"}).json()["content"]
        with ThreadPoolExecutor(max_workers=1) as worker:
            request = worker.submit(
                client.post, url + "/render", json={"approved_native_execution": True}
            )
            try:
                assert entered.wait(5), "The render snapshot did not start"
                assert project["id"] in studio.PREPARING
                applied = client.post(
                    f"/api/ai/projects/{project['id']}/apply",
                    json={
                        "approved": True,
                        "expected_engine": "cache-reliability",
                        "edits": [
                            {
                                "path": "main.json",
                                "expected_original": original,
                                "content": '{"title":"AI","delay":0}',
                            }
                        ],
                    },
                )
                assert applied.status_code == 409
                assert (
                    client.put(
                        url + "/engine",
                        json={"engine": "cache-reliability", "entrypoint": "main.json"},
                    ).status_code
                    == 409
                )
                assert (
                    client.post(url + "/duplicate", json={"name": "Unsafe duplicate"}).status_code
                    == 409
                )
                assert client.delete(url).status_code == 409
                assert client.delete("/api/plugins/cache-reliability").status_code == 409
                assert (
                    client.get(url + "/file", params={"path": "main.json"}).json()["content"]
                    == original
                )
            finally:
                resume.set()
            response = request.result(timeout=10)
        assert response.status_code == 200, response.text
        job = wait_for_render(
            client, response.json()["id"], lambda value: value["status"] in {"succeeded", "failed"}
        )
        assert job["status"] == "succeeded", job["log"]
        assert project["id"] not in studio.PREPARING


@pytest.mark.parametrize("stdout", ["", "[]", "null", '{"available":"yes"}', '{"version":"1"}'])
def test_malformed_dependency_probe_cannot_crash_the_api(cache_project, monkeypatch, stdout):
    plugin, folder = cache_project
    manifest = plugin.model_copy(update={"dependency_probe": ["{python}", "unused-test-command"]})
    (folder / "plugin.json").write_text(manifest.model_dump_json(), encoding="utf-8")
    monkeypatch.setattr(studio, "HEALTH_CACHE", {})
    monkeypatch.setattr(
        studio.subprocess,
        "run",
        lambda *args, **kwargs: SimpleNamespace(stdout=stdout, returncode=0),
    )
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        response = client.post(
            "/api/plugins/cache-reliability/health", json={"approved_native_execution": True}
        )
        assert response.status_code == 200, response.text
        assert response.json()["available"] is False
        assert response.json()["detail"]


@pytest.mark.parametrize("manifest", [[], None])
def test_malformed_project_manifests_fail_without_crashing(cache_project, manifest):
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Malformed manifest", "engine": "cache-reliability"}
        ).json()
        root = studio.PROJECTS / project["id"]
        (root / ".studio.json").write_text(json.dumps(manifest), encoding="utf-8")
        response = client.get(f"/api/projects/{project['id']}")
        assert response.status_code == 400 and "Invalid project manifest" in response.text
        response = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        )
        assert response.status_code == 400
        assert client.get("/api/projects").json() == []


@pytest.mark.parametrize("manifest", [[], None])
def test_import_rejects_nonobject_manifests_without_partial_projects(cache_project, manifest):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("project.json", json.dumps(manifest))
        archive.writestr("main.json", '{"title":"Untrusted","delay":0}')
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        response = client.post("/api/projects/import", content=data.getvalue())
        assert response.status_code == 400 and "JSON object" in response.text
        assert client.get("/api/projects").json() == []
        assert not list(studio.PROJECTS.iterdir())


def test_active_managed_plugin_cannot_be_removed(cache_project):
    plugin, source_folder = cache_project
    manifest = plugin.model_copy(
        update={"id": "managed-active-example", "template": '{"title":"B","delay":20}'}
    )
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        response = client.post("/api/plugins", json={"manifest": manifest.model_dump()})
        assert response.status_code == 200, response.text
        installed = studio.DATA / "plugins" / manifest.id
        (installed / "render.py").write_bytes((source_folder / "render.py").read_bytes())
        project = client.post(
            "/api/projects", json={"name": "Active plugin", "engine": manifest.id}
        ).json()
        response = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        )
        assert response.status_code == 200, response.text
        job_id = response.json()["id"]
        job = wait_for_render(
            client,
            job_id,
            lambda value: "cache-render-ready B" in value["log"] or value["status"] == "failed",
        )
        assert job["status"] == "running", job["log"]
        denied = client.delete("/api/plugins/" + manifest.id)
        assert denied.status_code == 409 and (installed / "plugin.json").is_file()
        assert client.post("/api/jobs/" + job_id + "/cancel").json()["status"] == "cancelled"
        assert client.delete("/api/plugins/" + manifest.id).status_code == 200
        assert not installed.exists()


def test_portable_project_roundtrip_and_untrusted_import(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        original = client.post(
            "/api/projects", json={"name": "Portable", "engine": "svg-example"}
        ).json()
        url = f"/api/projects/{original['id']}"
        client.post(url + "/assets", params={"path": "assets/bytes.bin"}, content=b"\x00\xff")
        client.patch(url + "/settings", json={"trusted_native": True, "mode": "default"})
        exported = client.get(url + "/archive")
        assert exported.status_code == 200
        with zipfile.ZipFile(io.BytesIO(exported.content)) as archive:
            assert json.loads(archive.read(".studio.json"))["settings"] == {}
            assert archive.read("assets/bytes.bin") == b"\x00\xff"
        imported = client.post("/api/projects/import", content=exported.content).json()
        assert imported["id"] != original["id"] and imported["engine"] == "svg-example"
        assert imported["settings"] == {}
        assert (
            client.get(f"/api/projects/{imported['id']}/file", params={"path": "main.json"}).json()[
                "content"
            ]
            == client.get(url + "/file", params={"path": "main.json"}).json()["content"]
        )
        assert (studio.PROJECTS / imported["id"] / "assets/bytes.bin").read_bytes() == b"\x00\xff"
        malicious = io.BytesIO()
        with zipfile.ZipFile(malicious, "w") as archive:
            archive.writestr(".studio.json", json.dumps(original))
            archive.writestr("main.json", "{}")
            archive.writestr("../escaped.txt", "bad")
        assert client.post("/api/projects/import", content=malicious.getvalue()).status_code == 400
        assert not (tmp_path / "escaped.txt").exists()


def test_render_cache_respects_entrypoint_and_content(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Cache", "engine": "svg-example"}
        ).json()
        url = f"/api/projects/{project['id']}"
        # Both sources already exist before the first fingerprint is captured.
        client.put(url + "/file", json={"path": "other.json", "content": '{"title":"Other"}'})

        def render():
            value = client.post(url + "/render", json={"approved_native_execution": True}).json()
            for _ in range(200):
                job = client.get("/api/jobs/" + value["id"]).json()
                if job["status"] not in {"running", "queued"}:
                    break
                time.sleep(0.02)
            assert job["status"] == "succeeded", job
            return value, job

        first, _ = render()
        cached, _ = render()
        assert cached["cached"] and cached["id"] == first["id"]
        assert (
            client.put(
                url + "/engine", json={"engine": "svg-example", "entrypoint": "other.json"}
            ).status_code
            == 200
        )
        changed, job = render()
        assert changed["id"] != first["id"]
        assert "Other" in client.get(job["artifact"]["url"]).text


@pytest.mark.skipif(os.name != "nt", reason="Windows job-object process-tree verification")
def test_exited_parent_with_live_child_is_terminated_on_timeout(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    folder = tmp_path / "plugins" / "tree-test"
    folder.mkdir(parents=True)
    (folder / "render.py").write_text(
        'import subprocess,sys\nchild=subprocess.Popen([sys.executable,"-c","import time; time.sleep(60)"])\nprint("child="+str(child.pid),flush=True)\n',
        encoding="utf-8",
    )
    template = studio.Plugin.model_validate_json(
        (studio.ROOT / "plugins/svg-example/plugin.json").read_text(encoding="utf-8")
    ).model_dump()
    template.update(id="tree-test", args=["{plugin_dir}/render.py"], timeout_seconds=1)
    (folder / "plugin.json").write_text(json.dumps(template), encoding="utf-8")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [folder.parent])
    start = time.monotonic()
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post("/api/projects", json={"name": "Tree", "engine": "tree-test"}).json()
        value = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        ).json()
        for _ in range(200):
            job = client.get("/api/jobs/" + value["id"]).json()
            if job["status"] in {"failed", "cancelled"}:
                break
            time.sleep(0.025)
        assert job["status"] == "failed" and "timed out" in job["log"]
        assert job["process_control"] == "windows-job-object"
        child_id = int(job["log"].split("child=")[1].splitlines()[0])
        import ctypes

        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = ctypes.c_void_p
        handle = kernel.OpenProcess(0x1000, False, child_id)
        if handle:
            code = ctypes.c_ulong()
            kernel.GetExitCodeProcess(ctypes.c_void_p(handle), ctypes.byref(code))
            kernel.CloseHandle(ctypes.c_void_p(handle))
            assert code.value != 259, "Renderer child process survived its job timeout"
    assert time.monotonic() - start < 8
