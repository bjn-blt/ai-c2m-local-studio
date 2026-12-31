"""Local plugin registrations and reversible enable/disable settings."""

import asyncio
import json
import shutil
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

router = APIRouter(prefix="/api")


def core():
    from backend import app

    return app


def settings():
    try:
        value = json.loads((core().DATA / "settings.json").read_text(encoding="utf-8"))
        if not isinstance(value, dict):
            return {}
        disabled = value.get("disabled_plugins", [])
        value["disabled_plugins"] = (
            [item for item in disabled if isinstance(item, str)]
            if isinstance(disabled, list)
            else []
        )
        return value
    except (OSError, ValueError):
        return {}


def save_settings(value):
    core().DATA.mkdir(parents=True, exist_ok=True)
    path = core().DATA / "settings.json"
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(value, indent=2), encoding="utf-8")
    temp.replace(path)


class Enabled(BaseModel):
    enabled: bool


@router.patch("/plugins/{engine_id}")
async def enable(engine_id: str, body: Enabled):
    if engine_id not in core().plugins()[0]:
        raise HTTPException(404, "Plugin not registered")
    value = settings()
    disabled = set(value.get("disabled_plugins", []))
    disabled.discard(engine_id) if body.enabled else disabled.add(engine_id)
    value["disabled_plugins"] = sorted(disabled)
    save_settings(value)
    return {"enabled": body.enabled}


class Registration(BaseModel):
    manifest: dict


@router.post("/plugins")
async def register(body: Registration):
    studio = core()
    try:
        plugin = studio.Plugin.model_validate(body.manifest)
    except ValueError as exc:
        raise HTTPException(400, str(exc))
    if plugin.id in studio.plugins()[0]:
        raise HTTPException(409, "Plugin ID already registered")
    serialized = plugin.model_dump_json(indent=2)
    if len(serialized.encode("utf-8")) > 1024 * 1024:
        raise HTTPException(400, "Plugin manifest exceeds 1 MiB")
    folder = studio.safe_file(studio.DATA / "plugins", plugin.id)
    try:
        folder.mkdir(parents=True, exist_ok=False)
    except FileExistsError as exc:
        raise HTTPException(409, "Plugin registration folder already exists") from exc
    try:
        (folder / "plugin.json").write_text(serialized, encoding="utf-8")
    except Exception:
        shutil.rmtree(folder)
        raise
    if folder.parent not in studio.PLUGIN_DIRS:
        studio.PLUGIN_DIRS.append(folder.parent)
    return {"id": plugin.id}


@router.delete("/plugins/{engine_id}")
async def remove(engine_id: str):
    studio = core()
    entry = studio.plugins()[0].get(engine_id)
    if not entry:
        raise HTTPException(404, "Plugin not registered")
    if any(
        job.get("engine") == engine_id
        and (
            job["status"] in {"running", "queued"}
            or (job.get("task") is not None and not job["task"].done())
        )
        for job in studio.JOBS.values()
    ):
        raise HTTPException(409, "Stop renders using this engine before removing its registration")
    if any(
        studio.read_project(studio.project_dir(project_id))["engine"] == engine_id
        for project_id in studio.PREPARING
    ):
        raise HTTPException(409, "Wait for render preparation before removing its engine")
    _, folder = entry
    # Only app-managed registrations may be removed; source plugins remain user files.
    if folder.parent != (studio.DATA / "plugins").resolve():
        raise HTTPException(400, "Only app-managed registrations can be removed here")
    shutil.rmtree(folder)
    return {"removed": True}


class Probe(BaseModel):
    approved_native_execution: bool = False


@router.post("/plugins/{engine_id}/health")
async def probe(engine_id: str, body: Probe):
    if not body.approved_native_execution:
        raise HTTPException(403, "Approve running this dependency probe first")
    entry = core().plugins()[0].get(engine_id)
    if not entry:
        raise HTTPException(404, "Plugin not registered")
    core().HEALTH_CACHE.clear()
    return await asyncio.to_thread(core().health, *entry, True)
