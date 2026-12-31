"""Optional Docker CLI containment. Never pulls images or mounts host secrets."""

from pathlib import Path
import shutil
import subprocess


def docker_health(image: str) -> dict:
    binary = shutil.which("docker")
    if not binary:
        return {"available": False, "detail": "Docker CLI is not installed"}
    try:
        result = subprocess.run(
            [binary, "image", "inspect", image], capture_output=True, timeout=5, shell=False
        )
        return {
            "available": result.returncode == 0,
            "detail": "Local image ready"
            if result.returncode == 0
            else "Start Docker and build or explicitly pull the configured image",
        }
    except (OSError, subprocess.TimeoutExpired) as error:
        return {"available": False, "detail": str(error)}


def docker_command(
    config,
    project: Path,
    output: Path,
    plugin: Path,
    entrypoint: str,
    mode: str,
    job_id: str,
    hints: dict,
):
    binary = shutil.which("docker")
    if not binary:
        raise ValueError("Docker CLI is not installed")
    # --mount uses commas as separators; refuse ambiguous host paths.
    if any("," in str(path) for path in (project, output.parent, plugin)):
        raise ValueError("Docker mount paths cannot contain commas")
    variables = {
        "input": "/project/" + entrypoint,
        "output": "/output/" + output.name,
        "project_dir": "/project",
        "plugin_dir": "/plugin",
        "mode": mode,
    }
    name = "studio-" + job_id
    memory = max(128, min(hints.get("memory_mb", 1024), 32768))
    args = [
        "run",
        "--rm",
        "--pull=never",
        "--name",
        name,
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=128",
        f"--memory={memory}m",
        "--cpus=2",
        "--tmpfs",
        "/tmp:rw,noexec,nosuid,size=256m",
    ]
    for source, target, readonly in [
        (project, "/project", True),
        (output.parent, "/output", False),
        (plugin, "/plugin", True),
        (project, "/output/.work", True),
    ]:
        args += [
            "--mount",
            f"type=bind,source={source.resolve()},target={target}"
            + (",readonly" if readonly else ""),
        ]
    args += [
        "--workdir",
        "/project",
        "--env",
        f"STUDIO_RENDER_MODE={mode}",
        "--entrypoint",
        config.executable,
        config.image,
    ]
    args += [part.format_map(variables) for part in config.args]
    return binary, args, name


async def remove_container(name: str):
    import asyncio

    binary = shutil.which("docker")
    if not binary:
        return
    process = None
    try:
        process = await asyncio.create_subprocess_exec(
            binary,
            "rm",
            "--force",
            name,
            stdout=asyncio.subprocess.DEVNULL,
            stderr=asyncio.subprocess.DEVNULL,
        )
        await asyncio.wait_for(process.wait(), 8)
    except (OSError, asyncio.TimeoutError):
        if process and process.returncode is None:
            process.kill()
            await process.wait()
