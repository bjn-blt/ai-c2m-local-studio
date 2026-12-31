"""Safe project file metadata and transactional, reviewable file operations."""

from __future__ import annotations

import base64
from contextlib import suppress
import hashlib
import json
import mimetypes
import os
from pathlib import Path
import tempfile
import time
from urllib.parse import quote
import uuid

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ValidationError

from backend.artifacts import detect_format
from backend.project_actions import core, ensure_idle

router = APIRouter(prefix="/api/projects")
MAX_FILE_BYTES = 20 * 1024 * 1024
MAX_BATCH_BYTES = 64 * 1024 * 1024
MAX_EDITOR_BYTES = 2_000_000
MAX_IMPORT_FILES = 50
MAX_TREE_FILES = 5000
PROTECTED = {"node_modules"}
BINARY_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".gif",
    ".webp",
    ".avif",
    ".ico",
    ".bmp",
    ".tif",
    ".tiff",
    ".mp4",
    ".mov",
    ".mkv",
    ".webm",
    ".mp3",
    ".wav",
    ".ogg",
    ".flac",
    ".aac",
    ".m4a",
    ".pdf",
    ".glb",
    ".blend",
    ".3mf",
    ".zip",
    ".gz",
    ".woff",
    ".woff2",
    ".ttf",
    ".otf",
}
TEXT_MIMES = {
    ".py": "text/x-python",
    ".js": "text/javascript",
    ".mjs": "text/javascript",
    ".ts": "text/typescript",
    ".tsx": "text/typescript",
    ".typ": "text/plain",
    ".scad": "text/plain",
    ".mmd": "text/plain",
    ".md": "text/markdown",
    ".json": "application/json",
    ".yaml": "text/yaml",
    ".yml": "text/yaml",
}
FILE_HEADERS = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:;",
}


def is_link(path: Path) -> bool:
    return path.is_symlink() or getattr(path, "is_junction", lambda: False)()


def safe_path(root: Path, name: str) -> Path:
    path = core().safe_file(root, name)
    if path == root.resolve() or any(part.casefold() in PROTECTED for part in Path(name).parts):
        raise HTTPException(
            400, "Choose a project file or folder outside managed dependency folders"
        )
    candidate = root
    for part in Path(name).parts:
        candidate = candidate / part
        if is_link(candidate):
            raise HTTPException(
                400, "Symbolic links and junctions are not supported by file operations"
            )
    return path


def text_content(path: Path) -> str | None:
    if path.suffix.lower() in BINARY_EXTENSIONS or path.stat().st_size > MAX_EDITOR_BYTES:
        return None
    mime, capability = detect_format(path)
    if (
        capability in {"image", "audio", "video", "document"} and mime != "image/svg+xml"
    ) or mime == "model/gltf-binary":
        return None
    try:
        content = path.read_text(encoding="utf-8")
    except UnicodeError:
        return None
    return None if "\0" in content else content


def file_revision(path: Path) -> str:
    content = text_content(path)
    if content is not None:
        return hashlib.sha256(content.encode("utf-8")).hexdigest()
    digest = hashlib.sha256()
    with path.open("rb") as source:
        while chunk := source.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def directory_revision(path: Path, file_cache: dict[Path, str] | None = None) -> str:
    digest = hashlib.sha256(b"directory\0")
    file_cache = file_cache if file_cache is not None else {}
    count = 0
    for directory, folders, files in os.walk(path, followlinks=False):
        folders.sort()
        files.sort()
        for name in folders + files:
            count += 1
            if count > MAX_TREE_FILES:
                raise HTTPException(413, "This folder exceeds the 5,000-entry file operation limit")
            child = Path(directory) / name
            digest.update(child.relative_to(path).as_posix().encode("utf-8") + b"\0")
            if is_link(child):
                digest.update(b"link\0" + str(child.lstat().st_mtime_ns).encode())
            elif child.is_file():
                if child not in file_cache:
                    file_cache[child] = file_revision(child)
                digest.update(file_cache[child].encode())
            else:
                digest.update(b"directory\0")
        folders[:] = [name for name in folders if not is_link(Path(directory) / name)]
    return digest.hexdigest()


def revision(path: Path) -> str:
    return directory_revision(path) if path.is_dir() else file_revision(path)


