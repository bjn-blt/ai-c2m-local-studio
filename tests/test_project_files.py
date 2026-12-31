"""File explorer/import workflows use temporary projects and preserve user content."""

import base64
import os

from fastapi.testclient import TestClient
import pytest

import backend.app as studio
from backend import project_files


PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg=="
)


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path / "data")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "data/projects")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [studio.ROOT / "plugins"])
    with TestClient(
        studio.app, headers={"x-studio-request": "1"}, raise_server_exceptions=False
    ) as client:
        result = client.post("/api/projects", json={"name": "Files", "engine": "svg-example"})
        assert result.status_code == 200, result.text
        info = result.json()
        yield client, f"/api/projects/{info['id']}", studio.PROJECTS / info["id"]


def upload(client, url, paths):
    files = [
        {"path": path, "content_base64": base64.b64encode(content).decode("ascii")}
        for path, content in paths.items()
    ]
    return client.post(url + "/files/import", json={"files": files})


def tree(client, url):
    response = client.get(url + "/file-tree")
    assert response.status_code == 200, response.text
    return response.json()


def file_info(client, url, path):
    return next(item for item in tree(client, url)["files"] if item["path"] == path)


def folder_info(client, url, path):
    return next(item for item in tree(client, url)["folders"] if item["path"] == path)


def test_tree_classifies_actual_content_and_preserves_legacy_listing(workspace):
    client, url, root = workspace
    result = upload(
        client,
        url,
        {
            "assets/picture.txt": PNG,
            "assets/raw.txt": b"\x00\xffdata",
            "notes/custom.unknown": b"hello world",
            "assets/vector.svg": b'<svg xmlns="http://www.w3.org/2000/svg"><circle r="2"/></svg>',
            "assets/model.obj": b"v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n",
            "assets/fake.png": b"not an image",
            "assets/disguised.txt": b"%PDF-1.7\nvalid UTF8 still a PDF document",
        },
    )
    assert result.status_code == 200, result.text
    data = tree(client, url)
    records = {item["path"]: item for item in data["files"]}
    assert records["main.json"]["kind"] == "text"
    assert records["assets/disguised.txt"]["kind"] == "asset"
    assert records["assets/disguised.txt"]["preview_capability"] == "document"
    assert (
        records["assets/picture.txt"]["kind"] == "asset"
        and records["assets/picture.txt"]["mime"] == "image/png"
    )
    assert (
        records["assets/raw.txt"]["kind"] == "asset"
        and records["assets/raw.txt"]["mime"] == "application/octet-stream"
    )
    assert records["notes/custom.unknown"]["kind"] == "text"
    assert (
        records["assets/vector.svg"]["kind"] == "text"
        and records["assets/vector.svg"]["preview_capability"] == "image"
    )
    assert (
        records["assets/model.obj"]["kind"] == "text"
        and records["assets/model.obj"]["preview_capability"] == "model"
    )
    assert (
        records["assets/fake.png"]["kind"] == "asset"
        and records["assets/fake.png"]["mime"] == "application/octet-stream"
    )
    assert set(client.get(url + "/files").json()) == set(records)
    assert {item["path"] for item in data["folders"]} == {"assets", "notes"}
    assert data["limits"]["max_batch_bytes"] == 64 * 1024 * 1024
    assert (
        records["main.json"]["revision"]
        == client.get(url + "/file", params={"path": "main.json"}).json()["revision"]
    )
    assert client.get(records["assets/picture.txt"]["content_url"]).content == PNG
    assert not list(root.glob(".file-*"))


