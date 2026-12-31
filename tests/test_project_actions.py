from fastapi.testclient import TestClient
import json
import backend.app as studio


def test_project_actions_and_binary_import(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    studio.JOBS.clear()
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Original", "engine": "svg-example"}
        ).json()
        root = f"/api/projects/{project['id']}"
        assert (
            client.post(
                root + "/assets", params={"path": "assets/input.bin"}, content=b"\x00\xff\x01"
            ).status_code
            == 200
        )
        assert (
            client.post(
                root + "/assets", params={"path": "assets/input.bin"}, content=b"other"
            ).status_code
            == 409
        )
        assert (
            client.post(root + "/assets", params={"path": "../escape"}, content=b"bad").status_code
            == 400
        )
        assert client.patch(root, json={"name": "Renamed"}).json()["name"] == "Renamed"
        copied = client.post(root + "/duplicate", json={"name": "Copy"}).json()
        assert copied["id"] != project["id"]
        assert (
            studio.PROJECTS / copied["id"] / "assets" / "input.bin"
        ).read_bytes() == b"\x00\xff\x01"
        assert client.delete(root).status_code == 200
        assert client.get(root + "/files").status_code == 404
        assert client.get(f"/api/projects/{copied['id']}/files").status_code == 200


def test_plugin_template_assets_and_dependency_status(tmp_path, monkeypatch):
    plugin_root = tmp_path / "plugins"
    plugin = plugin_root / "sample"
    plugin.mkdir(parents=True)
    template = studio.Plugin.model_validate_json(
        (studio.ROOT / "plugins/svg-example/plugin.json").read_text(encoding="utf-8")
    ).model_dump()
    template.update(
        id="template-test",
        template_files={"assets/example.bin": "asset.bin"},
        required_executables=["not-a-real-studio-executable"],
    )
    (plugin / "plugin.json").write_text(json.dumps(template), encoding="utf-8")
    (plugin / "asset.bin").write_bytes(b"asset")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [plugin_root])
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        assert not client.get("/api/engines").json()["engines"][0]["available"]
        project = client.post(
            "/api/projects", json={"name": "Asset example", "engine": "template-test"}
        ).json()
        assert (studio.PROJECTS / project["id"] / "assets/example.bin").read_bytes() == b"asset"
        template["template_files"] = {"../escape.bin": "asset.bin"}
        (plugin / "plugin.json").write_text(json.dumps(template), encoding="utf-8")
        assert (
            client.post(
                "/api/projects", json={"name": "Bad", "engine": "template-test"}
            ).status_code
            == 400
        )
