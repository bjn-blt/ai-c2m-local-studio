"""Native adapters: real media tests are skipped when the engine is absent."""

import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time
import tempfile

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ROOT = Path(__file__).resolve().parents[1]


def load_adapter(name):
    spec = importlib.util.spec_from_file_location(
        name + "_adapter", ROOT / "engines" / name / "render.py"
    )
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


manim = load_adapter("manim")
blender = load_adapter("blender")


def test_native_engines_are_registered_even_when_not_installed(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        entries = {entry["id"]: entry for entry in client.get("/api/engines").json()["engines"]}
        for engine in ("manim", "blender"):
            assert engine in entries
            assert entries[engine]["language"] == "python"
            assert entries[engine]["installation"]
            response = client.post(
                "/api/projects", json={"name": engine + " example", "engine": engine}
            )
            assert response.status_code == 200
            project = response.json()
            assert project["entrypoint"] == "main.py"
            source = client.get(
                f"/api/projects/{project['id']}/file", params={"path": "main.py"}
            ).json()["content"]
            assert "manim" in source.lower() if engine == "manim" else "import bpy" in source


def test_manim_scene_discovery_never_executes_source(tmp_path):
    source = tmp_path / "main.py"
    source.write_text(
        "raise RuntimeError('must not execute')\nclass MyScene(Scene):\n    pass\n",
        encoding="utf-8",
    )
    assert manim.select_scene(source, {}) == "MyScene"
    source.write_text("class A(Scene): pass\nclass B(manim.ThreeDScene): pass\n", encoding="utf-8")
    with pytest.raises(ValueError, match="Multiple scenes"):
        manim.select_scene(source, {})
    assert manim.select_scene(source, {"scene": "ImportedScene"}) == "ImportedScene"
    source.write_text(
        "class StudioScene(Scene): pass\nclass Other(Scene): pass\n", encoding="utf-8"
    )
    assert manim.select_scene(source, {}) == "StudioScene"
    source.write_text("print('hello')\n", encoding="utf-8")
    with pytest.raises(ValueError, match="No Scene subclass"):
        manim.select_scene(source, {})


@pytest.mark.parametrize(
    "settings",
    [
        [],
        {"scene": "x;bad"},
        {"scene": 42},
        {"quality": "ultra"},
        {"fps": True},
        {"fps": 121},
        {"width": 640},
        {"width": 641, "height": 360},
        {"width": 640, "height": 0},
        {"command": "unexpected"},
    ],
)
def test_manim_rejects_invalid_render_settings(tmp_path, settings):
    (tmp_path / "manim.settings.json").write_text(json.dumps(settings), encoding="utf-8")
    with pytest.raises(ValueError):
        manim.load_settings(tmp_path)


def test_manim_command_is_structured_and_supports_draft_settings(tmp_path):
    source = tmp_path / "scene with spaces.py"
    source.write_text("class Sketch(Scene): pass\n", encoding="utf-8")
    settings = {"quality": "m", "fps": 24, "width": 640, "height": 360}
    command = manim.make_command(
        ["some python.exe", "-m", "manim"],
        source,
        tmp_path / "out.mp4",
        tmp_path / "media",
        settings,
    )
    assert command[:4] == ["some python.exe", "-m", "manim", "render"]
    assert command[-2:] == [str(source.resolve()), "Sketch"]
    assert command[command.index("--resolution") + 1] == "640,360"
    assert command[command.index("--fps") + 1] == "24"
    assert "--preview" not in command
    png = manim.make_command(["manim"], source, tmp_path / "out.png", tmp_path / "media", {})
    assert "--save_last_frame" in png
    with pytest.raises(ValueError, match="output must"):
        manim.make_command(["manim"], source, tmp_path / "out.exe", tmp_path / "media", {})


def test_manim_collects_final_output_and_ignores_partial_movies(tmp_path):
    media = tmp_path / "media"
    partial = media / "partial_movie_files"
    partial.mkdir(parents=True)
    (partial / "studio-output.mp4").write_bytes(b"incomplete")
    final = media / "studio-output.mp4"
    final.write_bytes(b"complete video")
    output = tmp_path / "output.mp4"
    manim.collect_artifact(media, output)
    assert output.read_bytes() == b"complete video"
    final.unlink()
    with pytest.raises(ValueError, match="did not produce"):
        manim.collect_artifact(media, output)


def test_native_configuration_overrides_are_explicit(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_MANIM_PYTHON", str(tmp_path / "missing-python"))
    monkeypatch.setenv("STUDIO_BLENDER_BIN", str(tmp_path / "missing-blender"))
    assert manim.command_prefix() is None
    assert blender.find_blender() is None
    assert manim.health_check()["available"] is False
    assert blender.health_check()["available"] is False


def test_manim_cancellation_cleanup_checks_ownership(tmp_path):
    output = tmp_path / "output.mp4"
    with tempfile.TemporaryDirectory(prefix="c2m-manim-") as directory:
        folder = Path(directory)
        info = {"output": str(output.resolve()), "temporary_directory": str(folder)}
        record = tmp_path / ".manim-temp.json"
        record.write_text(json.dumps(info), encoding="utf-8")
        with pytest.raises(ValueError, match="ownership marker"):
            manim.cleanup_temporary(output)
        assert folder.exists()
        (folder / ".studio-owner.json").write_text(json.dumps(info), encoding="utf-8")
        (folder / "partial-video.mp4").write_bytes(b"partial")
        manim.cleanup_temporary(output)
        assert not folder.exists()
        assert not record.exists()
    unsafe = tmp_path / "outside"
    unsafe.mkdir()
    (tmp_path / ".manim-temp.json").write_text(
        json.dumps({"output": str(output.resolve()), "temporary_directory": str(unsafe)}),
        encoding="utf-8",
    )
    with pytest.raises(ValueError, match="Refusing cleanup"):
        manim.cleanup_temporary(output)
    assert unsafe.is_dir()


def test_blender_arguments_handle_paths_and_python_errors(tmp_path):
    source = tmp_path / "scene with spaces.py"
    source.write_text("import bpy\n", encoding="utf-8")
    output = tmp_path / "output scene.png"
    command = blender.make_command("blender.exe", source, output)
    assert command[:4] == ["blender.exe", "--background", "--factory-startup", "--disable-autoexec"]
    assert command.index("--python-exit-code") < command.index("--python")
    assert command[command.index("--python-exit-code") + 1] == "1"
    assert command[-3:] == ["--", str(source.resolve()), str(output.resolve())]
    with pytest.raises(ValueError, match="output must"):
        blender.make_command("blender", source, tmp_path / "out.exe")


@pytest.mark.parametrize(
    ("extension", "signature"),
    [(".mp4", b"ftyp"), (".png", b"\x89PNG\r\n\x1a\n"), (".gif", b"GIF8")],
)
def test_real_manim_render(tmp_path, extension, signature):
    health = manim.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    source = tmp_path / "main.py"
    shutil.copyfile(ROOT / "engines" / "manim" / "example.py", source)
    (tmp_path / "manim.settings.json").write_text(
        json.dumps(
            {"scene": "StudioScene", "quality": "l", "width": 320, "height": 180, "fps": 10}
        ),
        encoding="utf-8",
    )
    output = tmp_path / ("output" + extension)
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines" / "manim" / "render.py"), str(source), str(output)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    data = output.read_bytes()
    assert len(data) > 100
    assert signature in data[:12]
    assert not list(tmp_path.glob("manim-*")), "temporary render media should be removed"


def test_real_manim_failure_reports_python_error(tmp_path):
    if not manim.health_check()["available"]:
        pytest.skip("Manim Community is not installed")
    source = tmp_path / "main.py"
    source.write_text(
        "from manim import *\nclass Broken(Scene):\n    def construct(self):\n        raise RuntimeError('studio-render-error')\n",
        encoding="utf-8",
    )
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "engines" / "manim" / "render.py"),
            str(source),
            str(tmp_path / "output.mp4"),
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=120,
    )
    assert result.returncode != 0
    assert "studio-render-error" in result.stdout + result.stderr
    assert not (tmp_path / "output.mp4").exists()