def test_asset_download_and_content_never_execute_html_or_svg_scripts(workspace):
    client, url, _ = workspace
    html = b'<!doctype html><html><script>alert("unsafe")</script></html>'
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert("unsafe")</script></svg>'
    assert (
        upload(
            client,
            url,
            {"assets/page.html": html, "assets/vector.svg": svg, "assets/photo.png": PNG},
        ).status_code
        == 200
    )
    for path in ["assets/page.html", "assets/vector.svg"]:
        response = client.get(url + "/file-download", params={"path": path})
        assert response.status_code == 200
        assert response.headers["content-disposition"].startswith("attachment;")
        assert response.headers["x-content-type-options"] == "nosniff"
        assert (
            "sandbox" in response.headers["content-security-policy"]
            and "script-src 'none'" in response.headers["content-security-policy"]
        )
    response = client.get(url + "/file-content", params={"path": "assets/page.html"})
    assert response.headers["content-type"].startswith("text/plain")
    response = client.get(
        url + "/file-content", params={"path": "assets/photo.png"}, headers={"Range": "bytes=0-7"}
    )
    assert response.status_code == 206 and response.content == PNG[:8]
    assert client.get(url + "/file-download", params={"path": ".studio.json"}).status_code == 400
    assert client.get(url + "/file-content", params={"path": "missing.bin"}).status_code == 404


def test_atomic_import_requires_explicit_replacement_and_matching_revision(workspace):
    client, url, root = workspace
    original = (root / "main.json").read_bytes()
    assert upload(client, url, {"new.txt": b"new", "main.json": b"replacement"}).status_code == 409
    assert not (root / "new.txt").exists() and (root / "main.json").read_bytes() == original
    revision = file_info(client, url, "main.json")["revision"]
    files = [
        {
            "path": "main.json",
            "content_base64": base64.b64encode(b"{}").decode(),
            "expected_revision": "0" * 64,
        },
        {"path": "new.txt", "content_base64": "bmV3"},
    ]
    assert client.post(url + "/files/import", json={"files": files}).status_code == 409
    assert not (root / "new.txt").exists()
    client.patch(url + "/settings", json={"trusted_native": True})
    files[0]["expected_revision"] = revision
    result = client.post(url + "/files/import", json={"files": files})
    assert result.status_code == 200, result.text
    assert (root / "main.json").read_bytes() == b"{}" and (root / "new.txt").read_bytes() == b"new"
    assert result.json()["project"]["settings"]["trusted_native"] is False
    assert not studio.JOBS


def test_import_storage_failure_restores_replacements_and_manifest(workspace, monkeypatch):
    client, url, root = workspace
    before, source = (root / ".studio.json").read_bytes(), (root / "main.json").read_bytes()
    revision = file_info(client, url, "main.json")["revision"]
    monkeypatch.setattr(
        project_files,
        "save_manifest",
        lambda *args: (_ for _ in ()).throw(OSError("simulated storage failure")),
    )
    result = client.post(
        url + "/files/import",
        json={
            "files": [
                {"path": "main.json", "content_base64": "e30=", "expected_revision": revision},
                {"path": "nested/new.txt", "content_base64": "bmV3"},
            ]
        },
    )
    assert result.status_code == 500
    assert (root / ".studio.json").read_bytes() == before and (
        root / "main.json"
    ).read_bytes() == source
    assert sorted(path.name for path in root.iterdir()) == [".studio.json", "main.json"]


@pytest.mark.parametrize(
    "paths",
    [
        {"main.json/nested.txt": b"bad"},
        {"a": b"first", "a/second": b"second"},
        {"../outside.txt": b"bad"},
        {"con.txt": b"bad"},
        {".studio.json": b"bad"},
        {"node_modules/new.js": b"bad"},
    ],
)
def test_import_rejects_unsafe_or_conflicting_paths_before_any_write(workspace, paths):
    client, url, root = workspace
    result = upload(client, url, {"safe.txt": b"safe", **paths})
    assert result.status_code in {400, 409}, result.text
    assert not (root / "safe.txt").exists()


