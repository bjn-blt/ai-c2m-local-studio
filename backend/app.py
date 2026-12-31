"""Local API. Rendering executes trusted code and is not a sandbox."""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import time
import uuid
from contextlib import asynccontextmanager, suppress
from typing import Literal
from urllib.parse import urlsplit

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field, model_validator
from backend.artifacts import detect_format
from backend.runtime import (
    data_directory,
    hidden_process_options,
    node_executable,
    resource_directory,
)

ROOT = resource_directory()
DATA = data_directory(ROOT)
PROJECTS = DATA / "projects"
PLUGIN_DIRS = [
    ROOT / "engines",
    ROOT / "plugins",
    DATA / "plugins",
    Path.home() / ".ai-c2m-studio" / "plugins",
    *[
        Path(p).expanduser()
        for p in os.environ.get("STUDIO_PLUGIN_DIRS", "").split(os.pathsep)
        if p
    ],
]
JOBS: dict[str, dict] = {}
PROCESSES: dict[str, asyncio.subprocess.Process] = {}
PROCESS_JOBS = {}
PREPARING: set[str] = set()
SEMAPHORE = asyncio.Semaphore(1)
RENDER_LOCK = asyncio.Lock()
ID = re.compile(r"^[a-f0-9]{32}$")
MIMES = {
    ".svg": "image/svg+xml",
    ".pdf": "application/pdf",
    ".stl": "model/stl",
    ".glb": "model/gltf-binary",
    ".gltf": "model/gltf+json",
    ".obj": "model/obj",
    ".html": "text/html",
    ".wav": "audio/wav",
}


@asynccontextmanager
async def lifespan(_app: FastAPI):
    global SEMAPHORE, RENDER_LOCK
    PROJECTS.mkdir(parents=True, exist_ok=True)
    SEMAPHORE = asyncio.Semaphore(1)
    RENDER_LOCK = asyncio.Lock()
    JOBS.clear()
    PREPARING.clear()
    load_jobs()
    yield
    active = [
        job for job in JOBS.values() if job.get("task") is not None and not job["task"].done()
    ]
    for job in active:
        if job["status"] in {"queued", "running"}:
            await cancel_job(job)
    tasks = [job["task"] for job in active if "task" in job]
    if tasks:
        await asyncio.gather(*tasks, return_exceptions=True)


app = FastAPI(lifespan=lifespan)
from backend.ai import router as ai_router
from backend.project_actions import router as project_actions_router

app.include_router(ai_router)
app.include_router(project_actions_router)
from backend.project_files import router as project_files_router

app.include_router(project_files_router)
from backend.plugin_management import router as plugin_management_router

app.include_router(plugin_management_router)
from backend.ai_edits import router as ai_edits_router

app.include_router(ai_edits_router)
from backend.preview_plugins import router as preview_plugins_router

app.include_router(preview_plugins_router)


@app.middleware("http")
async def local_only(request: Request, call_next):
    authority = request.headers.get("host", "").lower()
    host = authority.split(":")[0]
    origin = request.headers.get("origin")
    if host not in {"127.0.0.1", "localhost"} and not (
        host == "testserver" and request.client and request.client.host == "testclient"
    ):
        return __import__("fastapi").responses.JSONResponse(
            {"detail": "Invalid host"}, status_code=403
        )
    parsed = urlsplit(origin) if origin else None
    if parsed and (parsed.scheme != "http" or parsed.netloc.lower() != authority):
        return __import__("fastapi").responses.JSONResponse(
            {"detail": "Invalid origin"}, status_code=403
        )
    if (
        request.method not in {"GET", "HEAD", "OPTIONS"}
        and request.headers.get("x-studio-request") != "1"
    ):
        return __import__("fastapi").responses.JSONResponse(
            {"detail": "Missing request header"}, status_code=403
        )
    return await call_next(request)


@app.get("/api/health")
async def app_health():
    result = {"status": "ok", "version": "0.1.0", "privacy": "local"}
    if instance := os.environ.get("STUDIO_DESKTOP_INSTANCE"):
        result["instance"] = instance
    return result


class ProgrammableAdapter(BaseModel):
    runtime: Literal["python", "node"]
    file: str


class DockerConfiguration(BaseModel):
    model_config = ConfigDict(extra="forbid")
    image: str = Field(pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._/:@-]{0,255}$")
    executable: str = Field(min_length=1, max_length=200)
    args: list[str] = Field(max_length=100)