def test_manim_cancellation_removes_temporary_media(tmp_path, monkeypatch):
    if not manim.health_check()["available"]:
        pytest.skip("Manim Community is not installed")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Manim cancellation", "engine": "manim"}
        ).json()
        content = "from manim import *\nimport time\nclass StudioScene(Scene):\n    def construct(self):\n        time.sleep(20)\n        self.wait(1)\n"
        client.put(
            f"/api/projects/{project['id']}/file", json={"path": "main.py", "content": content}
        )
        response = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        )
        assert response.status_code == 200, response.text
        job_id = response.json()["id"]
        record = studio.PROJECTS / project["id"] / ".renders" / job_id / ".manim-temp.json"
        deadline = time.monotonic() + 15
        while not record.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert record.exists(), client.get("/api/jobs/" + job_id).json()["log"]
        media_dir = Path(json.loads(record.read_text(encoding="utf-8"))["temporary_directory"])
        result = client.post("/api/jobs/" + job_id + "/cancel")
        assert result.status_code == 200 and result.json()["status"] == "cancelled"
        deadline = time.monotonic() + 8
        while record.exists() and time.monotonic() < deadline:
            time.sleep(0.05)
        assert not record.exists()
        assert not media_dir.exists()


@pytest.mark.parametrize(
    ("extension", "mime", "signature"),
    [
        (".mp4", "video/mp4", b"ftyp"),
        (".png", "image/png", b"\x89PNG"),
        (".gif", "image/gif", b"GIF8"),
    ],
)
def test_real_manim_api_preview_and_export(tmp_path, monkeypatch, extension, mime, signature):
    if not manim.health_check()["available"]:
        pytest.skip("Manim Community is not installed")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "Manim integration", "engine": "manim"}
        ).json()
        request = client.post(
            f"/api/projects/{project['id']}/render",
            json={"approved_native_execution": True, "format": extension},
        )
        assert request.status_code == 200, request.text
        job_id = request.json()["id"]
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.1)
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert artifact.headers["content-type"].startswith(mime)
        assert signature in artifact.content[:12]
        exported = client.get(job["artifact"]["url"], params={"download": True})
        assert "attachment" in exported.headers["content-disposition"]
        assert exported.content == artifact.content