def test_batch_limits_bad_base64_and_duplicate_paths_are_actionable(workspace, monkeypatch):
    client, url, root = workspace
    assert (
        client.post(
            url + "/files/import",
            json={"files": [{"path": "x.txt", "content_base64": "!invalid!"}]},
        ).status_code
        == 400
    )
    files = [
        {"path": "a.txt", "content_base64": "YQ=="},
        {"path": "a.txt", "content_base64": "Yg=="},
    ]
    assert client.post(url + "/files/import", json={"files": files}).status_code == 409
    assert (
        client.post(
            url + "/files/import",
            json={"files": [{"path": str(i), "content_base64": ""} for i in range(51)]},
        ).status_code
        == 422
    )
    monkeypatch.setattr(project_files, "MAX_FILE_BYTES", 4)
    response = upload(client, url, {"big.bin": b"12345"})
    assert response.status_code == 413 and "20 MiB" in response.text
    monkeypatch.setattr(project_files, "MAX_FILE_BYTES", 20)
    monkeypatch.setattr(project_files, "MAX_BATCH_BYTES", 8)
    assert upload(client, url, {"a.bin": b"1234", "b.bin": b"12345"}).status_code == 413
    assert sorted(path.name for path in root.iterdir()) == [".studio.json", "main.json"]


def test_create_empty_folder_move_entrypoint_and_preserve_its_contents(workspace):
    client, url, root = workspace
    assert client.post(url + "/folders", json={"path": "src/empty"}).status_code == 200
    assert {item["path"] for item in tree(client, url)["folders"]} == {"src", "src/empty"}
    assert client.post(url + "/folders", json={"path": "src/empty"}).status_code == 409
    source = file_info(client, url, "main.json")
    result = client.post(
        url + "/files/move",
        json={"path": "main.json", "to": "src/scene.json", "expected_revision": source["revision"]},
    )
    assert result.status_code == 200, result.text
    assert result.json()["project"]["entrypoint"] == "src/scene.json"
    directory = folder_info(client, url, "src")
    client.patch(url + "/settings", json={"trusted_native": True})
    moved = client.post(
        url + "/files/move",
        json={"path": "src", "to": "source", "expected_revision": directory["revision"]},
    )
    assert moved.status_code == 200, moved.text
    assert moved.json()["project"]["entrypoint"] == "source/scene.json"
    assert moved.json()["project"]["settings"]["trusted_native"] is False
    assert (root / "source/empty").is_dir() and not (root / "src").exists()
    assert client.get(url + "/file", params={"path": "source/scene.json"}).status_code == 200
    assert not studio.JOBS


def test_move_and_delete_require_current_revisions_and_protect_entrypoint(workspace):
    client, url, root = workspace
    assert (
        upload(
            client, url, {"assets/first.txt": b"first", "assets/second.txt": b"second"}
        ).status_code
        == 200
    )
    first = file_info(client, url, "assets/first.txt")
    folder = folder_info(client, url, "assets")
    (root / "assets/first.txt").write_bytes(b"externally changed")
    assert (
        client.post(
            url + "/files/delete",
            json={"path": first["path"], "expected_revision": first["revision"]},
        ).status_code
        == 409
    )
    assert (
        client.post(
            url + "/files/move",
            json={"path": "assets", "to": "changed", "expected_revision": folder["revision"]},
        ).status_code
        == 409
    )
    first = file_info(client, url, "assets/first.txt")
    assert (
        client.post(
            url + "/files/move",
            json={
                "path": first["path"],
                "to": "assets/second.txt",
                "expected_revision": first["revision"],
            },
        ).status_code
        == 409
    )
    main = file_info(client, url, "main.json")
    assert (
        client.post(
            url + "/files/delete", json={"path": "main.json", "expected_revision": main["revision"]}
        ).status_code
        == 409
    )
    assert (
        client.post(
            url + "/files/move",
            json={"path": "main.json", "to": "scene.png", "expected_revision": main["revision"]},
        ).status_code
        == 400
    )
    folder = folder_info(client, url, "assets")
    assert (
        client.post(
            url + "/files/move",
            json={"path": "assets", "to": "assets/nested", "expected_revision": folder["revision"]},
        ).status_code
        == 400
    )
    assert (
        client.post(
            url + "/files/delete", json={"path": "assets", "expected_revision": folder["revision"]}
        ).status_code
        == 200
    )
    assert not (root / "assets").exists() and (root / "main.json").is_file()