class Plugin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    api_version: Literal[1]
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{1,40}$")
    name: str = Field(min_length=1, max_length=100)
    version: str
    license: str
    language: str
    input_extension: str = Field(pattern=r"^\.[a-z0-9]{1,10}$")
    input_extensions: list[str] = Field(default_factory=list, max_length=20)
    asset_extensions: list[str] = Field(default_factory=list, max_length=100)
    file_guidance: str = Field(default="", max_length=4000)
    output_extension: str = Field(pattern=r"^\.[a-z0-9]{1,10}$")
    output_mime: str
    executable: str = "{python}"
    args: list[str] = Field(default_factory=list, max_length=100)
    cleanup_args: list[str] = Field(default_factory=list, max_length=30)
    adapter: ProgrammableAdapter | None = None
    docker: DockerConfiguration | None = None
    dependency_probe: list[str] = Field(default_factory=list, max_length=30)
    dependency_version_file: str | None = None
    output_formats: dict[str, str] = Field(default_factory=dict, max_length=20)
    modes: list[str] = Field(default_factory=lambda: ["default"], max_length=10)
    required_environment: list[str] = Field(default_factory=list, max_length=20)
    environment: dict[str, str] = Field(default_factory=dict, max_length=20)
    working_directory: Literal["project", "output"] = "project"
    permissions: list[Literal["native-execution", "project-files", "network"]] = Field(
        default_factory=lambda: ["native-execution"]
    )
    resource_hints: dict[str, int] = Field(default_factory=dict)
    live_preview: bool = False
    api_guidance: str = Field(default="", max_length=20000)
    required_paths: list[str] = Field(default_factory=list, max_length=20)
    required_executables: list[str] = Field(default_factory=list, max_length=20)
    template_files: dict[str, str] = Field(default_factory=dict, max_length=50)
    timeout_seconds: int = Field(default=30, ge=1, le=600)
    installation: str
    template: str = Field(max_length=100000)

    @model_validator(mode="after")
    def file_types(self):
        for extension in [*self.input_extensions, *self.asset_extensions]:
            if not re.fullmatch(r"\.[a-z0-9]{1,10}", extension):
                raise ValueError("File extensions must use lowercase .extension notation")
        self.input_extensions = list(dict.fromkeys([self.input_extension, *self.input_extensions]))
        self.asset_extensions = list(dict.fromkeys(self.asset_extensions))
        return self


def plugins():
    found, errors = {}, []
    for folder in PLUGIN_DIRS:
        if not folder.exists():
            continue
        for file in sorted(folder.glob("*/plugin.json")):
            try:
                if file.stat().st_size > 1024 * 1024:
                    raise ValueError("Plugin manifest exceeds 1 MiB")
                plugin = Plugin.model_validate_json(file.read_text(encoding="utf-8"))
                if plugin.id in found:
                    raise ValueError("Duplicate plugin id")
                found[plugin.id] = (plugin, file.parent.resolve())
            except Exception as exc:
                errors.append({"path": str(file), "error": str(exc)})
    return found, errors


def executable(plugin: Plugin):
    if plugin.adapter:
        return sys.executable if plugin.adapter.runtime == "python" else node_executable()
    if plugin.executable == "node":
        return node_executable()
    return sys.executable if plugin.executable == "{python}" else shutil.which(plugin.executable)


HEALTH_CACHE = {}


def plugin_enabled(engine_id: str):
    from backend.plugin_management import settings

    return engine_id not in settings().get("disabled_plugins", [])


def health(plugin: Plugin, folder: Path, allow_probe: bool = False):
    result = {"available": False, "version": None, "detail": ""}
    if not executable(plugin):
        return {**result, "detail": f"Executable not found: {plugin.executable}"}
    try:
        if not all(
            Path(path.format_map({"plugin_dir": str(folder)})).is_file()
            for path in plugin.required_paths
        ):
            return {**result, "detail": "Required library files are missing"}
        if not all(
            re.fullmatch(r"[A-Za-z0-9_.+\-]+", exe) and shutil.which(exe)
            for exe in plugin.required_executables
        ):
            return {**result, "detail": "Required executable is not on PATH"}
        if not all(os.environ.get(key) for key in plugin.required_environment):
            return {**result, "detail": "Required environment variables are missing"}
        if plugin.adapter and not safe_file(folder, plugin.adapter.file).is_file():
            return {**result, "detail": "Adapter file is missing"}
        if plugin.dependency_probe and (folder.is_relative_to(ROOT / "engines") or allow_probe):
            key = (
                str(folder),
                plugin.model_dump_json(),
                *[
                    os.environ.get(name)
                    for name in [
                        "PATH",
                        "STUDIO_NODE",
                        "STUDIO_MANIM_PYTHON",
                        "STUDIO_MANIM_BIN",
                        "STUDIO_BLENDER_BIN",
                        "STUDIO_FFMPEG_BIN",
                        "STUDIO_TYPST_BIN",
                        "STUDIO_TYPST_PYTHON",
                        "STUDIO_MERMAID_BIN",
                        "STUDIO_CHROMIUM_BIN",
                    ]
                ],
            )
            cached = HEALTH_CACHE.get(key)
            if cached and time.monotonic() - cached[0] < 30:
                return cached[1]
            args = [
                part.format_map({"python": sys.executable, "plugin_dir": str(folder)})
                for part in plugin.dependency_probe
            ]
            process = subprocess.run(
                args,
                stdin=subprocess.DEVNULL,
                capture_output=True,
                text=True,
                timeout=8,
                shell=False,
                **hidden_process_options(),
            )
            lines = process.stdout.strip().splitlines()
            if not lines:
                raise ValueError("Empty dependency probe response")
            value = json.loads(lines[-1])
            if not isinstance(value, dict) or not isinstance(value.get("available"), bool):
                raise ValueError("Dependency probe must return an object with an available boolean")
            result = {
                "available": bool(value.get("available")) and process.returncode == 0,
                "version": str(value["version"])[:200]
                if value.get("version") is not None
                else None,
                "detail": str(value.get("detail", ""))[:2000],
            }
            HEALTH_CACHE[key] = (time.monotonic(), result)
            return result
        version = None
        if plugin.dependency_version_file:
            version_file = Path(
                plugin.dependency_version_file.format_map({"plugin_dir": str(folder)})
            )
            metadata = json.loads(version_file.read_text(encoding="utf-8"))
            if not isinstance(metadata, dict):
                raise ValueError("Version metadata must be a JSON object")
            version = (
                str(metadata["version"])[:200] if metadata.get("version") is not None else None
            )
        return {
            "available": True,
            "version": version,
            "detail": "Dependencies found"
            if not plugin.dependency_probe
            else "Dependency probe requires explicit approval",
        }
    except (KeyError, ValueError):
        return {**result, "detail": "Invalid dependency configuration or probe response"}
    except (OSError, subprocess.TimeoutExpired, HTTPException) as exc:
        return {**result, "detail": str(exc)[:2000]}