@pytest.mark.parametrize(
    ("extension", "signature"), [(".png", b"\x89PNG"), (".glb", b"glTF"), (".mp4", b"ftyp")]
)
def test_real_blender_render(tmp_path, extension, signature):
    health = blender.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    source = tmp_path / "main.py"
    source.write_text(
        """import bpy
from mathutils import Vector
bpy.ops.object.select_all(action='SELECT')
bpy.ops.object.delete(use_global=False)
bpy.ops.mesh.primitive_cube_add()
bpy.ops.object.camera_add(location=(4,-4,3))
camera=bpy.context.object
camera.rotation_euler=(-camera.location).to_track_quat('-Z','Y').to_euler()
scene=bpy.context.scene
scene.camera=camera
scene.render.engine='CYCLES'
scene.cycles.device='CPU'
scene.cycles.samples=1
scene.world.color=(0.5,0.5,0.5)
scene.render.resolution_x=64
scene.render.resolution_y=64
scene.render.resolution_percentage=100
scene.frame_start=1
scene.frame_end=3
""",
        encoding="utf-8",
    )
    output = tmp_path / ("output" + extension)
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines" / "blender" / "render.py"), str(source), str(output)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=180,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    data = output.read_bytes()
    assert len(data) > 100
    assert signature in data[:12]