def test_delete_folder_containing_entrypoint_is_blocked(workspace):
    client, url, _ = workspace
    main = file_info(client, url, "main.json")
    assert (
        client.post(
            url + "/files/move",
            json={
                "path": "main.json",
                "to": "src/main.json",
                "expected_revision": main["revision"],
            },
        ).status_code
        == 200
    )
    folder = folder_info(client, url, "src")
    assert (
        client.post(
            url + "/files/delete", json={"path": "src", "expected_revision": folder["revision"]}
        ).status_code
        == 409
    )


@pytest.mark.parametrize("active", ["preparing", "running"])
def test_structural_mutations_wait_for_active_render(workspace, active):
    client, url, root = workspace
    main = file_info(client, url, "main.json")
    if active == "preparing":
        studio.PREPARING.add(root.name)
    else:
        studio.JOBS["test-job"] = {"id": "test-job", "project_id": root.name, "status": "running"}
    try:
        assert client.post(url + "/folders", json={"path": "new"}).status_code == 409
        assert upload(client, url, {"new.txt": b"new"}).status_code == 409
        assert (
            client.post(url + "/assets", params={"path": "new.txt"}, content=b"new").status_code
            == 409
        )
        assert (
            client.post(
                url + "/files/move",
                json={
                    "path": "main.json",
                    "to": "other.json",
                    "expected_revision": main["revision"],
                },
            ).status_code
            == 409
        )
        assert (
            client.post(
                url + "/files/delete",
                json={"path": "main.json", "expected_revision": main["revision"]},
            ).status_code
            == 409
        )
    finally:
        studio.PREPARING.discard(root.name)
        studio.JOBS.pop("test-job", None)


def test_symbolic_links_are_hidden_and_cannot_be_downloaded_or_mutated(workspace, tmp_path):
    client, url, root = workspace
    outside = tmp_path / "outside.txt"
    outside.write_text("outside data", encoding="utf-8")
    link = root / "alias.txt"
    try:
        os.symlink(outside, link)
    except OSError:
        pytest.skip("Creating symbolic links requires Windows developer mode or symlink privilege")
    assert "alias.txt" not in client.get(url + "/files").json()
    assert "alias.txt" not in {item["path"] for item in tree(client, url)["files"]}
    assert client.get(url + "/file-download", params={"path": "alias.txt"}).status_code == 400
    assert upload(client, url, {"alias.txt": b"overwrite"}).status_code == 400
    assert outside.read_text("utf-8") == "outside data"


def test_managed_dependency_paths_are_reserved_without_case_bypasses(workspace):
    client, url, root = workspace
    dependency = root / "NODE_MODULES" / "package.js"
    dependency.parent.mkdir()
    dependency.write_text("keep dependency content", encoding="utf-8")
    assert "NODE_MODULES/package.js" not in client.get(url + "/files").json()
    data = tree(client, url)
    assert "NODE_MODULES/package.js" not in {item["path"] for item in data["files"]}
    assert "NODE_MODULES" not in {item["path"] for item in data["folders"]}
    assert (
        client.get(url + "/file-download", params={"path": "NODE_MODULES/package.js"}).status_code
        == 400
    )
    assert upload(client, url, {"Node_Modules/new.js": b"overwrite"}).status_code == 400
    assert client.post(url + "/folders", json={"path": "Node_Modules/new"}).status_code == 400
    assert (
        client.post(
            url + "/files/delete",
            json={"path": "NODE_MODULES/package.js", "expected_revision": "0" * 64},
        ).status_code
        == 400
    )
    assert dependency.read_text("utf-8") == "keep dependency content"


