"""Docker command contracts plus an explicitly selected, optional real test."""

import json
import os
from pathlib import Path
from types import SimpleNamespace
import subprocess
import time

import pytest
from fastapi.testclient import TestClient

import backend.app as studio
import backend.isolation as isolation


def configuration(**changes):
    return studio.DockerConfiguration.model_validate(
        {
            "image": "local/studio-test:1",
            "executable": "python",
            "args": ["/plugin/render.py", "{input}", "{output}", "{mode}"],
            **changes,
        }
    )


def test_docker_command_has_restricted_mounts_and_resource_limits(tmp_path, monkeypatch):
    monkeypatch.setattr(
        isolation.shutil, "which", lambda name: "docker.exe" if name == "docker" else None
    )
    project = tmp_path / "project with spaces" / ".work"
    output = project.parent / "output.svg"
    plugin = tmp_path / "plugin with spaces"
    binary, args, name = isolation.docker_command(
        configuration(),
        project,
        output,
        plugin,
        "src/main.py",
        "draft",
        "a" * 32,
        {"memory_mb": 2048},
    )
    assert binary == "docker.exe" and args[0] == "run"
    assert name == "studio-" + "a" * 32
    for flag in (
        "--rm",
        "--pull=never",
        "--network=none",
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--pids-limit=128",
        "--memory=2048m",
        "--cpus=2",
    ):
        assert flag in args
    assert "--privileged" not in args and "--network=host" not in args
    assert args[args.index("--tmpfs") + 1] == "/tmp:rw,noexec,nosuid,size=256m"
    mounts = [args[index + 1] for index, arg in enumerate(args) if arg == "--mount"]
    assert mounts == [
        f"type=bind,source={project.resolve()},target=/project,readonly",
        f"type=bind,source={output.parent.resolve()},target=/output",
        f"type=bind,source={plugin.resolve()},target=/plugin,readonly",
        f"type=bind,source={project.resolve()},target=/output/.work,readonly",
    ]
    assert not any(
        "docker.sock" in mount or "target=/home" in mount or "target=/root" in mount
        for mount in mounts
    )
    assert args[args.index("--workdir") + 1] == "/project"
    assert args[args.index("--env") + 1] == "STUDIO_RENDER_MODE=draft"
    assert args[args.index("--entrypoint") + 1] == "python"
    assert args[-5:] == [
        "local/studio-test:1",
        "/plugin/render.py",
        "/project/src/main.py",
        "/output/output.svg",
        "draft",
    ]


@pytest.mark.parametrize(
    ("requested", "expected"), [(-1, 128), (64, 128), (1024, 1024), (100000, 32768)]
)
def test_docker_memory_hint_is_bounded(tmp_path, monkeypatch, requested, expected):
    monkeypatch.setattr(isolation.shutil, "which", lambda _: "docker")
    _, args, _ = isolation.docker_command(
        configuration(),
        tmp_path / ".work",
        tmp_path / "output.svg",
        tmp_path / "plugin",
        "main.py",
        "default",
        "a" * 32,
        {"memory_mb": requested},
    )
    assert f"--memory={expected}m" in args


def test_docker_never_installs_or_pulls_during_health_probe(monkeypatch):
    monkeypatch.setattr(isolation.shutil, "which", lambda _: "docker")
    calls = []

    def inspect(command, **kwargs):
        calls.append((command, kwargs))
        return SimpleNamespace(returncode=0)

    monkeypatch.setattr(isolation.subprocess, "run", inspect)
    assert isolation.docker_health("local/test:1")["available"]
    assert calls[0][0] == ["docker", "image", "inspect", "local/test:1"]
    assert calls[0][1]["shell"] is False and calls[0][1]["timeout"] == 5
    assert not any("pull" in command or "install" in command for command, _ in calls)


def test_missing_or_unavailable_docker_reports_a_useful_status(monkeypatch):
    monkeypatch.setattr(isolation.shutil, "which", lambda _: None)
    assert isolation.docker_health("local/test:1") == {
        "available": False,
        "detail": "Docker CLI is not installed",
    }
    with pytest.raises(ValueError, match="not installed"):
        isolation.docker_command(
            configuration(),
            Path("work"),
            Path("output.svg"),
            Path("plugin"),
            "main.py",
            "default",
            "a" * 32,
            {},
        )
    monkeypatch.setattr(isolation.shutil, "which", lambda _: "docker")
    monkeypatch.setattr(
        isolation.subprocess, "run", lambda *args, **kwargs: SimpleNamespace(returncode=1)
    )
    status = isolation.docker_health("local/test:1")
    assert not status["available"] and "explicitly pull" in status["detail"]

    def timeout(*args, **kwargs):
        raise subprocess.TimeoutExpired("docker image inspect", 5)

    monkeypatch.setattr(isolation.subprocess, "run", timeout)
    assert not isolation.docker_health("local/test:1")["available"]


