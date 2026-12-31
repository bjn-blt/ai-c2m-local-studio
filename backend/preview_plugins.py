"""Isolated, self-contained HTML viewers for formats added by third parties."""

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, ConfigDict
from typing import Literal

router = APIRouter(prefix="/api/preview-plugins")


class PreviewManifest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    api_version: Literal[1]
    id: str = Field(pattern=r"^[a-z][a-z0-9-]{1,40}$")
    name: str = Field(max_length=100)
    mime_types: list[str] = Field(default_factory=list, max_length=30)
    extensions: list[str] = Field(default_factory=list, max_length=30)
    file: str


def discover():
    from backend import app as studio

    entries = {}
    errors = []
    for directory in studio.PLUGIN_DIRS:
        if not directory.is_dir():
            continue
        for manifest in directory.glob("*/preview.json"):
            try:
                if manifest.stat().st_size > 100000:
                    raise ValueError("Preview manifest too large")
                value = PreviewManifest.model_validate_json(manifest.read_text(encoding="utf-8"))
                if value.id in entries:
                    raise ValueError("Duplicate preview plugin ID")
                source = studio.safe_file(manifest.parent, value.file)
                if (
                    not source.is_file()
                    or source.suffix != ".html"
                    or source.stat().st_size > 2 * 1024 * 1024
                ):
                    raise ValueError("Viewer must be self-contained HTML up to 2 MiB")
                entries[value.id] = (value, source)
            except (OSError, ValueError, HTTPException) as error:
                errors.append({"path": str(manifest), "error": str(error)})
    return entries, errors


@router.get("")
async def list_viewers():
    entries, errors = discover()
    return {
        "viewers": [
            {**value.model_dump(exclude={"file"}), "url": f"/api/preview-plugins/{value.id}"}
            for value, _ in entries.values()
        ],
        "errors": errors,
    }


@router.get("/{plugin_id}")
async def viewer(plugin_id: str):
    entry = discover()[0].get(plugin_id)
    if not entry:
        raise HTTPException(404, "Preview plugin not found")
    return FileResponse(
        entry[1],
        media_type="text/html",
        headers={
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; sandbox allow-scripts",
        },
    )
