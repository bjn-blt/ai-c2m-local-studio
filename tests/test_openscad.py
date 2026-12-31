import importlib.util
from pathlib import Path
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location(
    "openscad_adapter", ROOT / "engines" / "openscad" / "render.py"
)
adapter = importlib.util.module_from_spec(spec)
spec.loader.exec_module(adapter)


def test_openscad_explicit_overrides_and_structured_arguments(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_OPENSCAD_BIN", str(tmp_path / "missing"))
    assert adapter.find_openscad() is None
    assert adapter.health_check()["available"] is False
    source, output = tmp_path / "model with spaces.scad", tmp_path / "output.png"
    command = adapter.make_command("openscad", source, output)
    assert command[:3] == ["openscad", "-o", str(output)]
    assert "--render" in command and "--viewall" in command
    assert command[-1] == str(source)
    assert adapter.make_command("openscad", source, tmp_path / "output.stl") == [
        "openscad",
        "-o",
        str(tmp_path / "output.stl"),
        str(source),
    ]
    with pytest.raises(ValueError):
        adapter.make_command("openscad", source, tmp_path / "output.exe")


@pytest.mark.parametrize("extension", [".stl", ".3mf", ".png"])
def test_real_openscad_outputs_when_installed(tmp_path, extension):
    health = adapter.health_check()
    if not health["available"]:
        pytest.skip(health["detail"])
    source = tmp_path / "main.scad"
    source.write_text(
        "$fn=24; difference(){sphere(10); cylinder(h=30,r=4,center=true);}", encoding="utf-8"
    )
    output = tmp_path / ("output" + extension)
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "engines" / "openscad" / "render.py"),
            str(source),
            str(output),
        ],
        capture_output=True,
        text=True,
        timeout=120,
    )
    assert result.returncode == 0, result.stdout + result.stderr
    data = output.read_bytes()
    assert len(data) > 80
    if extension == ".3mf":
        assert data.startswith(b"PK")
    elif extension == ".png":
        assert data.startswith(b"\x89PNG")
