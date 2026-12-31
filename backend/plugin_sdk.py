"""Version 1 programmable engine SDK. Plugins execute only in a child process."""

from __future__ import annotations
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol, runtime_checkable

API_VERSION = 1


@dataclass(frozen=True)
class RenderContext:
    project_dir: Path
    input: Path
    output: Path
    mode: str = "default"
    settings: dict[str, Any] = field(default_factory=dict)


@runtime_checkable
class EngineAdapter(Protocol):
    """render is required. Other lifecycle operations are optional hooks."""

    def render(self, context: RenderContext) -> None: ...


class BaseAdapter:
    def discover(self) -> dict:
        return {"api_version": API_VERSION}

    def health_check(self) -> dict:
        return {"available": True}

    def get_capabilities(self) -> dict:
        return {}

    def create_project(self, context: RenderContext) -> None:
        pass

    def validate_source(self, context: RenderContext) -> list[str]:
        return []

    def prepare(self, context: RenderContext) -> None:
        pass

    def cancel(self, context: RenderContext) -> None:
        pass

    def collect_artifacts(self, context: RenderContext) -> list[Path]:
        return [context.output]

    def cleanup(self, context: RenderContext) -> None:
        pass

    def render(self, context: RenderContext) -> None:
        raise NotImplementedError
