"""Invalid project/plugin inputs must fail without changing existing user files."""

import io
import json
import zipfile

from fastapi.testclient import TestClient
import pytest

import backend.app as studio


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path / "data")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "data" / "projects")
    plugins = tmp_path / "plugins"
    folder = plugins / "workflow-test"
    folder.mkdir(parents=True)
    manifest = json.loads(
        (studio.ROOT / "plugins/svg-example/plugin.json").read_text(encoding="utf-8")
    )
    manifest["id"] = "workflow-test"
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [plugins])
    with TestClient(
        studio.app, headers={"x-studio-request": "1"}, raise_server_exceptions=False
    ) as client:
        yield client, folder, manifest


def create_project(client):
    response = client.post("/api/projects", json={"name": "Workflow", "engine": "workflow-test"})
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("problem", ["missing", "unsafe", "parent-conflict", "entrypoint-conflict"])
def test_engine_template_failure_leaves_project_unchanged(workspace, problem):
    client, folder, manifest = workspace
    project = create_project(client)
    root = studio.PROJECTS / project["id"]
    before = (root / ".studio.json").read_bytes()
    (folder / "asset.bin").write_bytes(b"starter asset")
    files = {
        "missing": {"asset.bin": "missing.bin"},
        "unsafe": {"../escape.bin": "asset.bin"},
        "parent-conflict": {"new.json/asset.bin": "asset.bin"},
        "entrypoint-conflict": {"new.json": "asset.bin"},
    }
    manifest["template_files"] = files[problem]
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    response = client.put(
        f"/api/projects/{project['id']}/engine",
        json={"engine": "workflow-test", "entrypoint": "new.json", "create_template": True},
    )
    assert response.status_code == 400, response.text
    assert (root / ".studio.json").read_bytes() == before
    assert not (root / "new.json").exists()
    assert sorted(p.name for p in root.iterdir()) == [".studio.json", "main.json"]


def test_engine_template_preserves_existing_assets(workspace):
    client, folder, manifest = workspace
    project = create_project(client)
    root = studio.PROJECTS / project["id"]
    (root / "asset.bin").write_bytes(b"user asset")
    manifest["template_files"] = {"asset.bin": "asset.bin", "assets/new.bin": "asset.bin"}
    (folder / "asset.bin").write_bytes(b"starter asset")
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    response = client.put(
        f"/api/projects/{project['id']}/engine",
        json={"engine": "workflow-test", "entrypoint": "new.json", "create_template": True},
    )
    assert response.status_code == 200, response.text
    assert response.json()["entrypoint"] == "new.json"
    assert (root / "asset.bin").read_bytes() == b"user asset"
    assert (root / "assets/new.bin").read_bytes() == b"starter asset"
    assert (root / "new.json").read_text(encoding="utf-8") == manifest["template"]


def portable_zip(manifest, paths):
    data = io.BytesIO()
    with zipfile.ZipFile(data, "w") as archive:
        archive.writestr("project.json", json.dumps(manifest))
        for path in paths:
            archive.writestr(path, "source")
    return data.getvalue()


@pytest.mark.parametrize(
    "manifest,paths",
    [
        ({"engine": []}, ["main.json"]),
        ({"engine": {}}, ["main.json"]),
        ({"entrypoint": []}, ["main.json"]),
        ({"name": None}, ["main.json"]),
        ({}, ["main.json", "main.json/asset.bin"]),
        ({}, ["main.json", "assets/a.bin", "assets//a.bin"]),
    ],
)
def test_invalid_archive_fails_cleanly_without_partial_project(workspace, manifest, paths):
    client, _, _ = workspace
    value = {"engine": "workflow-test", "entrypoint": "main.json", "name": "Imported", **manifest}
    response = client.post("/api/projects/import", content=portable_zip(value, paths))
    assert response.status_code == 400, response.text
    assert client.get("/api/projects").json() == []
    assert not list(studio.PROJECTS.iterdir())


def test_registration_conflict_preserves_unrecognized_plugin_folder(workspace):
    client, _, manifest = workspace
    manifest["id"] = "orphan-registration"
    target = studio.DATA / "plugins" / manifest["id"]
    target.mkdir(parents=True)
    (target / "important.txt").write_text("keep me", encoding="utf-8")
    response = client.post("/api/plugins", json={"manifest": manifest})
    assert response.status_code == 409, response.text
    assert (target / "important.txt").read_text(encoding="utf-8") == "keep me"
    assert not (target / "plugin.json").exists()


@pytest.mark.parametrize("plugin_id", ["con", "nul", "com1"])
def test_registration_rejects_nonportable_folder_names(workspace, plugin_id):
    client, _, manifest = workspace
    manifest["id"] = plugin_id
    response = client.post("/api/plugins", json={"manifest": manifest})
    assert response.status_code == 400, response.text
    assert not (studio.DATA / "plugins" / plugin_id).exists()


