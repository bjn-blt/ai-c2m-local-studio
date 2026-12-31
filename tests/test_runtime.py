"""Desktop resources and user data remain independent of the working directory."""

import os
from pathlib import Path
import subprocess
import sys

import pytest

from backend import runtime
import backend.app as studio


@pytest.fixture(autouse=True)
def clear_runtime_overrides(monkeypatch):
    for name in ("STUDIO_RESOURCE_DIR", "STUDIO_DATA_DIR", "STUDIO_DESKTOP", "STUDIO_NODE"):
        monkeypatch.delenv(name, raising=False)


def test_browser_mode_preserves_existing_repository_data_location(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    resources = Path(runtime.__file__).resolve().parent.parent
    assert runtime.resource_directory() == resources
    assert runtime.data_directory(resources) == resources / "studio-data"


def test_packaged_resources_can_be_read_only_and_separate_from_user_data(tmp_path, monkeypatch):
    resources = tmp_path / "Program Files" / "AI C2M Studio" / "resources" / "studio"
    user_data = tmp_path / "AppData" / "AI C2M Studio" / "studio-data"
    monkeypatch.setenv("STUDIO_RESOURCE_DIR", str(resources))
    monkeypatch.setenv("STUDIO_DATA_DIR", str(user_data))
    monkeypatch.setenv("STUDIO_DESKTOP", "1")
    monkeypatch.chdir(tmp_path)
    assert runtime.resource_directory() == resources.resolve()
    assert runtime.data_directory(runtime.resource_directory()) == user_data.resolve()
    assert not resources.exists() and not user_data.exists(), (
        "Configuration should not mutate files"
    )


def test_desktop_fallback_never_writes_inside_application_resources(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_DESKTOP", "1")
    monkeypatch.setenv("LOCALAPPDATA", str(tmp_path / "Local"))
    assert (
        runtime.data_directory(tmp_path / "Program Files")
        == (tmp_path / "Local" / "AI C2M Studio" / "studio-data").resolve()
    )


def test_bundled_node_override_is_used_for_built_in_and_sdk_engines(tmp_path, monkeypatch):
    bundled_node = tmp_path / "runtime with spaces" / "node.exe"
    bundled_node.parent.mkdir()
    bundled_node.touch()
    monkeypatch.setenv("STUDIO_NODE", str(bundled_node))
    plugins = studio.plugins()[0]
    three = plugins["three"][0]
    sdk = three.model_copy(
        update={"adapter": studio.ProgrammableAdapter(runtime="node", file="adapter.mjs")}
    )
    assert studio.executable(three) == str(bundled_node.resolve())
    assert studio.executable(sdk) == str(bundled_node.resolve())
    assert (
        studio.executable(three.model_copy(update={"adapter": None, "executable": "{python}"}))
        == sys.executable
    )


def test_invalid_explicit_node_does_not_fall_back_to_system_node(tmp_path, monkeypatch):
    monkeypatch.setenv("STUDIO_NODE", str(tmp_path / "missing node.exe"))
    assert runtime.node_executable() is None


def test_renderers_hide_console_windows_on_windows():
    options = runtime.hidden_process_options()
    if os.name == "nt":
        assert options == {"creationflags": subprocess.CREATE_NO_WINDOW}
    else:
        assert options == {}