def test_docker_refuses_ambiguous_mount_paths_and_unknown_templates(tmp_path, monkeypatch):
    monkeypatch.setattr(isolation.shutil, "which", lambda _: "docker")
    with pytest.raises(ValueError, match="commas"):
        isolation.docker_command(
            configuration(),
            tmp_path / "unsafe,dir",
            tmp_path / "out.svg",
            tmp_path,
            "main.py",
            "default",
            "a" * 32,
            {},
        )
    with pytest.raises(KeyError):
        isolation.docker_command(
            configuration(args=["{unsupported}"]),
            tmp_path / "work",
            tmp_path / "out.svg",
            tmp_path,
            "main.py",
            "default",
            "a" * 32,
            {},
        )


@pytest.fixture
def docker_plugin(tmp_path, monkeypatch):
    plugin = tmp_path / "plugins" / "contained-example"
    plugin.mkdir(parents=True)
    value = {
        "api_version": 1,
        "id": "contained-example",
        "name": "Contained test adapter",
        "version": "1.0.0",
        "license": "MIT",
        "language": "python",
        "input_extension": ".py",
        "output_extension": ".json",
        "output_mime": "application/json",
        "executable": "native-renderer-deliberately-absent",
        "args": [],
        "docker": {
            "image": "local/studio-test:1",
            "executable": "python",
            "args": ["/plugin/render.py", "{input}", "{output}"],
        },
        "timeout_seconds": 30,
        "installation": "Use an explicitly configured local container image.",
        "template": "# project source\n",
    }
    (plugin / "plugin.json").write_text(json.dumps(value), encoding="utf-8")
    monkeypatch.setattr(studio, "DATA", tmp_path / "data")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "data" / "projects")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [plugin.parent])
    return plugin, value


def test_api_requires_an_explicit_configured_docker_request(docker_plugin, monkeypatch):
    monkeypatch.setattr(
        isolation, "docker_health", lambda _: {"available": True, "detail": "mocked local image"}
    )
    captured = []

    def build(config, project, output, plugin, entrypoint, mode, job_id, hints):
        captured.append((config.image, project, output, plugin, entrypoint))
        return "docker-test-command", ["run-contract-test"], "studio-" + job_id

    monkeypatch.setattr(isolation, "docker_command", build)

    async def do_not_execute(job, binary, args, root, output, plugin):
        job["status"] = "cancelled"
        studio.persist_job(job)

    monkeypatch.setattr(studio, "run_job", do_not_execute)
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        status = client.get("/api/engines").json()["engines"][0]
        assert status["docker_status"]["available"] and not status["available"]
        project = client.post(
            "/api/projects", json={"name": "Explicit isolation", "engine": "contained-example"}
        ).json()
        url = f"/api/projects/{project['id']}/render"
        native = client.post(url, json={"approved_native_execution": True})
        assert native.status_code == 400 and "Dependency unavailable" in native.text
        assert not captured, (
            "An available Docker image must not silently change the selected execution mode"
        )
        assert (
            client.post(
                url, json={"approved_native_execution": False, "isolation": "docker"}
            ).status_code
            == 403
        )
        assert (
            client.post(
                url, json={"approved_native_execution": True, "isolation": "invalid"}
            ).status_code
            == 422
        )
        result = client.post(url, json={"approved_native_execution": True, "isolation": "docker"})
        assert result.status_code == 200, result.text
        assert len(captured) == 1 and captured[0][0] == "local/studio-test:1"
        assert client.get("/api/jobs/" + result.json()["id"]).json()["isolation"] == "docker"


def test_api_rejects_missing_docker_configuration_or_unavailable_image(docker_plugin, monkeypatch):
    folder, value = docker_plugin
    monkeypatch.setattr(
        isolation,
        "docker_health",
        lambda _: {"available": False, "detail": "Configured image is not installed locally"},
    )
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Missing image", "engine": "contained-example"}
        ).json()
        url = f"/api/projects/{project['id']}/render"
        result = client.post(url, json={"approved_native_execution": True, "isolation": "docker"})
        assert result.status_code == 400 and "not installed locally" in result.text
        del value["docker"]
        (folder / "plugin.json").write_text(json.dumps(value), encoding="utf-8")
        result = client.post(url, json={"approved_native_execution": True, "isolation": "docker"})
        assert result.status_code == 400 and "no Docker configuration" in result.text


@pytest.mark.parametrize(
    "configuration_change",
    [
        {"image": "--privileged"},
        {"image": "image with spaces"},
        {"network": "host"},
        {"privileged": True},
        {"executable": ""},
    ],
)
def test_docker_configuration_cannot_add_host_execution_flags(docker_plugin, configuration_change):
    _, manifest = docker_plugin
    manifest["id"] = "invalid-container-example"
    manifest["docker"].update(configuration_change)
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        response = client.post("/api/plugins", json={"manifest": manifest})
        assert response.status_code == 400