def available(plugin: Plugin, folder: Path):
    return health(plugin, folder)["available"]


@app.get("/api/engines")
async def engines():
    entries, errors = plugins()

    async def entry(p, folder):
        status = await asyncio.to_thread(health, p, folder)
        from backend.isolation import docker_health

        isolation = await asyncio.to_thread(docker_health, p.docker.image) if p.docker else None
        return {
            **p.model_dump(exclude={"template"}),
            **status,
            "docker_status": isolation,
            "adapter_version": p.version,
            "enabled": plugin_enabled(p.id),
            "kind": "built-in" if folder.is_relative_to(ROOT / "engines") else "custom",
            "managed_registration": folder.parent == (DATA / "plugins").resolve(),
            "trust": "native execution",
            "formats": p.output_formats or {p.output_extension: p.output_mime},
        }

    return {
        "engines": await asyncio.gather(*(entry(p, folder) for p, folder in entries.values())),
        "errors": errors,
    }


def project_dir(project_id: str) -> Path:
    if not ID.fullmatch(project_id):
        raise HTTPException(400, "Invalid project ID")
    path = PROJECTS / project_id
    if path.is_symlink() or not path.is_dir() or path.resolve().parent != PROJECTS.resolve():
        raise HTTPException(404, "Project not found")
    return path


def safe_file(root: Path, name: str) -> Path:
    if (
        not name
        or len(name) > 500
        or any(ord(c) < 32 or c in '\\:*?"<>|' for c in name)
        or name.startswith("/")
    ):
        raise HTTPException(400, "Invalid file path")
    path = (root / name).resolve()
    if not path.is_relative_to(root.resolve()) or any(
        part.startswith(".") for part in Path(name).parts
    ):
        raise HTTPException(400, "Invalid file path")
    for part in Path(name).parts:
        if part.rstrip(" .") != part or part.split(".")[0].upper() in {
            "CON",
            "PRN",
            "AUX",
            "NUL",
            *[f"COM{i}" for i in range(1, 10)],
            *[f"LPT{i}" for i in range(1, 10)],
        }:
            raise HTTPException(400, "Filename is not portable")
    return path


def read_project(path: Path):
    manifest = path / ".studio.json"
    if manifest.is_symlink() or not manifest.resolve().is_relative_to(path.resolve()):
        raise HTTPException(400, "Invalid project manifest")
    try:
        value = json.loads(manifest.read_text(encoding="utf-8"))
        if (
            not isinstance(value, dict)
            or not all(
                isinstance(value.get(key), str) for key in ("id", "name", "engine", "entrypoint")
            )
            or value["id"] != path.name
            or not isinstance(value.get("settings", {}), dict)
        ):
            raise ValueError("Invalid project fields")
        return value
    except (ValueError, OSError) as error:
        raise HTTPException(400, "Invalid project manifest") from error


def public_job(job):
    return {k: v for k, v in job.items() if k != "task" and not k.startswith("_")}


def persist_job(job):
    """Write metadata atomically, so a crash cannot leave a half-written record."""
    root = project_dir(job["project_id"])
    folder = root / ".renders" / job["id"]
    if not folder.resolve().is_relative_to(root.resolve()):
        raise HTTPException(400, "Invalid render directory")
    folder.mkdir(parents=True, exist_ok=True)
    temp = folder / ".job.json.tmp"
    temp.write_text(json.dumps(public_job(job)), encoding="utf-8")
    temp.replace(folder / ".job.json")


