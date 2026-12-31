"""Review-approved text edits with optimistic revision checks and rollback."""

from __future__ import annotations
import os
import json
from pathlib import Path
import shutil
import uuid
import time
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, model_validator

router = APIRouter(prefix="/api/ai/projects", tags=["local-ai"])


class FileEdit(BaseModel):
    path: str = Field(min_length=1, max_length=500)
    content: str = Field(max_length=100_000)
    expected_original: str | None = Field(max_length=2_000_000)


class ApplyEdits(BaseModel):
    approved: bool = False
    expected_engine: str | None = Field(default=None, max_length=100)
    edits: list[FileEdit] = Field(min_length=1, max_length=12)

    @model_validator(mode="after")
    def bounded(self):
        if (
            sum(len(edit.content) + len(edit.expected_original or "") for edit in self.edits)
            > 2_000_000
        ):
            raise ValueError("Edit set exceeds 2,000,000 characters")
        return self


def core():
    from backend import app

    return app


def current_text(path: Path):
    if not path.exists():
        return None
    if not path.is_file() or path.stat().st_size > 2_000_000:
        raise HTTPException(400, "Only text files up to 2 MB can be edited")
    try:
        return path.read_text("utf-8")
    except UnicodeError:
        raise HTTPException(400, "AI edits require UTF-8 source files")


@router.post("/{project_id}/apply")
async def apply_edits(project_id: str, body: ApplyEdits):
    if not body.approved:
        raise HTTPException(403, "Review and approve the proposed files before applying")
    from backend.project_actions import ensure_idle

    ensure_idle(project_id)
    studio = core()
    root = studio.project_dir(project_id)
    info = studio.read_project(root)
    if body.expected_engine is not None and info.get("engine") != body.expected_engine:
        raise HTTPException(409, "The project engine changed since this proposal")
    targets, seen = [], set()
    for edit in body.edits:
        parts = edit.path.split("/")
        if (
            any(not part or part.startswith(".") or part.endswith((".", " ")) for part in parts)
            or ":" in edit.path
            or "\\" in edit.path
            or any(ord(character) < 32 for character in edit.path)
        ):
            raise HTTPException(400, "Invalid project-relative edit path")
        path = studio.safe_file(root, edit.path)
        raw = root / edit.path
        if any(part.is_symlink() for part in [raw, *raw.parents] if part.is_relative_to(root)):
            raise HTTPException(400, "AI edits cannot follow symbolic links")
        normalized = os.path.normcase(str(path))
        if normalized in seen:
            raise HTTPException(400, "Duplicate edit path")
        if any(path.is_relative_to(other) or other.is_relative_to(path) for other, _ in targets):
            raise HTTPException(400, "Edit paths cannot contain one another")
        seen.add(normalized)
        if current_text(path) != edit.expected_original:
            raise HTTPException(409, f"File changed since review: {edit.path}")
        targets.append((path, edit))
    applied = [edit.path for _, edit in targets]
    manifest = root / ".studio.json"
    info.setdefault("settings", {})["trusted_native"] = False
    info["updated"] = time.time()
    targets.append(
        (
            manifest,
            FileEdit(
                path=".studio.json",
                content=json.dumps(info, indent=2),
                expected_original=current_text(manifest),
            ),
        )
    )
    stage = root / (".ai-edits-" + uuid.uuid4().hex)
    stage.mkdir()
    committed, created_directories = [], []
    try:
        for index, (_, edit) in enumerate(targets):
            (stage / str(index)).write_text(edit.content, "utf-8")
        # No await occurs between revision validation and commit. Rollback handles
        # I/O failures; external native processes remain outside this trust boundary.
        for index, (path, edit) in enumerate(targets):
            if current_text(path) != edit.expected_original:
                raise HTTPException(409, f"File changed since review: {edit.path}")
            missing, parent = [], path.parent
            while parent != root and not parent.exists():
                missing.append(parent)
                parent = parent.parent
            path.parent.mkdir(parents=True, exist_ok=True)
            created_directories.extend(reversed(missing))
            previous = path.read_bytes() if path.exists() else None
            (stage / str(index)).replace(path)
            committed.append((path, previous))
    except Exception:
        for path, previous in reversed(committed):
            if previous is None:
                path.unlink(missing_ok=True)
            else:
                path.write_bytes(previous)
        for folder in reversed(created_directories):
            try:
                folder.rmdir()
            except OSError:
                pass
        raise
    finally:
        if stage.resolve().parent == root.resolve():
            shutil.rmtree(stage, ignore_errors=True)
    return {"applied": applied, "rendered": False, "trusted_native": False}
