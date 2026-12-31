import importlib.util
import json
from pathlib import Path
import shutil
import subprocess
import sys
import time
import wave

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ENGINE = Path(__file__).resolve().parents[1] / "engines" / "ffmpeg"
spec = importlib.util.spec_from_file_location("ffmpeg_adapter", ENGINE / "render.py")
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def test_command_uses_real_asset_and_separate_arguments(tmp_path):
    asset = tmp_path / "my image.ppm"
    asset.write_bytes((ENGINE / "assets" / "sample.ppm").read_bytes())
    output = tmp_path / "output file.mp4"
    command = adapter.make_command(
        {"input": "my image.ppm", "input_type": "image"}, tmp_path, output, "ffmpeg"
    )
    assert command[0] == "ffmpeg"
    assert command[command.index("-i") + 1] == str(asset)
    assert command[-1] == str(output)
    assert "-loop" in command
    video = adapter.make_command(
        {"input": "my image.ppm", "input_type": "video"}, tmp_path, output, "ffmpeg"
    )
    assert "-loop" not in video
    assert "0:a:0?" in video


@pytest.mark.parametrize(
    "workflow",
    [
        {"input": "missing.ppm"},
        {"input": "../outside.ppm"},
        {"input": "https://example.com/file"},
        {"input": "C:/outside.mp4"},
        {"input": "sample.ppm", "width": 7},
        {"input": "sample.ppm", "width": 321},
        {"input": "sample.ppm", "fps": True},
        {"input": "sample.ppm", "duration_seconds": float("nan")},
        {"input": "sample.ppm", "filter": "unexpected"},
        {"input": "sample.ppm", "input_type": "audio"},
    ],
)
def test_rejects_invalid_workflows(tmp_path, workflow):
    (tmp_path / "sample.ppm").write_bytes((ENGINE / "assets" / "sample.ppm").read_bytes())
    with pytest.raises(ValueError):
        adapter.make_command(workflow, tmp_path, tmp_path / "output.mp4", "ffmpeg")


def test_engine_registration_and_sample(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        engine = next(
            e for e in client.get("/api/engines").json()["engines"] if e["id"] == "ffmpeg"
        )
        assert engine["available"] == adapter.health_check()["available"]
        project = client.post(
            "/api/projects", json={"name": "FFmpeg sample", "engine": "ffmpeg"}
        ).json()
        workflow = json.loads(
            (studio.PROJECTS / project["id"] / project["entrypoint"]).read_text(encoding="utf-8")
        )
        assert (studio.PROJECTS / project["id"] / workflow["input"]).is_file()
        if not engine["available"]:
            response = client.post(
                f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
            )
            assert response.status_code == 400
            assert "FFmpeg" in response.json()["detail"]


@pytest.mark.parametrize(
    ("extension", "signature"),
    [(".mp4", b"ftyp"), (".webm", b"\x1aE\xdf\xa3"), (".gif", b"GIF8"), (".wav", b"RIFF")],
)
def test_real_ffmpeg_render(tmp_path, extension, signature):
    if not adapter.health_check()["available"]:
        pytest.skip("FFmpeg is not installed")
    workflow = {
        "input": "sample.ppm",
        "input_type": "image",
        "audio_input": "sample.wav",
        "duration_seconds": 0.5,
        "fps": 12,
        "width": 64,
        "height": 36,
        "video_filters": [{"name": "hflip"}],
        "audio_filters": [{"name": "volume", "gain": 0.5}],
    }
    (tmp_path / "sample.ppm").write_bytes((ENGINE / "assets" / "sample.ppm").read_bytes())
    (tmp_path / "main.json").write_text(json.dumps(workflow), encoding="utf-8")
    shutil.copyfile(ENGINE / "assets" / "sample.wav", tmp_path / "sample.wav")
    output = tmp_path / ("output" + extension)
    result = subprocess.run(
        [sys.executable, str(ENGINE / "render.py"), str(tmp_path / "main.json"), str(output)],
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stderr
    assert output.stat().st_size > 100
    assert signature in output.read_bytes()[:12]
    if extension == ".wav":
        with wave.open(str(output), "rb") as audio:
            assert audio.getframerate() == 44100
            assert audio.getnframes() > 10000
            assert any(audio.readframes(1000)), "exported audio must contain real samples"


@pytest.mark.parametrize(
    "items,audio",
    [
        ([{"name": "movie", "filename": "C:/secret"}], False),
        ([{"name": "volume", "gain": "1;bad"}], True),
        ([{"name": "fade", "start": -1}], False),
        ([{"name": "crop", "width": 31, "height": 20}], False),
        ([{"name": "hflip", "unexpected": True}], False),
        ([{"name": "transpose", "direction": "invalid"}], False),
        ([{"name": "tempo", "factor": float("inf")}], True),
    ],
)
def test_filters_reject_unknown_operations_and_invalid_values(items, audio):
    with pytest.raises(ValueError):
        adapter.filters(items, audio=audio)


def test_ffmpeg_overrides_and_audio_only_command(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_FFMPEG_BIN", str(tmp_path / "missing"))
    assert adapter.find_ffmpeg() is None
    assert adapter.health_check()["available"] is False
    shutil.copyfile(ENGINE / "assets" / "sample.wav", tmp_path / "sample.wav")
    command = adapter.make_command(
        {
            "input": "sample.wav",
            "input_type": "audio",
            "audio_filters": [{"name": "fade", "type": "out", "start": 1, "duration": 1}],
        },
        tmp_path,
        tmp_path / "audio.wav",
        "ffmpeg",
    )
    assert "-vn" in command
    assert command[command.index("-af") + 1] == "afade=t=out:st=1:d=1"


@pytest.mark.parametrize(
    ("extension", "mime", "signature"),
    [
        (".mp4", "video/mp4", b"ftyp"),
        (".webm", "video/webm", b"\x1aE\xdf\xa3"),
        (".gif", "image/gif", b"GIF8"),
        (".wav", "audio/wav", b"RIFF"),
    ],
)
def test_ffmpeg_api_formats_and_export(tmp_path, monkeypatch, extension, mime, signature):
    if not adapter.health_check()["available"]:
        pytest.skip("FFmpeg is not installed")
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    with TestClient(studio.app, headers={"x-studio-request": "1"}) as client:
        project = client.post(
            "/api/projects", json={"name": "FFmpeg integration", "engine": "ffmpeg"}
        ).json()
        request = client.post(
            f"/api/projects/{project['id']}/render",
            json={"approved_native_execution": True, "format": extension},
        )
        assert request.status_code == 200, request.text
        job_id = request.json()["id"]
        deadline = time.monotonic() + 60
        while time.monotonic() < deadline:
            job = client.get("/api/jobs/" + job_id).json()
            if job["status"] in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.05)
        assert job["status"] == "succeeded", job["log"]
        result = client.get(job["artifact"]["url"], params={"download": True})
        assert result.headers["content-type"].startswith(mime)
        assert "attachment" in result.headers["content-disposition"]
        assert signature in result.content[:12]
