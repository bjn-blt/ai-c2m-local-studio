"""Project operations kept separate from the render engine registry."""

from __future__ import annotations

import json
import shutil
import uuid
import time
import io
import zipfile
from contextlib import suppress
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

router = APIRouter(prefix="/api/projects")
MAX_UPLOAD = 20 * 1024 * 1024


def core():
    from backend import app

    return app


def ensure_idle(project_id: str):
    if project_id in core().PREPARING or any(
        job["project_id"] == project_id
        and (
            job["status"] in {"queued", "running"}
            or (job.get("task") is not None and not job["task"].done())
        )
        for job in core().JOBS.values()
    ):
        raise HTTPException(409, "Stop the active render before changing this project")


class NameBody(BaseModel):
    name: str = Field(min_length=1, max_length=100)


@router.get("/{project_id}")
async def open_project(project_id: str):
    studio = core()
    root = studio.project_dir(project_id)
    value = studio.read_project(root)
    value["last_opened"] = time.time()
    (root / ".studio.json").write_text(json.dumps(value, indent=2), encoding="utf-8")
    return value


class EngineBody(BaseModel):
    engine: str
    entrypoint: str
    create_template: bool = False


@router.put("/{project_id}/engine")
async def change_engine(project_id: str, body: EngineBody):
    studio = core()
    root = studio.project_dir(project_id)
    ensure_idle(project_id)
    entry = studio.plugins()[0].get(body.engine)
    if not entry:
        raise HTTPException(400, "Engine not registered")
    plugin, folder = entry
    path = studio.safe_file(root, body.entrypoint)
    if path.suffix.lower() not in (
        getattr(plugin, "input_extensions", []) or [plugin.input_extension]
    ):
        raise HTTPException(
            400, "Choose an entrypoint with a source extension supported by this engine"
        )
    info = studio.read_project(root)
    files = []
    if body.create_template:
        if path.exists():
            raise HTTPException(409, "Template would overwrite an existing file")
        destinations = {path}
        for destination, source in plugin.template_files.items():
            target = studio.safe_file(root, destination)
            original = studio.safe_file(folder, source)
            if (
                target in destinations
                or not original.is_file()
                or original.stat().st_size > MAX_UPLOAD
                or (target.exists() and not target.is_file())
            ):
                raise HTTPException(400, "Invalid or oversized plugin template file")
            destinations.add(target)
            if not target.exists():
                files.append((original, target))
        if any(
            parent in destinations or (parent.exists() and not parent.is_dir())
            for target in destinations
            for parent in target.parents
            if parent != root and parent.is_relative_to(root)
        ):
            raise HTTPException(400, "Plugin template contains conflicting file paths")
    elif not path.is_file():
        raise HTTPException(400, "Select an existing entrypoint or create a new template")
    if not body.create_template:
        from backend.project_files import text_content

        if text_content(path) is None:
            raise HTTPException(400, "Choose a UTF-8 source file within the 2 MB editor limit")
    info.update(engine=body.engine, entrypoint=body.entrypoint, updated=time.time(), settings={})
    created_files, created_directories = [], set()
    manifest_temp = root / (".studio-" + uuid.uuid4().hex + ".tmp")
    try:
        if body.create_template:
            for source, target in [(None, path), *files]:
                created_directories.update(
                    parent
                    for parent in target.parents
                    if parent != root and parent.is_relative_to(root) and not parent.exists()
                )
                target.parent.mkdir(parents=True, exist_ok=True)
                with target.open("xb") as output:
                    created_files.append(target)
                    if source is None:
                        output.write(plugin.template.encode("utf-8"))
                    else:
                        with source.open("rb") as original:
                            shutil.copyfileobj(original, output)
        manifest_temp.write_text(json.dumps(info, indent=2), encoding="utf-8")
        manifest_temp.replace(root / ".studio.json")
    except Exception as exc:
        for created in reversed(created_files):
            created.unlink(missing_ok=True)
        for directory in sorted(
            created_directories, key=lambda item: len(item.parts), reverse=True
        ):
            with suppress(OSError):
                directory.rmdir()
        if isinstance(exc, (FileExistsError, NotADirectoryError, IsADirectoryError)):
            raise HTTPException(
                409, "Template conflicts with an existing file or directory"
            ) from exc
        raise
    finally:
        manifest_temp.unlink(missing_ok=True)
    return info


class ProjectSettings(BaseModel):
    trusted_native: bool | None = None
    format: str | None = None
    mode: str | None = None