def file_metadata(root: Path, path: Path) -> dict:
    relative = path.relative_to(root).as_posix()
    content = text_content(path)
    mime, capability = detect_format(path)
    if mime == "application/octet-stream" and content is not None:
        mime = (
            TEXT_MIMES.get(path.suffix.lower())
            or mimetypes.guess_type(path.name)[0]
            or "text/plain"
        )
        if mime.startswith(("image/", "audio/", "video/", "model/")) or mime == "application/pdf":
            mime = "text/plain"
    url = f"/api/projects/{root.name}/file-"
    return {
        "path": relative,
        "size": path.stat().st_size,
        "kind": "text" if content is not None else "asset",
        "mime": mime,
        "extension": path.suffix.lower(),
        "revision": file_revision(path),
        "preview_capability": capability,
        "content_url": url + "content?path=" + quote(relative, safe=""),
        "download_url": url + "download?path=" + quote(relative, safe=""),
    }


def visible_files(root: Path):
    for directory, folders, files in os.walk(root, followlinks=False):
        folders[:] = sorted(
            name
            for name in folders
            if not name.startswith(".")
            and name.casefold() not in PROTECTED
            and not is_link(Path(directory) / name)
        )
        for name in sorted(files):
            file = Path(directory) / name
            if not name.startswith(".") and not is_link(file) and file.is_file():
                yield file


@router.get("/{project_id}/file-tree")
async def file_tree(project_id: str):
    root = core().project_dir(project_id)
    files = list(visible_files(root))
    if len(files) > MAX_TREE_FILES:
        raise HTTPException(413, "This project exceeds the 5,000-file explorer limit")
    records = [file_metadata(root, path) for path in files]
    file_cache = {path: item["revision"] for path, item in zip(files, records)}
    folders = []
    for directory, names, _ in os.walk(root, followlinks=False):
        names[:] = sorted(
            name
            for name in names
            if not name.startswith(".")
            and name.casefold() not in PROTECTED
            and not is_link(Path(directory) / name)
        )
        for name in names:
            path = Path(directory) / name
            folders.append(
                {
                    "path": path.relative_to(root).as_posix(),
                    "revision": directory_revision(path, file_cache),
                }
            )
    return {
        "files": records,
        "folders": folders,
        "limits": {
            "max_file_bytes": MAX_FILE_BYTES,
            "max_batch_bytes": MAX_BATCH_BYTES,
            "max_editor_bytes": MAX_EDITOR_BYTES,
            "max_import_files": MAX_IMPORT_FILES,
        },
    }


def response_file(project_id: str, name: str, *, download: bool):
    root = core().project_dir(project_id)
    path = safe_path(root, name)
    if not path.is_file():
        raise HTTPException(404, "File not found")
    mime, capability = detect_format(path)
    # HTML and unknown inputs may be fetched as text/bytes, never as executable
    # documents. Recognized media remains usable by native image/audio viewers.
    if not download and capability in {"interactive", "unknown"}:
        mime = "text/plain" if text_content(path) is not None else "application/octet-stream"
    return FileResponse(
        path,
        media_type=mime,
        filename=path.name,
        content_disposition_type="attachment" if download else "inline",
        headers=FILE_HEADERS,
    )


@router.get("/{project_id}/file-download")
async def file_download(project_id: str, path: str):
    return response_file(project_id, path, download=True)


@router.get("/{project_id}/file-content")
async def file_content(project_id: str, path: str):
    return response_file(project_id, path, download=False)


def save_manifest(root: Path, info: dict) -> None:
    temporary = root / (".studio-files-" + uuid.uuid4().hex + ".tmp")
    try:
        temporary.write_text(json.dumps(info, indent=2), encoding="utf-8")
        temporary.replace(root / ".studio.json")
    finally:
        temporary.unlink(missing_ok=True)


def changed_manifest(root: Path) -> dict:
    info = core().read_project(root)
    info["updated"] = time.time()
    info.setdefault("settings", {})["trusted_native"] = False
    return info


def check_revision(path: Path, expected: str) -> None:
    if not path.exists() or revision(path) != expected:
        raise HTTPException(
            409, "The file or folder changed. Refresh the file list before trying again."
        )


def check_tree(path: Path) -> None:
    if is_link(path):
        raise HTTPException(
            400, "Symbolic links and junctions are not supported by file operations"
        )
    if path.is_dir():
        for directory, folders, files in os.walk(path, followlinks=False):
            if any(is_link(Path(directory) / name) for name in folders + files):
                raise HTTPException(400, "The folder contains a symbolic link or junction")