def test_registered_plugin_is_immediately_discoverable_and_marked_managed(workspace):
    client, _, manifest = workspace
    assert client.get("/api/engines").json()["engines"][0]["managed_registration"] is False
    manifest["id"] = "managed-workflow"
    response = client.post("/api/plugins", json={"manifest": manifest})
    assert response.status_code == 200, response.text
    entry = next(
        engine
        for engine in client.get("/api/engines").json()["engines"]
        if engine["id"] == manifest["id"]
    )
    assert entry["managed_registration"] is True
    assert client.delete("/api/plugins/" + manifest["id"]).status_code == 200


def test_registration_rejects_manifest_larger_than_discovery_limit(workspace):
    client, _, manifest = workspace
    manifest.update(id="oversized-manifest", license="x" * (1024 * 1024))
    response = client.post("/api/plugins", json={"manifest": manifest})
    assert response.status_code == 400, response.text[:500]
    assert not (studio.DATA / "plugins/oversized-manifest").exists()


def test_asset_import_reports_parent_file_conflict(workspace):
    client, _, _ = workspace
    project = create_project(client)
    response = client.post(
        f"/api/projects/{project['id']}/assets",
        params={"path": "main.json/asset.bin"},
        content=b"asset",
    )
    assert response.status_code == 409, response.text
    assert (studio.PROJECTS / project["id"] / "main.json").is_file()


@pytest.mark.parametrize("external_change", ["delete", "binary", "directory"])
def test_editor_revision_conflicts_preserve_external_changes(workspace, external_change):
    client, _, _ = workspace
    project = create_project(client)
    url = f"/api/projects/{project['id']}/file"
    opened = client.get(url, params={"path": "main.json"}).json()
    source = studio.PROJECTS / project["id"] / "main.json"
    source.unlink()
    if external_change == "binary":
        source.write_bytes(b"\x00\xff\x01")
    elif external_change == "directory":
        source.mkdir()
    response = client.put(
        url,
        json={
            "path": "main.json",
            "content": "stale editor content",
            "revision": opened["revision"],
        },
    )
    assert response.status_code == 409, response.text
    if external_change == "binary":
        assert source.read_bytes() == b"\x00\xff\x01"
    elif external_change == "directory":
        assert source.is_dir() and not list(source.iterdir())
    else:
        assert not source.exists()
    assert not list(source.parent.glob("*.tmp"))


def test_editor_save_reports_parent_file_conflict(workspace):
    client, _, _ = workspace
    project = create_project(client)
    response = client.put(
        f"/api/projects/{project['id']}/file",
        json={"path": "main.json/nested.json", "content": "{}"},
    )
    assert response.status_code == 409, response.text


def test_engine_template_io_failure_rolls_back_new_files(workspace, monkeypatch):
    client, folder, manifest = workspace
    project = create_project(client)
    root = studio.PROJECTS / project["id"]
    before = (root / ".studio.json").read_bytes()
    (folder / "asset.bin").write_bytes(b"starter asset")
    manifest["template_files"] = {"assets/new.bin": "asset.bin"}
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    from backend import project_actions

    def failed_copy(source, output):
        output.write(b"partial")
        raise OSError("Simulated storage failure")

    monkeypatch.setattr(project_actions.shutil, "copyfileobj", failed_copy)
    response = client.put(
        f"/api/projects/{project['id']}/engine",
        json={"engine": "workflow-test", "entrypoint": "src/new.json", "create_template": True},
    )
    assert response.status_code == 500
    assert (root / ".studio.json").read_bytes() == before
    assert sorted(p.name for p in root.iterdir()) == [".studio.json", "main.json"]


@pytest.mark.parametrize(
    "files",
    [
        {"main.json/child.bin": "asset.bin"},
        {"assets": "asset.bin", "assets/child.bin": "asset.bin"},
    ],
)
def test_new_project_rejects_conflicting_template_paths(workspace, files):
    client, folder, manifest = workspace
    (folder / "asset.bin").write_bytes(b"starter asset")
    manifest["template_files"] = files
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    response = client.post("/api/projects", json={"name": "Conflict", "engine": "workflow-test"})
    assert response.status_code == 400, response.text
    assert not list(studio.PROJECTS.iterdir())


@pytest.mark.parametrize("disabled", [None, "workflow-test", [{"id": "workflow-test"}]])
def test_malformed_local_plugin_settings_do_not_break_registry(workspace, disabled):
    client, _, _ = workspace
    path = studio.DATA / "settings.json"
    path.write_text(
        json.dumps({"disabled_plugins": disabled, "other": "preserved"}), encoding="utf-8"
    )
    response = client.get("/api/engines")
    assert response.status_code == 200, response.text
    assert response.json()["engines"][0]["enabled"] is True
    response = client.patch("/api/plugins/workflow-test", json={"enabled": False})
    assert response.status_code == 200, response.text
    assert client.get("/api/engines").json()["engines"][0]["enabled"] is False
    assert json.loads(path.read_text(encoding="utf-8"))["other"] == "preserved"