@router.patch("/{project_id}/settings")
async def update_settings(project_id: str, body: ProjectSettings):
    root = core().project_dir(project_id)
    info = core().read_project(root)
    info.setdefault("settings", {}).update(body.model_dump(exclude_none=True))
    if body.trusted_native is False:
        info["updated"] = time.time()
    (root / ".studio.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    return info


@router.get("/{project_id}/archive")
async def export_project(project_id: str):
    studio = core()
    root = studio.project_dir(project_id)
    info = studio.read_project(root)
    memory = io.BytesIO()
    with zipfile.ZipFile(memory, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        archive.writestr(".studio.json", json.dumps({**info, "settings": {}}, indent=2))
        for file in root.rglob("*"):
            relative = file.relative_to(root)
            if any(part.startswith(".") or part == "node_modules" for part in relative.parts):
                continue
            if (
                file.is_dir()
                and not file.is_symlink()
                and not getattr(file, "is_junction", lambda: False)()
                and file.resolve().is_relative_to(root.resolve())
            ):
                archive.writestr(relative.as_posix() + "/", b"")
            if (
                file.is_file()
                and not file.is_symlink()
                and file.resolve().is_relative_to(root.resolve())
            ):
                archive.write(file, relative.as_posix())
    return StreamingResponse(
        iter([memory.getvalue()]),
        media_type="application/zip",
        headers={"Content-Disposition": 'attachment; filename="studio-project.zip"'},
    )


@router.post("/import")
async def import_project(request: Request):
    studio = core()
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > 128 * 1024 * 1024:
            raise HTTPException(413, "Project archive exceeds 128 MiB")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
        entries = archive.infolist()
        if len(entries) > 2000 or sum(item.file_size for item in entries) > 256 * 1024 * 1024:
            raise ValueError("Archive is too large")
        manifests = [
            i
            for i in entries
            if Path(i.filename).name in {".studio.json", "studio.json", "project.json"}
        ]
        if len(manifests) != 1:
            raise ValueError("Include one portable project manifest")
        manifest_entry = manifests[0]
        prefix = str(Path(manifest_entry.filename).parent).replace("\\", "/")
        prefix = "" if prefix == "." else prefix + "/"
        value = json.loads(archive.read(manifest_entry))
        if not isinstance(value, dict):
            raise ValueError("Project manifest must be a JSON object")
        if not isinstance(value.get("engine"), str) or value["engine"] not in studio.plugins()[0]:
            raise ValueError("Project engine is not registered")
        if not isinstance(value.get("entrypoint"), str):
            raise ValueError("Project entrypoint must be a file path")
        name = value.get("name", "Imported project")
        if not isinstance(name, str) or len(name) > 100:
            raise ValueError("Project name must be text of at most 100 characters")
        name = name_or_error(name)
        new_id = uuid.uuid4().hex
        target = studio.PROJECTS / new_id
        files = []
        directories = set()
        destinations = set()
        for item in entries:
            if item is manifest_entry:
                continue
            if item.is_dir() and prefix.startswith(item.filename.rstrip("/") + "/"):
                continue
            if not item.filename.startswith(prefix):
                raise ValueError("Archive contains unrelated files")
            relative = item.filename[len(prefix) :].rstrip("/")
            if item.external_attr >> 16 & 0o170000 == 0o120000:
                raise ValueError("Symbolic links are not allowed")
            path = studio.safe_file(target, relative)
            if item.is_dir():
                directories.add(path)
                continue
            if path in destinations:
                raise ValueError("Archive contains duplicate file paths")
            destinations.add(path)
            files.append((item, path))
        if directories & destinations or any(
            parent in destinations for path in destinations | directories for parent in path.parents
        ):
            raise ValueError("Archive contains conflicting file and directory paths")
        entrypoint = studio.safe_file(target, value["entrypoint"])
        if entrypoint not in destinations:
            raise ValueError("Entrypoint is missing")
        target.mkdir(parents=True)
        try:
            for directory in sorted(directories, key=lambda path: len(path.parts)):
                directory.mkdir(parents=True, exist_ok=True)
            for item, path in files:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(archive.read(item))
            info = {
                "version": 1,
                "id": new_id,
                "name": name,
                "engine": value["engine"],
                "entrypoint": value["entrypoint"],
                "created": time.time(),
                "updated": time.time(),
                "settings": {},
            }
            (target / ".studio.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
        except Exception:
            shutil.rmtree(target)
            raise
        return info
    except (ValueError, KeyError, zipfile.BadZipFile, NotImplementedError, RuntimeError) as exc:
        raise HTTPException(400, str(exc))


def name_or_error(name: str):
    name = name.strip()
    if not name:
        raise HTTPException(400, "Name cannot be blank")
    return name


@router.patch("/{project_id}")
async def rename(project_id: str, body: NameBody):
    studio = core()
    root = studio.project_dir(project_id)
    info = studio.read_project(root)
    info["name"] = name_or_error(body.name)
    (root / ".studio.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    return info


@router.post("/{project_id}/duplicate")
async def duplicate(project_id: str, body: NameBody):
    studio = core()
    root = studio.project_dir(project_id)
    info = studio.read_project(root)
    ensure_idle(project_id)
    # Symlinked project trees may escape the workspace, so do not follow them.
    for entry in root.rglob("*"):
        if entry.is_symlink():
            raise HTTPException(400, "Projects containing symbolic links cannot be duplicated")
    new_id = uuid.uuid4().hex
    target = studio.PROJECTS / new_id
    try:
        shutil.copytree(root, target, ignore=shutil.ignore_patterns(".renders"))
        info.update(id=new_id, name=name_or_error(body.name))
        (target / ".studio.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
    except Exception:
        if target.exists():
            shutil.rmtree(target)
        raise
    return info


@router.delete("/{project_id}")
async def delete(project_id: str):
    studio = core()
    root = studio.project_dir(project_id)
    ensure_idle(project_id)
    if root.is_symlink() or not root.resolve().is_relative_to(studio.PROJECTS.resolve()):
        raise HTTPException(400, "Invalid project directory")
    shutil.rmtree(root)
    return {"deleted": True}


@router.post("/{project_id}/assets")
async def import_asset(project_id: str, request: Request, path: str):
    studio = core()
    root = studio.project_dir(project_id)
    file = studio.safe_file(root, path)
    if file.exists():
        raise HTTPException(409, "A file with that name already exists")
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_UPLOAD:
            raise HTTPException(413, "File exceeds the 20 MiB import limit")
    from backend.project_files import import_files

    ensure_idle(project_id)
    import_files(root, [(path, bytes(data), None)])
    return {"path": path, "size": len(data)}