def make_parents(root: Path, target: Path, created: set[Path]) -> None:
    created.update(
        parent
        for parent in target.parents
        if parent != root and parent.is_relative_to(root) and not parent.exists()
    )
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
    except (FileExistsError, NotADirectoryError) as exc:
        raise HTTPException(409, "A file conflicts with the destination folder") from exc


def cleanup_parents(created: set[Path]) -> None:
    for directory in sorted(created, key=lambda item: len(item.parts), reverse=True):
        with suppress(OSError):
            directory.rmdir()


def rename_checked(source: Path, target: Path) -> None:
    try:
        source.rename(target)
    except PermissionError as exc:
        raise HTTPException(
            409, "The file or folder is in use or cannot be changed. Close it and try again."
        ) from exc
    except (FileNotFoundError, FileExistsError, NotADirectoryError, IsADirectoryError) as exc:
        raise HTTPException(
            409, "The source or destination changed. Refresh the file list and try again."
        ) from exc


class FolderBody(BaseModel):
    path: str = Field(min_length=1, max_length=500)


@router.post("/{project_id}/folders")
async def create_folder(project_id: str, body: FolderBody):
    root = core().project_dir(project_id)
    ensure_idle(project_id)
    path = safe_path(root, body.path)
    if path.exists():
        raise HTTPException(409, "A file or folder already exists at that path")
    info = changed_manifest(root)
    created = set()
    try:
        make_parents(root, path, created)
        path.mkdir()
        created.add(path)
        save_manifest(root, info)
    except Exception:
        cleanup_parents(created)
        raise
    return {"path": path.relative_to(root).as_posix(), "project": info, "files": []}


class MoveBody(FolderBody):
    to: str = Field(min_length=1, max_length=500)
    expected_revision: str = Field(min_length=64, max_length=64)


@router.post("/{project_id}/files/move")
async def move_file(project_id: str, body: MoveBody):
    root = core().project_dir(project_id)
    ensure_idle(project_id)
    source, target = safe_path(root, body.path), safe_path(root, body.to)
    if not source.exists():
        raise HTTPException(404, "File or folder not found")
    if target == source or target.exists():
        raise HTTPException(409, "A file or folder already exists at the destination")
    if target.is_relative_to(source):
        raise HTTPException(400, "A folder cannot be moved inside itself")
    check_tree(source)
    check_revision(source, body.expected_revision)
    info = changed_manifest(root)
    entrypoint = safe_path(root, info["entrypoint"])
    if entrypoint == source or entrypoint.is_relative_to(source):
        info["entrypoint"] = (target / entrypoint.relative_to(source)).relative_to(root).as_posix()
        entry = core().plugins()[0].get(info["engine"])
        if entry and Path(info["entrypoint"]).suffix.lower() not in (
            getattr(entry[0], "input_extensions", []) or [entry[0].input_extension]
        ):
            raise HTTPException(
                400, "The entrypoint must keep a source extension supported by its engine"
            )
    created = set()
    moved = False
    try:
        make_parents(root, target, created)
        rename_checked(source, target)
        moved = True
        save_manifest(root, info)
    except Exception:
        if moved:
            target.rename(source)
        cleanup_parents(created)
        raise
    paths = list(visible_files(target)) if target.is_dir() else [target]
    return {
        "path": body.path,
        "to": target.relative_to(root).as_posix(),
        "project": info,
        "files": [file_metadata(root, path) for path in paths],
    }


class DeleteBody(FolderBody):
    expected_revision: str = Field(min_length=64, max_length=64)


@router.post("/{project_id}/files/delete")
async def delete_file(project_id: str, body: DeleteBody):
    root = core().project_dir(project_id)
    ensure_idle(project_id)
    path = safe_path(root, body.path)
    if not path.exists():
        raise HTTPException(404, "File or folder not found")
    info = changed_manifest(root)
    entrypoint = safe_path(root, info["entrypoint"])
    if entrypoint == path or entrypoint.is_relative_to(path):
        raise HTTPException(
            409, "Choose a different entrypoint before deleting this file or folder"
        )
    check_tree(path)
    check_revision(path, body.expected_revision)
    # Keep an undo copy until the manifest write succeeds; it is never exposed
    # in the file explorer and is removed before returning success.
    with tempfile.TemporaryDirectory(prefix=".file-delete-", dir=root) as staging:
        backup = Path(staging) / "removed"
        rename_checked(path, backup)
        try:
            save_manifest(root, info)
        except Exception:
            backup.rename(path)
            raise
    return {"path": body.path, "deleted": True, "project": info, "files": []}