@pytest.mark.parametrize(
    "path", [".", "../outside", ".studio.json", "con", "folder\\name", "/absolute"]
)
def test_folder_creation_rejects_protected_or_nonportable_paths(workspace, path):
    client, url, root = workspace
    response = client.post(url + "/folders", json={"path": path})
    assert response.status_code == 400, response.text
    assert sorted(path.name for path in root.iterdir()) == [".studio.json", "main.json"]


def test_move_and_delete_storage_failures_restore_original_tree(workspace, monkeypatch):
    client, url, root = workspace
    assert upload(client, url, {"assets/note.txt": b"keep me"}).status_code == 200
    record = file_info(client, url, "assets/note.txt")
    manifest = (root / ".studio.json").read_bytes()

    def failed_manifest(*args):
        raise OSError("Simulated storage failure")

    monkeypatch.setattr(project_files, "save_manifest", failed_manifest)
    for suffix, body in [
        (
            "move",
            {
                "path": record["path"],
                "to": "new/sub/moved.txt",
                "expected_revision": record["revision"],
            },
        ),
        ("delete", {"path": record["path"], "expected_revision": record["revision"]}),
    ]:
        response = client.post(url + "/files/" + suffix, json=body)
        assert response.status_code == 500
        assert (root / "assets/note.txt").read_bytes() == b"keep me"
        assert (root / ".studio.json").read_bytes() == manifest
        assert not (root / "new").exists() and not list(root.glob(".file-*"))


@pytest.mark.skipif(os.name != "nt", reason="Windows open-file sharing semantics")
def test_busy_windows_file_reports_conflict_without_losing_content(workspace):
    client, url, root = workspace
    assert upload(client, url, {"busy.txt": b"open in another application"}).status_code == 200
    record = file_info(client, url, "busy.txt")
    with (root / "busy.txt").open("rb"):
        response = client.post(
            url + "/files/move",
            json={"path": "busy.txt", "to": "moved.txt", "expected_revision": record["revision"]},
        )
        assert response.status_code == 409, response.text
        assert (
            client.post(
                url + "/files/delete",
                json={"path": "busy.txt", "expected_revision": record["revision"]},
            ).status_code
            == 409
        )
    assert (root / "busy.txt").read_bytes() == b"open in another application"
    assert not (root / "moved.txt").exists()


def test_empty_folders_survive_portable_export_and_import(workspace):
    client, url, _ = workspace
    assert client.post(url + "/folders", json={"path": "assets/empty"}).status_code == 200
    archive = client.get(url + "/archive")
    imported = client.post("/api/projects/import", content=archive.content)
    assert imported.status_code == 200, imported.text
    copied = studio.PROJECTS / imported.json()["id"]
    assert (copied / "assets/empty").is_dir()


@pytest.mark.parametrize(
    "content,status", [(b"\0binary", 400), (b"\xffinvalid", 400), (b"a" * 2_000_001, 413)]
)
def test_entrypoint_replacement_requires_editable_utf8_source(workspace, content, status):
    client, url, root = workspace
    original = (root / "main.json").read_bytes()
    record = file_info(client, url, "main.json")
    response = client.post(
        url + "/files/import",
        json={
            "files": [
                {
                    "path": "main.json",
                    "expected_revision": record["revision"],
                    "content_base64": base64.b64encode(content).decode("ascii"),
                },
                {"path": "new.txt", "content_base64": "bmV3"},
            ]
        },
    )
    assert response.status_code == status, response.text
    assert (root / "main.json").read_bytes() == original and not (root / "new.txt").exists()


def test_binary_file_cannot_be_selected_as_entrypoint(workspace):
    client, url, _ = workspace
    assert upload(client, url, {"binary.json": b"\0\xff"}).status_code == 200
    response = client.put(
        url + "/engine", json={"engine": "svg-example", "entrypoint": "binary.json"}
    )
    assert response.status_code == 400, response.text