def load_jobs():
    """Recover terminal records and mark work interrupted by a server exit."""
    for record in PROJECTS.glob("*/.renders/*/.job.json"):
        try:
            project_id, job_id = record.parents[2].name, record.parent.name
            if not ID.fullmatch(project_id) or not ID.fullmatch(job_id):
                continue
            root = project_dir(project_id)
            if not record.resolve().is_relative_to(root.resolve()):
                continue
            job = json.loads(record.read_text(encoding="utf-8"))
            if (
                job.get("id") != job_id
                or job.get("project_id") != project_id
                or job.get("status")
                not in {"queued", "running", "succeeded", "failed", "cancelled"}
            ):
                continue
            if (
                not isinstance(job.get("created"), (int, float))
                or not isinstance(job.get("log"), str)
                or "artifact" not in job
            ):
                continue
            artifact = job["artifact"]
            if artifact is not None and (
                not isinstance(artifact, dict)
                or not isinstance(artifact.get("name"), str)
                or not isinstance(artifact.get("mime"), str)
            ):
                continue
            if job["status"] in {"queued", "running"}:
                job["status"] = "failed"
                job["log"] = str(job.get("log", "")) + "\nRender interrupted by server shutdown."
                job["artifact"] = None
                persist_job(job)
            JOBS[job_id] = job
        except (OSError, ValueError, TypeError, AttributeError, HTTPException):
            continue


class CreateProject(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    engine: str


@app.get("/api/projects")
async def list_projects():
    result = []
    for p in PROJECTS.glob("*/.studio.json"):
        try:
            root = project_dir(p.parent.name)
            if p.is_symlink() or not p.resolve().is_relative_to(root.resolve()):
                continue
            result.append(read_project(root))
        except (ValueError, OSError, HTTPException):
            continue
    return result


@app.post("/api/projects")
async def create_project(body: CreateProject):
    if not body.name.strip():
        raise HTTPException(400, "Name cannot be blank")
    entries, _ = plugins()
    if body.engine not in entries:
        raise HTTPException(400, "Engine not registered")
    plugin, folder = entries[body.engine]
    project_id = uuid.uuid4().hex
    root = PROJECTS / project_id
    entrypoint = "main" + plugin.input_extension
    files = []
    destinations = set()
    for dest, src in plugin.template_files.items():
        source = safe_file(folder, src)
        target = safe_file(root, dest)
        if (
            target == (root / entrypoint).resolve()
            or target in destinations
            or not source.is_file()
            or source.stat().st_size > 20 * 1024 * 1024
        ):
            raise HTTPException(400, "Invalid or oversized plugin template file")
        destinations.add(target)
        files.append((source, target))
    planned_files = destinations | {(root / entrypoint).resolve()}
    if any(parent in planned_files for target in planned_files for parent in target.parents):
        raise HTTPException(400, "Plugin template contains conflicting file paths")
    root.mkdir(parents=True)
    info = {
        "version": 1,
        "id": project_id,
        "name": body.name.strip(),
        "engine": body.engine,
        "entrypoint": entrypoint,
        "created": time.time(),
        "updated": time.time(),
        "settings": {},
    }
    try:
        (root / ".studio.json").write_text(json.dumps(info, indent=2), encoding="utf-8")
        (root / entrypoint).write_text(plugin.template, encoding="utf-8")
        for source, target in files:
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, target)
    except Exception:
        shutil.rmtree(root)
        raise
    return info


@app.get("/api/projects/{project_id}/files")
async def list_files(project_id: str):
    root = project_dir(project_id)
    from backend.project_files import visible_files

    return [p.relative_to(root).as_posix() for p in visible_files(root)]


@app.get("/api/projects/{project_id}/file")
async def get_file(project_id: str, path: str):
    file = safe_file(project_dir(project_id), path)
    if not file.is_file():
        raise HTTPException(404, "File not found")
    if file.stat().st_size > 2_000_000:
        raise HTTPException(413, "File too large for editor")
    try:
        content = file.read_text(encoding="utf-8")
        return {"content": content, "revision": hashlib.sha256(content.encode()).hexdigest()}
    except UnicodeError:
        raise HTTPException(400, "File is not UTF-8 text")


class FileBody(BaseModel):
    path: str
    content: str = Field(max_length=2_000_000)
    revision: str | None = None


