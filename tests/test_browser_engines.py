"""Real bundling checks. Browser execution is covered by the browser smoke suite."""

import base64
import io
import json
from pathlib import Path
import shutil
import subprocess
import wave

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ROOT = Path(__file__).resolve().parents[1]


def node(*args):
    binary = shutil.which("node")
    if not binary:
        pytest.skip("Node.js is not installed on PATH")
    return subprocess.run([binary, *args], cwd=ROOT, capture_output=True, text=True, timeout=60)


@pytest.mark.parametrize("engine", ["tone", "motion-canvas"])
def test_browser_engine_bundles_template_and_rejects_invalid_source(tmp_path, engine):
    manifest = json.loads((ROOT / "engines" / engine / "plugin.json").read_text("utf-8"))
    for dependency in manifest["required_paths"]:
        dependency_path = Path(dependency.format(plugin_dir=str(ROOT / "engines" / engine)))
        if not dependency_path.is_file():
            pytest.skip(f"{engine} npm dependency is not installed")
    source = tmp_path / ("main" + manifest["input_extension"])
    output = tmp_path / "output.html"
    source.write_text(manifest["template"], "utf-8")
    result = node(str(ROOT / "engines" / engine / "render.mjs"), str(source), str(output))
    assert result.returncode == 0, result.stderr
    html = output.read_text("utf-8")
    assert html.startswith("<!doctype html>")
    assert len(html) > 100000
    assert "<script src=" not in html
    assert (
        "studio-preview-error" not in html
    )  # Runtime is embedded as data, not executable source interpolation.
    assert "atob(" in html
    output.unlink()
    source.write_text("export default function { definitely invalid", "utf-8")
    result = node(str(ROOT / "engines" / engine / "render.mjs"), str(source), str(output))
    assert result.returncode != 0
    assert not output.exists()
    assert "error" in result.stderr.lower()


def test_motion_canvas_bundles_native_project_with_scene_import(tmp_path):
    if not (ROOT / "node_modules/@motion-canvas/2d/package.json").is_file():
        pytest.skip("Motion Canvas npm dependency is not installed")
    scene = tmp_path / "circle.tsx"
    scene.write_text(
        """import {makeScene2D, Circle} from '@motion-canvas/2d';
import {waitFor} from '@motion-canvas/core';
export default makeScene2D(function* (view) {
  view.add(<Circle size={80} fill={'white'} />);
  yield* waitFor(1);
});
""",
        "utf-8",
    )
    project = tmp_path / "project.tsx"
    project.write_text(
        """import {makeProject} from '@motion-canvas/core';
import scene from './circle?scene';
export default makeProject({scenes: [scene]});
""",
        "utf-8",
    )
    result = node(
        str(ROOT / "engines/motion-canvas/render.mjs"), str(project), str(tmp_path / "project.html")
    )
    assert result.returncode == 0, result.stderr
    assert (tmp_path / "project.html").stat().st_size > 100000


def test_tone_wav_is_valid_pcm_with_interleaved_channels_and_clipping():
    result = node(
        "--input-type=module",
        "-e",
        """
import {encodeWav} from './engines/tone/wav.mjs';
const left = new Float32Array([-2, -0.5, 0, 0.5, 2]);
const right = new Float32Array([1, 0.25, NaN, -0.25, -1]);
const bytes = encodeWav({numberOfChannels: 2, sampleRate: 48000, length: 5,
  getChannelData: index => [left, right][index]});
console.log(Buffer.from(bytes).toString('base64'));
""",
    )
    assert result.returncode == 0, result.stderr
    import struct

    with wave.open(io.BytesIO(base64.b64decode(result.stdout.strip())), "rb") as wav:
        assert wav.getnchannels() == 2
        assert wav.getframerate() == 48000
        assert wav.getsampwidth() == 2
        assert wav.getnframes() == 5
        assert struct.unpack("<10h", wav.readframes(5)) == (
            -32768,
            32767,
            -16384,
            8192,
            0,
            0,
            16384,
            -8192,
            32767,
            -32768,
        )


def test_all_ten_first_party_engines_are_discoverable(monkeypatch):
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [ROOT / "engines"])
    entries, errors = studio.plugins()
    assert not errors
    assert set(entries) == {
        "manim",
        "motion-canvas",
        "blender",
        "three",
        "p5",
        "mermaid",
        "typst",
        "openscad",
        "tone",
        "ffmpeg",
    }


@pytest.mark.parametrize("engine", ["tone", "motion-canvas"])
def test_browser_engine_api_preserves_native_source_and_preview_policy(
    tmp_path, monkeypatch, engine
):
    import time

    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        info = next(
            item for item in client.get("/api/engines").json()["engines"] if item["id"] == engine
        )
        if not info["available"]:
            pytest.skip(f"{engine} npm dependency is not installed")
        response = client.post(
            "/api/projects", json={"name": engine + " integration", "engine": engine}
        )
        assert response.status_code == 200, response.text
        project = response.json()
        assert project["entrypoint"].endswith(".tsx" if engine == "motion-canvas" else ".js")
        result = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        )
        assert result.status_code == 200, result.text
        for _ in range(300):
            job = client.get("/api/jobs/" + result.json()["id"]).json()
            if job["status"] in {"succeeded", "failed", "cancelled"}:
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job["log"]
        artifact = client.get(job["artifact"]["url"])
        assert artifact.headers["content-type"].startswith("text/html")
        assert "connect-src data: blob:" in artifact.headers["content-security-policy"]
        assert "allow-scripts" in artifact.headers["content-security-policy"]
        assert len(artifact.content) > 100000
