"""Cross-engine file contracts and real nested-source/asset workflows."""

import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

import backend.app as studio

ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.parametrize(
    "header,mime,viewer",
    [
        (b"BM" + b"\0" * 40, "image/bmp", "image"),
        (b"fLaC" + b"\0" * 40, "audio/flac", "audio"),
        (b"\0\0\0\x18ftypavif" + b"\0" * 20, "image/avif", "image"),
        (b"\0\0\0\x18ftypM4A " + b"\0" * 20, "audio/mp4", "audio"),
    ],
)
def test_imported_media_signatures_do_not_follow_misleading_extensions(
    tmp_path, header, mime, viewer
):
    from backend.artifacts import detect_format

    path = tmp_path / "asset.bin"
    path.write_bytes(header)
    assert detect_format(path) == (mime, viewer)


def module(name, file):
    spec = importlib.util.spec_from_file_location(name, ROOT / file)
    value = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(value)
    return value


def test_all_engine_file_contracts_are_explicit_and_keep_a_primary_entrypoint(monkeypatch):
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [ROOT / "engines"])
    entries, errors = studio.plugins()
    assert not errors and len(entries) == 10
    for engine, (plugin, _) in entries.items():
        assert plugin.input_extensions[0] == plugin.input_extension
        assert len(set(plugin.input_extensions)) == len(plugin.input_extensions)
        assert plugin.file_guidance, engine
        assert plugin.asset_extensions, engine
    assert ".ts" in entries["three"][0].input_extensions
    assert ".mermaid" in entries["mermaid"][0].input_extensions
    assert entries["p5"][0].input_extensions == [".js"]
    assert ".blend" not in entries["blender"][0].input_extensions


def test_p5_only_embeds_referenced_assets_and_explicit_classic_helpers(tmp_path, monkeypatch):
    adapter = module("p5_project_files", "engines/p5/project_assets.py")
    monkeypatch.setenv("STUDIO_PROJECT_ROOT", str(tmp_path))
    (tmp_path / "src").mkdir()
    (tmp_path / "assets").mkdir()
    (tmp_path / "assets/data.json").write_text('{"value":42}', "utf-8")
    (tmp_path / "assets/private.json").write_text('{"secret":"do not bundle"}', "utf-8")
    (tmp_path / "src/helper.js").write_text("const path = '../assets/data.json';", "utf-8")
    source = tmp_path / "src/main.js"
    source.write_text("studioInclude('helper.js'); function setup(){}", "utf-8")
    files = adapter.package_files(source)
    assert set(files["assets"]) == {"assets/data.json"}
    assert set(files["helpers"]) == {"src/helper.js"}
    assert files["entrypoint"] == "src/main.js"
    assert "private.json" not in json.dumps(files)
    (tmp_path / "p5.assets.json").write_text('{"files":["assets/private.json"]}', "utf-8")
    assert set(adapter.package_files(source)["assets"]) == {
        "assets/data.json",
        "assets/private.json",
    }
    (tmp_path / "p5.assets.json").write_text('{"files":["../escape.png"]}', "utf-8")
    with pytest.raises(ValueError, match="outside the project"):
        adapter.package_files(source)


def test_nested_typst_entrypoint_can_read_shared_project_source(tmp_path):
    adapter = module("nested_typst", "engines/typst/render.py")
    if not adapter.health_check()["available"]:
        pytest.skip("Typst is not installed")
    (tmp_path / "docs").mkdir()
    (tmp_path / "shared").mkdir()
    (tmp_path / "shared/title.typ").write_text("= Shared project asset", "utf-8")
    source = tmp_path / "docs/main.typ"
    source.write_text('#include "/shared/title.typ"', "utf-8")
    output = tmp_path / "output.pdf"
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines/typst/render.py"), str(source), str(output)],
        env={**os.environ, "STUDIO_PROJECT_ROOT": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert output.read_bytes().startswith(b"%PDF")


def test_nested_ffmpeg_workflow_uses_project_root_asset_paths(tmp_path):
    adapter = module("nested_ffmpeg", "engines/ffmpeg/render.py")
    if not adapter.find_ffmpeg():
        pytest.skip("FFmpeg is not installed")
    import wave

    (tmp_path / "workflows").mkdir()
    (tmp_path / "assets").mkdir()
    with wave.open(str(tmp_path / "assets/input.wav"), "wb") as output:
        output.setparams((1, 2, 8000, 8000, "NONE", "not compressed"))
        output.writeframes(b"\x10\x00" * 8000)
    source = tmp_path / "workflows/main.json"
    source.write_text(
        json.dumps({"input": "assets/input.wav", "input_type": "audio", "duration_seconds": 0.25}),
        "utf-8",
    )
    output = tmp_path / "output.wav"
    result = subprocess.run(
        [sys.executable, str(ROOT / "engines/ffmpeg/render.py"), str(source), str(output)],
        env={**os.environ, "STUDIO_PROJECT_ROOT": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=30,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    assert output.read_bytes()[:4] == b"RIFF"
