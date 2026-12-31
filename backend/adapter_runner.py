"""Run a trusted Python adapter without exposing application state to its module."""

import asyncio
import importlib.util
import inspect
import json
from pathlib import Path
import sys

# Executed by absolute filename, so make the SDK importable independently of cwd.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from backend.plugin_sdk import RenderContext


async def invoke(adapter, name, *args):
    method = getattr(adapter, name, None)
    if method is None:
        return None
    value = method(*args)
    return await value if inspect.isawaitable(value) else value


async def main():
    arguments = sys.argv[1:]
    operation = None
    if arguments[:1] == ["--operation"]:
        operation = arguments[1]
        arguments = arguments[2:]
    module_path, source, output, project = map(Path, arguments[:4])
    spec = importlib.util.spec_from_file_location("studio_external_adapter", module_path)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    sys.path.insert(0, str(module_path.resolve().parent))
    spec.loader.exec_module(module)
    adapter = module.Adapter()
    context = RenderContext(
        project.resolve(),
        source.resolve(),
        output.resolve(),
        arguments[4] if len(arguments) > 4 else "default",
        json.loads(arguments[5]) if len(arguments) > 5 else {},
    )
    if operation:
        if operation not in {
            "discover",
            "health_check",
            "get_capabilities",
            "create_project",
            "validate_source",
            "prepare",
            "render",
            "cancel",
            "collect_artifacts",
            "cleanup",
        }:
            raise ValueError("Unknown adapter operation")
        result = await invoke(
            adapter,
            operation,
            *([] if operation in {"discover", "health_check", "get_capabilities"} else [context]),
        )
        print(json.dumps(result, default=str))
        return
    metadata = await invoke(adapter, "discover")
    if metadata and metadata.get("api_version", 1) != 1:
        raise ValueError("Unsupported programmable adapter API version")
    status = await invoke(adapter, "health_check")
    if status and not status.get("available", False):
        raise ValueError(status.get("detail", "Adapter is unavailable"))
    errors = await invoke(adapter, "validate_source", context)
    if errors:
        raise ValueError("; ".join(map(str, errors)))
    try:
        await invoke(adapter, "prepare", context)
        await invoke(adapter, "render", context)
        if not context.output.is_file():
            raise ValueError("Adapter did not create the declared output")
        paths = await invoke(adapter, "collect_artifacts", context)
        if paths:
            names = []
            for value in paths:
                path = Path(value).resolve()
                if path.parent != context.output.parent or not path.is_file():
                    raise ValueError("Collected artifact must be a file in the output directory")
                names.append(path.name)
            (context.output.parent / ".artifacts.json").write_text(
                json.dumps(names), encoding="utf-8"
            )
    finally:
        await invoke(adapter, "cleanup", context)


if __name__ == "__main__":
    asyncio.run(main())
