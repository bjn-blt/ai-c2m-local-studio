import json
from pathlib import Path
import uuid
import httpx
import pytest
from fastapi import FastAPI
from backend import ai_edits
from backend import app as studio


@pytest.fixture
def edit_project(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    monkeypatch.setattr(studio, "JOBS", {})
    project_id = uuid.uuid4().hex
    root = studio.PROJECTS / project_id
    root.mkdir(parents=True)
    (root / "main.js").write_text("original", "utf-8")
    (root / ".studio.json").write_text(
        json.dumps(
            {
                "id": project_id,
                "name": "AI edits",
                "engine": "p5",
                "entrypoint": "main.js",
                "settings": {"trusted_native": True},
            }
        ),
        "utf-8",
    )
    application = FastAPI()
    application.include_router(ai_edits.router)
    return project_id, root, application


@pytest.mark.asyncio
async def test_approved_multi_file_edits_commit_without_execution(edit_project):
    project_id, root, application = edit_project
    edits = [
        {"path": "main.js", "content": "reviewed", "expected_original": "original"},
        {"path": "lib/notes.js", "content": "export const notes = [];", "expected_original": None},
    ]
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        assert (
            await session.post(f"/api/ai/projects/{project_id}/apply", json={"edits": edits})
        ).status_code == 403
        assert (root / "main.js").read_text() == "original"
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply", json={"approved": True, "edits": edits}
        )
    assert response.status_code == 200, response.text
    assert response.json()["rendered"] is False
    assert (root / "main.js").read_text() == "reviewed"
    assert (root / "lib/notes.js").read_text() == "export const notes = [];"
    assert studio.read_project(root)["settings"]["trusted_native"] is False
    assert not studio.JOBS
    assert not list(root.glob(".ai-edits-*"))


@pytest.mark.asyncio
async def test_revision_conflict_preserves_every_file(edit_project):
    project_id, root, application = edit_project
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply",
            json={
                "approved": True,
                "edits": [
                    {"path": "new.js", "content": "must not be written", "expected_original": None},
                    {
                        "path": "main.js",
                        "content": "stale",
                        "expected_original": "outdated original",
                    },
                ],
            },
        )
    assert response.status_code == 409
    assert (root / "main.js").read_text() == "original"
    assert not (root / "new.js").exists()
    assert studio.read_project(root)["settings"]["trusted_native"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "path",
    [
        "../outside.js",
        "/outside.js",
        ".studio.json",
        "nested/.secret",
        "main.js:stream",
        "nested\\main.js",
        "folder/../main.js",
    ],
)
async def test_ai_edits_reject_unsafe_paths(edit_project, path):
    project_id, root, application = edit_project
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply",
            json={
                "approved": True,
                "edits": [{"path": path, "content": "bad", "expected_original": None}],
            },
        )
    assert response.status_code == 400, response.text
    assert (root / "main.js").read_text() == "original"


@pytest.mark.asyncio
async def test_failed_commit_rolls_back_bytes_and_new_directories(edit_project, monkeypatch):
    project_id, root, application = edit_project
    original_manifest = (root / ".studio.json").read_bytes()
    original_replace = Path.replace

    def fail_second_replace(path, target):
        if Path(target).name == "second.js":
            raise OSError("Simulated filesystem failure")
        return original_replace(path, target)

    monkeypatch.setattr(Path, "replace", fail_second_replace)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application, raise_app_exceptions=False),
        base_url="http://test",
    ) as session:
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply",
            json={
                "approved": True,
                "edits": [
                    {
                        "path": "main.js",
                        "content": "replace first",
                        "expected_original": "original",
                    },
                    {
                        "path": "new/folder/second.js",
                        "content": "fails second",
                        "expected_original": None,
                    },
                ],
            },
        )
    assert response.status_code == 500
    assert (root / "main.js").read_bytes() == b"original"
    assert (root / ".studio.json").read_bytes() == original_manifest
    assert not (root / "new").exists()
    assert not list(root.glob(".ai-edits-*"))


@pytest.mark.asyncio
async def test_duplicate_edits_and_active_render_are_rejected(edit_project, monkeypatch):
    project_id, root, application = edit_project
    edit = {"path": "main.js", "content": "new", "expected_original": "original"}
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply", json={"approved": True, "edits": [edit, edit]}
        )
        assert response.status_code == 400
        monkeypatch.setattr(
            studio, "JOBS", {"active": {"project_id": project_id, "status": "running"}}
        )
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply", json={"approved": True, "edits": [edit]}
        )
        assert response.status_code == 409
    assert (root / "main.js").read_text() == "original"


@pytest.mark.asyncio
async def test_changed_engine_invalidates_proposal(edit_project):
    project_id, root, application = edit_project
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            f"/api/ai/projects/{project_id}/apply",
            json={
                "approved": True,
                "expected_engine": "tone",
                "edits": [{"path": "main.js", "content": "new", "expected_original": "original"}],
            },
        )
    assert response.status_code == 409
    assert (root / "main.js").read_text() == "original"