@pytest.mark.asyncio
async def test_container_cleanup_uses_force_remove_without_a_shell(monkeypatch):
    monkeypatch.setattr(isolation.shutil, "which", lambda _: "docker")
    calls = []

    class Process:
        returncode = 0

        async def wait(self):
            return 0

    async def spawn(*args, **kwargs):
        calls.append((args, kwargs))
        return Process()

    monkeypatch.setattr("asyncio.create_subprocess_exec", spawn)
    await isolation.remove_container("studio-" + "a" * 32)
    assert calls[0][0] == ("docker", "rm", "--force", "studio-" + "a" * 32)
    assert "shell" not in calls[0][1]


@pytest.mark.skipif(
    not os.environ.get("STUDIO_TEST_DOCKER_IMAGE"),
    reason="Set STUDIO_TEST_DOCKER_IMAGE to an explicitly selected local Python image; tests never pull images",
)
def test_real_docker_containment_and_artifact_export(docker_plugin):
    folder, manifest = docker_plugin
    image = os.environ["STUDIO_TEST_DOCKER_IMAGE"]
    status = isolation.docker_health(image)
    if not status["available"]:
        pytest.skip(status["detail"])
    manifest["docker"]["image"] = image
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    (folder / "render.py").write_text(
        """import json,os,sys
from pathlib import Path
results = {}
for name,path in [('source','/project/forbidden-write'),('source_alias','/output/.work/forbidden-write'),('plugin','/plugin/forbidden-write'),('root','/forbidden-write')]:
    try:
        Path(path).write_text('should be denied')
        results[name] = False
    except OSError:
        results[name] = True
results['interfaces'] = sorted(os.listdir('/sys/class/net'))
results['input_readable'] = Path(sys.argv[1]).read_text().startswith('# project source')
Path(sys.argv[2]).write_text(json.dumps(results))
""",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects",
            json={"name": "Actual Docker containment", "engine": "contained-example"},
        ).json()
        response = client.post(
            f"/api/projects/{project['id']}/render",
            json={"approved_native_execution": True, "isolation": "docker"},
        )
        assert response.status_code == 200, response.text
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            job = client.get("/api/jobs/" + response.json()["id"]).json()
            if job["status"] in {"succeeded", "failed", "cancelled"}:
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job["log"]
        output = client.get(job["artifact"]["url"], params={"download": True})
        assert output.status_code == 200 and "attachment" in output.headers["content-disposition"]
        results = output.json()
        assert all(
            results[key] for key in ("source", "source_alias", "plugin", "root", "input_readable")
        ), results
        assert results["interfaces"] == ["lo"], "Container must not join host or bridge networking"
        assert not (folder / "forbidden-write").exists()


@pytest.mark.skipif(
    not os.environ.get("STUDIO_TEST_DOCKER_IMAGE"),
    reason="Set STUDIO_TEST_DOCKER_IMAGE to an explicitly selected local Python image; tests never pull images",
)
def test_real_docker_cancellation_removes_the_container(docker_plugin):
    folder, manifest = docker_plugin
    image = os.environ["STUDIO_TEST_DOCKER_IMAGE"]
    health = isolation.docker_health(image)
    if not health["available"]:
        pytest.skip(health["detail"])
    manifest["docker"]["image"] = image
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    (folder / "render.py").write_text(
        "import time\nprint('container-ready',flush=True)\ntime.sleep(30)\n", encoding="utf-8"
    )
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Docker cancellation", "engine": "contained-example"}
        ).json()
        response = client.post(
            f"/api/projects/{project['id']}/render",
            json={"approved_native_execution": True, "isolation": "docker"},
        )
        assert response.status_code == 200, response.text
        job_id = response.json()["id"]
        deadline = time.monotonic() + 30
        while time.monotonic() < deadline:
            job = client.get("/api/jobs/" + job_id).json()
            if "container-ready" in job["log"] or job["status"] in {"failed", "cancelled"}:
                break
            time.sleep(0.05)
        assert "container-ready" in job["log"], job["log"]
        result = client.post("/api/jobs/" + job_id + "/cancel")
        assert result.status_code == 200 and result.json()["status"] == "cancelled"
        deadline = time.monotonic() + 12
        while not studio.JOBS[job_id]["task"].done() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert studio.JOBS[job_id]["task"].done(), "Cancellation cleanup did not finish"
        inspect = subprocess.run(
            [isolation.shutil.which("docker"), "container", "inspect", "studio-" + job_id],
            capture_output=True,
            timeout=5,
        )
        assert inspect.returncode != 0, "The cancelled container must be removed"
        assert client.get("/api/artifacts/" + job_id).status_code == 404