class ImportFile(FolderBody):
    content_base64: str = Field(max_length=(MAX_FILE_BYTES + 2) // 3 * 4)
    expected_revision: str | None = Field(default=None, min_length=64, max_length=64)


class ImportBody(BaseModel):
    files: list[ImportFile] = Field(min_length=1, max_length=MAX_IMPORT_FILES)


def import_files(root: Path, items: list[tuple[str, bytes, str | None]]) -> dict:
    if not 1 <= len(items) <= MAX_IMPORT_FILES:
        raise HTTPException(413, "An import can contain at most 64 MiB across 50 files")
    info = changed_manifest(root)
    entrypoint = safe_path(root, info["entrypoint"])
    targets, planned, total = [], set(), 0
    for name, content, expected in items:
        target = safe_path(root, name)
        if target == entrypoint:
            entry = core().plugins()[0].get(info["engine"])
            if entry and target.suffix.lower() not in (
                getattr(entry[0], "input_extensions", []) or [entry[0].input_extension]
            ):
                raise HTTPException(
                    400, "The entrypoint must use a source extension supported by its engine"
                )
            if len(content) > MAX_EDITOR_BYTES:
                raise HTTPException(413, "Entrypoint source must fit the 2 MB editor limit")
            try:
                if b"\0" in content:
                    raise UnicodeError()
                content.decode("utf-8")
            except UnicodeError as exc:
                raise HTTPException(
                    400, "Entrypoint replacements must be UTF-8 source text without NUL characters"
                ) from exc
        if target in planned:
            raise HTTPException(409, "The import contains duplicate destination paths")
        planned.add(target)
        if len(content) > MAX_FILE_BYTES:
            raise HTTPException(413, "Each imported file must be at most 20 MiB")
        total += len(content)
        if total > MAX_BATCH_BYTES:
            raise HTTPException(413, "An import can contain at most 64 MiB across 50 files")
        if target.exists():
            if not target.is_file() or expected is None:
                raise HTTPException(
                    409, "A destination exists. Review it and explicitly choose Replace or Skip."
                )
            check_revision(target, expected)
        elif expected is not None:
            raise HTTPException(
                409, "A replacement file no longer exists. Refresh before importing."
            )
        targets.append((target, content, expected))
    if any(
        parent in planned or (parent.exists() and not parent.is_dir())
        for target in planned
        for parent in target.parents
        if parent != root and parent.is_relative_to(root)
    ):
        raise HTTPException(409, "The import contains conflicting file and folder paths")
    created_directories, installed, backups = set(), [], []
    with tempfile.TemporaryDirectory(prefix=".file-import-", dir=root) as staging:
        staging = Path(staging)
        for index, (_, content, _) in enumerate(targets):
            (staging / f"new-{index}").write_bytes(content)
        try:
            for index, (target, _, expected) in enumerate(targets):
                if expected is not None:
                    check_revision(target, expected)
                elif target.exists():
                    raise HTTPException(
                        409, "A destination was created during import. Refresh before trying again."
                    )
                make_parents(root, target, created_directories)
                if target.exists():
                    backup = staging / f"old-{index}"
                    rename_checked(target, backup)
                    backups.append((backup, target))
                rename_checked(staging / f"new-{index}", target)
                installed.append(target)
            save_manifest(root, info)
        except Exception:
            for target in reversed(installed):
                target.unlink(missing_ok=True)
            for backup, target in reversed(backups):
                backup.rename(target)
            cleanup_parents(created_directories)
            raise
    return {"project": info, "files": [file_metadata(root, target) for target, _, _ in targets]}


@router.post("/{project_id}/files/import")
async def batch_import(project_id: str, request: Request):
    root = core().project_dir(project_id)
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > (MAX_BATCH_BYTES + 2) // 3 * 4 + 128 * 1024:
            raise HTTPException(413, "An import can contain at most 64 MiB across 50 files")
    ensure_idle(project_id)
    try:
        body = ImportBody.model_validate_json(data)
    except ValidationError as exc:
        # Do not echo megabytes of base64 content in a validation response.
        raise HTTPException(
            422, "Choose 1–50 files, each at most 20 MiB, with valid destination paths"
        ) from exc
    items = []
    for item in body.files:
        try:
            content = base64.b64decode(item.content_base64, validate=True)
        except ValueError as exc:
            raise HTTPException(400, "Imported file data is not valid base64") from exc
        items.append((item.path, content, item.expected_revision))
    return import_files(root, items)