@app.put("/api/projects/{project_id}/file")
async def save_file(project_id: str, body: FileBody):
    file = safe_file(project_dir(project_id), body.path)
    conflict = "File changed outside the editor. Reopen it before saving."
    if file.exists() and not file.is_file():
        raise HTTPException(409, "A directory conflicts with that file path")
    if body.revision is not None:
        try:
            current = hashlib.sha256(file.read_text(encoding="utf-8").encode()).hexdigest()
        except (FileNotFoundError, IsADirectoryError, NotADirectoryError, UnicodeError) as exc:
            raise HTTPException(409, conflict) from exc
        if current != body.revision:
            raise HTTPException(409, conflict)
    temp = file.with_name("." + file.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        file.parent.mkdir(parents=True, exist_ok=True)
        temp.write_text(body.content, encoding="utf-8")
        temp.replace(file)
    except (FileExistsError, IsADirectoryError, NotADirectoryError) as exc:
        raise HTTPException(409, "A file or directory conflicts with that path") from exc
    finally:
        with suppress(FileNotFoundError, NotADirectoryError):
            temp.unlink()
    return {"saved": True, "revision": hashlib.sha256(body.content.encode()).hexdigest()}


class RenderRequest(BaseModel):
    approved_native_execution: bool = False
    format: str | None = None
    mode: str = "default"
    force: bool = False
    isolation: Literal["native", "docker"] = "native"


def project_fingerprint(root: Path, plugin: Plugin, mode: str, target: Path):
    """Copy and hash the exact same bytes; live edits cannot poison the cache."""
    digest = hashlib.sha256((plugin.model_dump_json() + mode).encode())
    for directory, dirs, names in os.walk(root):
        dirs[:] = sorted(
            name for name in dirs if not name.startswith(".") and name != "node_modules"
        )
        for name in sorted(names):
            if name.startswith("."):
                continue
            file = Path(directory) / name
            relative = file.relative_to(root)
            if file.is_symlink():
                raise HTTPException(400, "Render projects must not contain symbolic links")
            if not file.resolve().is_relative_to(root.resolve()):
                raise HTTPException(400, "Invalid project asset")
            destination = target / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            content_digest = hashlib.sha256()
            with file.open("rb") as source, destination.open("wb") as copied:
                while chunk := source.read(1024 * 1024):
                    copied.write(chunk)
                    content_digest.update(chunk)
            digest.update(relative.as_posix().encode() + b"\0" + content_digest.digest())
    return digest.hexdigest()


@app.post("/api/projects/{project_id}/render")
async def render(project_id: str, body: RenderRequest):
    if not body.approved_native_execution:
        raise HTTPException(403, "Native execution must be approved")
    root = project_dir(project_id)
    info = read_project(root)
    entries, _ = plugins()
    if info["engine"] not in entries:
        raise HTTPException(400, "Engine is not registered")
    plugin, folder = entries[info["engine"]]
    if not plugin_enabled(plugin.id):
        raise HTTPException(400, "Engine is disabled in settings")
    formats = plugin.output_formats or {plugin.output_extension: plugin.output_mime}
    extension = body.format or plugin.output_extension
    if extension not in formats or not re.fullmatch(r"\.[a-z0-9]{1,10}", extension):
        raise HTTPException(400, "Unsupported output format")
    if body.mode not in plugin.modes:
        raise HTTPException(400, "Unsupported rendering mode")
    plugin = plugin.model_copy(
        update={"output_extension": extension, "output_mime": formats[extension]}
    )
    binary = executable(plugin)
    if body.isolation == "docker":
        if not plugin.docker:
            raise HTTPException(400, "This plugin has no Docker configuration")
        from backend.isolation import docker_health

        docker_status = await asyncio.to_thread(docker_health, plugin.docker.image)
        if not docker_status["available"]:
            raise HTTPException(400, docker_status["detail"])
    elif not binary or not await asyncio.to_thread(available, plugin, folder):
        raise HTTPException(400, "Dependency unavailable: " + plugin.installation)
    source = safe_file(root, info["entrypoint"])
    if source.suffix.lower() not in plugin.input_extensions:
        raise HTTPException(400, "The entrypoint file type is not supported by this engine")
    if not source.is_file():
        raise HTTPException(400, "Entrypoint does not exist")
    job_id = uuid.uuid4().hex
    output_dir = root / ".renders" / job_id
    if not output_dir.resolve().is_relative_to(root.resolve()):
        raise HTTPException(400, "Invalid render directory")
    fingerprint_settings = (
        info["entrypoint"]
        + ":"
        + body.mode
        + ":"
        + body.isolation
        + ":"
        + json.dumps(
            {
                key: value
                for key, value in info.get("settings", {}).items()
                if key != "trusted_native"
            },
            sort_keys=True,
        )
    )
    output = output_dir / ("output" + plugin.output_extension)
    work = output_dir / ".work"
    variables = {
        "input": str(work / info["entrypoint"]),
        "output": str(output),
        "project_dir": str(work),
        "plugin_dir": str(folder),
        "mode": body.mode,
    }
    try:
        if plugin.adapter:
            adapter_file = safe_file(folder, plugin.adapter.file)
            runner = ROOT / (
                "backend/adapter_runner.py"
                if plugin.adapter.runtime == "python"
                else "scripts/adapter-runner.mjs"
            )
            render_settings = {
                key: value
                for key, value in info.get("settings", {}).items()
                if key != "trusted_native"
            }
            args = [
                str(runner),
                str(adapter_file),
                variables["input"],
                str(output),
                str(work),
                body.mode,
                json.dumps(render_settings),
            ]
        else:
            args = [a.format_map(variables) for a in plugin.args]
    except (KeyError, ValueError) as exc:
        raise HTTPException(400, f"Invalid plugin argument template: {exc}")
    container = None
    if body.isolation == "docker":
        from backend.isolation import docker_command

        try:
            binary, args, container = docker_command(
                plugin.docker,
                work,
                output,
                folder,
                info["entrypoint"],
                body.mode,
                job_id,
                plugin.resource_hints,
            )
        except (ValueError, KeyError) as error:
            raise HTTPException(400, str(error))
    async with RENDER_LOCK:
        for previous in list(JOBS.values()):
            if previous["project_id"] == project_id and previous["status"] in {"queued", "running"}:
                await cancel_job(previous)
        if read_project(root).get("updated") != info.get("updated"):
            raise HTTPException(
                409, "Project changed while preparing this run. Review the source and run again."
            )
        PREPARING.add(project_id)
        try:
            output_dir.mkdir(parents=True)
            fingerprint = await asyncio.to_thread(
                project_fingerprint, root, plugin, fingerprint_settings, work
            )
            if read_project(root).get("updated") != info.get("updated"):
                raise HTTPException(
                    409,
                    "Project changed while preparing this run. Review the source and run again.",
                )
            if not body.force:
                for previous in reversed(list(JOBS.values())):
                    if (
                        previous["project_id"] == project_id
                        and previous.get("fingerprint") == fingerprint
                        and previous["status"] == "succeeded"
                        and previous.get("artifact")
                    ):
                        previous_output = (
                            root / ".renders" / previous["id"] / previous["artifact"]["name"]
                        )
                        if previous_output.is_file():
                            await asyncio.to_thread(shutil.rmtree, output_dir, True)
                            return {"id": previous["id"], "cached": True}
        except BaseException:
            await asyncio.to_thread(shutil.rmtree, output_dir, True)
            raise
        finally:
            PREPARING.discard(project_id)
        job = {
            "id": job_id,
            "project_id": project_id,
            "engine": plugin.id,
            "mode": body.mode,
            "isolation": body.isolation,
            "fingerprint": fingerprint,
            "status": "queued",
            "log": "",
            "artifact": None,
            "artifacts": [],
            "created": time.time(),
        }
        JOBS[job_id] = job
        job["_variables"] = variables
        job["_container"] = container
        persist_job(job)
        job["task"] = asyncio.create_task(
            run_job(
                job,
                binary,
                args,
                output_dir if plugin.working_directory == "output" else work,
                output,
                plugin,
            )
        )
    return {"id": job_id}


@app.get("/api/projects/{project_id}/jobs")
async def project_jobs(project_id: str):
    project_dir(project_id)
    return sorted(
        (public_job(job) for job in JOBS.values() if job["project_id"] == project_id),
        key=lambda job: job["created"],
        reverse=True,
    )


async def terminate(job_id: str):
    process = PROCESSES.get(job_id)
    if not process:
        return
    if os.name == "nt":
        job = PROCESS_JOBS.pop(job_id, None)
        if job:
            job.close()
        elif process.returncode is None:
            killer = await asyncio.create_subprocess_exec(
                "taskkill",
                "/PID",
                str(process.pid),
                "/T",
                "/F",
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
                **hidden_process_options(),
            )
            await killer.wait()
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
    await process.wait()


async def run_job(job, binary, args, root, output, plugin):
    try:
        async with SEMAPHORE:
            if job["status"] == "cancelled":
                return
            job["status"] = "running"
            persist_job(job)
            environment = {
                **os.environ,
                **plugin.environment,
                "STUDIO_RENDER_MODE": job.get("mode", "default"),
                "STUDIO_PROJECT_ROOT": job.get("_variables", {}).get("project_dir", str(root)),
            }
            process = await asyncio.create_subprocess_exec(
                binary,
                *args,
                cwd=root,
                env=environment,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
                start_new_session=os.name != "nt",
                **hidden_process_options(),
            )
            PROCESSES[job["id"]] = process
            if os.name == "nt":
                try:
                    from backend.processes import WindowsJob

                    PROCESS_JOBS[job["id"]] = WindowsJob(
                        process.pid, plugin.resource_hints.get("memory_mb")
                    )
                    job["process_control"] = "windows-job-object"
                except OSError:
                    job["process_control"] = "windows-taskkill-fallback"
            else:
                job["process_control"] = "posix-process-group"
            if job["status"] == "cancelled":
                await terminate(job["id"])
                return
            try:

                async def read_output():
                    while chunk := await process.stdout.read(4096):
                        job["log"] = (job["log"] + chunk.decode("utf-8", errors="replace"))[
                            -100000:
                        ]
                        persist_job(job)
                    await process.wait()

                await asyncio.wait_for(read_output(), plugin.timeout_seconds)
            except asyncio.TimeoutError:
                await terminate(job["id"])
                if job["status"] != "cancelled":
                    job["log"] += "\nRender timed out."
                    job["status"] = "failed"
                return
            if job["status"] == "cancelled":
                return
            if process.returncode != 0 or not output.is_file():
                job["status"] = "failed"
                job["log"] += (
                    f"\nProcess exited with code {process.returncode}; expected output: {output.name}"
                )
                return
            if output.is_symlink() or output.resolve().parent != output.parent.resolve():
                raise ValueError("Primary artifact must be a regular file in its output directory")
            mime, capability = await asyncio.to_thread(detect_format, output, plugin.output_mime)
            job["artifact"] = {
                "id": job["id"],
                "name": output.name,
                "mime": mime,
                "declared_mime": plugin.output_mime,
                "preview_capability": capability,
                "extension": output.suffix,
                "size": output.stat().st_size,
                "created": time.time(),
                "engine": plugin.id,
                "url": f"/api/artifacts/{job['id']}",
            }
            job["artifacts"] = [job["artifact"]]
            collected = output.parent / ".artifacts.json"
            if collected.is_file():
                if collected.stat().st_size > 32768:
                    raise ValueError("Artifact list exceeds 32 KiB")
                names = json.loads(collected.read_text(encoding="utf-8"))
                if not isinstance(names, list) or len(names) > 100:
                    raise ValueError("Invalid artifact list")
                seen = {output.name}
                for name in names:
                    if (
                        not isinstance(name, str)
                        or name.startswith(".")
                        or Path(name).name != name
                        or "/" in name
                        or "\\" in name
                    ):
                        raise ValueError("Invalid collected artifact path")
                    if name in seen:
                        continue
                    seen.add(name)
                    path = output.parent / name
                    if (
                        path.is_symlink()
                        or not path.is_file()
                        or path.resolve().parent != output.parent.resolve()
                    ):
                        raise ValueError("Collected artifact is outside its output directory")
                    detected, viewer = await asyncio.to_thread(detect_format, path)
                    artifact_id = uuid.uuid4().hex
                    job["artifacts"].append(
                        {
                            "id": artifact_id,
                            "job_id": job["id"],
                            "name": name,
                            "mime": detected,
                            "preview_capability": viewer,
                            "extension": path.suffix,
                            "size": path.stat().st_size,
                            "created": time.time(),
                            "engine": plugin.id,
                            "url": f"/api/artifacts/{job['id']}/{artifact_id}",
                        }
                    )
            job["status"] = "succeeded"
    except asyncio.CancelledError:
        job["status"] = "cancelled"
        await terminate(job["id"])
    except Exception as exc:
        job["status"] = "failed"
        job["artifact"] = None
        job["artifacts"] = []
        job["log"] += "\n" + str(exc)
    finally:
        final_status = job["status"]
        if final_status in {"succeeded", "failed"}:
            job["status"] = "running"
        if job.get("_container"):
            from backend.isolation import remove_container

            await remove_container(job["_container"])
        windows_job = PROCESS_JOBS.pop(job["id"], None)
        if windows_job:
            windows_job.close()
        finished_process = PROCESSES.pop(job["id"], None)
        if finished_process and finished_process.returncode is not None:
            await finished_process.communicate()
        if plugin.cleanup_args and job.get("isolation") != "docker":
            variables = job.get(
                "_variables",
                {
                    "output": str(output),
                    "input": str(root / "main"),
                    "project_dir": str(root),
                    "plugin_dir": str(root),
                },
            )
            cleanup = None
            try:
                cleanup = await asyncio.create_subprocess_exec(
                    binary,
                    *[a.format_map(variables) for a in plugin.cleanup_args],
                    cwd=output.parent,
                    stdin=asyncio.subprocess.DEVNULL,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.STDOUT,
                    **hidden_process_options(),
                )
                cleanup_output, _ = await asyncio.wait_for(cleanup.communicate(), 5)
                if cleanup.returncode:
                    job["log"] += (
                        "\nCleanup warning: " + cleanup_output.decode(errors="replace")[-2000:]
                    )
            except (OSError, ValueError, KeyError, asyncio.TimeoutError):
                if cleanup and cleanup.returncode is None:
                    cleanup.kill()
                    await cleanup.wait()
                job["log"] += "\nTemporary-file cleanup could not complete."
        if (output.parent / ".work").exists():
            await asyncio.to_thread(shutil.rmtree, output.parent / ".work", True)
        if job["status"] != "cancelled":
            job["status"] = final_status
        persist_job(job)


async def cancel_job(job):
    if job["status"] not in {"queued", "running"}:
        return
    was_queued = job["status"] == "queued"
    job["status"] = "cancelled"
    persist_job(job)
    if was_queued and "task" in job:
        job["task"].cancel()
    else:
        await terminate(job["id"])
    task = job.get("task")
    if task is not None and task is not asyncio.current_task():
        await asyncio.gather(task, return_exceptions=True)
    if was_queued:
        work = project_dir(job["project_id"]) / ".renders" / job["id"] / ".work"
        if work.is_dir():
            await asyncio.to_thread(shutil.rmtree, work, True)


@app.get("/api/jobs/{job_id}")
async def job_status(job_id: str):
    if job_id not in JOBS:
        raise HTTPException(404, "Job not found")
    return public_job(JOBS[job_id])


@app.get("/api/jobs/{job_id}/events")
async def job_events(job_id: str):
    if job_id not in JOBS:
        raise HTTPException(404, "Job not found")

    async def events():
        previous = ""
        while True:
            job = JOBS[job_id]
            current = json.dumps(public_job(job))
            if current != previous:
                yield f"data: {current}\n\n"
                previous = current
            if job["status"] in {"succeeded", "failed", "cancelled"}:
                break
            await asyncio.sleep(0.3)

    return StreamingResponse(
        events(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )


@app.post("/api/jobs/{job_id}/cancel")
async def cancel(job_id: str):
    job = JOBS.get(job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    await cancel_job(job)
    return public_job(job)


class RuntimeErrorBody(BaseModel):
    message: str = Field(max_length=2000)


@app.post("/api/jobs/{job_id}/preview-error")
async def preview_error(job_id: str, body: RuntimeErrorBody):
    job = JOBS.get(job_id)
    if not job or not job.get("artifact"):
        raise HTTPException(404, "Rendered job not found")
    job["preview_error"] = body.message
    persist_job(job)
    return public_job(job)


@app.post("/api/jobs/{job_id}/exports")
async def save_export(job_id: str, request: Request, name: str):
    job = JOBS.get(job_id)
    if not job or job["status"] != "succeeded":
        raise HTTPException(404, "Successful render not found")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.\- ]{0,99}", name) or name.startswith("."):
        raise HTTPException(400, "Invalid export filename")
    root = project_dir(job["project_id"])
    folder = root / ".renders" / job_id
    if not folder.resolve().is_relative_to(root.resolve()):
        raise HTTPException(400, "Invalid export directory")
    export_id = uuid.uuid4().hex
    path = folder / (export_id + "-" + name)
    size = 0
    try:
        with path.open("xb") as output:
            async for chunk in request.stream():
                size += len(chunk)
                if size > 64 * 1024 * 1024:
                    raise HTTPException(413, "Export exceeds 64 MiB")
                output.write(chunk)
        mime, capability = await asyncio.to_thread(detect_format, path)
        if capability not in {"image", "audio", "video", "document", "model"}:
            raise HTTPException(400, "Export has no recognized media signature")
    except Exception:
        path.unlink(missing_ok=True)
        raise
    value = {
        "id": export_id,
        "job_id": job_id,
        "name": name,
        "file": path.name,
        "mime": mime,
        "preview_capability": capability,
        "extension": Path(name).suffix,
        "size": size,
        "created": time.time(),
        "engine": job.get("engine", job["artifact"]["engine"]),
        "url": f"/api/artifacts/{job_id}/{export_id}",
    }
    job.setdefault("artifacts", [job["artifact"]]).append(value)
    persist_job(job)
    return value


@app.get("/api/artifacts/{job_id}/{export_id}")
async def exported_artifact(job_id: str, export_id: str, download: bool = False):
    return await artifact(job_id, download, export_id)


@app.get("/api/artifacts/{job_id}")
async def artifact(job_id: str, download: bool = False, export_id: str | None = None):
    job = JOBS.get(job_id)
    if not job or not job["artifact"]:
        raise HTTPException(404, "Artifact not found")
    a = (
        job["artifact"]
        if export_id is None
        else next((a for a in job.get("artifacts", []) if a["id"] == export_id), None)
    )
    if not a:
        raise HTTPException(404, "Artifact not found")
    if (
        not ID.fullmatch(job_id)
        or not isinstance(a, dict)
        or not isinstance(a.get("name"), str)
        or Path(a["name"]).name != a["name"]
    ):
        raise HTTPException(404, "Artifact not found")
    root = project_dir(job["project_id"])
    directory = root / ".renders" / job_id
    stored = a.get("file", a["name"])
    if Path(stored).name != stored:
        raise HTTPException(404, "Artifact not found")
    path = directory / stored
    if (
        not path.is_file()
        or not path.resolve().is_relative_to(directory.resolve())
        or not directory.resolve().is_relative_to(root.resolve())
    ):
        raise HTTPException(404, "Artifact not found")
    # Interactive artifacts run in an opaque, sandboxed origin with network access blocked.
    policy = "default-src 'none'; sandbox"
    if a["mime"] == "text/html":
        policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:; connect-src data: blob:; form-action 'none'; sandbox allow-scripts allow-downloads"
    return FileResponse(
        path,
        media_type=a["mime"],
        filename=a["name"] if download else None,
        headers={"X-Content-Type-Options": "nosniff", "Content-Security-Policy": policy},
    )


@app.get("/{requested:path}")
async def studio_frontend(requested: str):
    if requested == "api" or requested.startswith("api/"):
        raise HTTPException(404, "API route not found")
    dist = ROOT / "dist"
    file = (dist / (requested or "index.html")).resolve()
    if not file.is_relative_to(dist.resolve()) or any(
        part.startswith(".") for part in Path(requested).parts
    ):
        raise HTTPException(404, "Not found")
    if not file.is_file():
        if Path(requested).suffix:
            raise HTTPException(404, "Not found")
        file = dist / "index.html"
    if not file.is_file():
        raise HTTPException(503, "Build the frontend with npm run build first")
    # Module scripts (including the PDF worker) need a JavaScript MIME type.
    # Windows registry associations can otherwise override Python's defaults.
    javascript = file.suffix.lower() in {".js", ".mjs"}
    return FileResponse(
        file,
        media_type="text/javascript" if javascript else None,
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'",
        },
    )
