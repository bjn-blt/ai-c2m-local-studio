"""External engines and viewers load from directories without core modifications."""

import json
from pathlib import Path
import shutil
import time
import xml.etree.ElementTree as ET

import pytest
from fastapi.testclient import TestClient

import backend.app as studio

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples" / "plugins"
HEADERS = {"x-studio-request": "1"}


@pytest.fixture
def plugin_workspace(tmp_path, monkeypatch):
    data, plugins = tmp_path / "data", tmp_path / "custom-plugins"
    plugins.mkdir()
    monkeypatch.setattr(studio, "DATA", data)
    monkeypatch.setattr(studio, "PROJECTS", data / "projects")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [plugins, data / "plugins"])
    for name in ("sdk-python", "sdk-node", "preview-text"):
        shutil.copytree(EXAMPLES / name, plugins / name)
    return plugins


def await_job(client, job_id, seconds=20):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        result = client.get("/api/jobs/" + job_id)
        assert result.status_code == 200, result.text
        job = result.json()
        if job["status"] in {"succeeded", "failed", "cancelled"}:
            return job
        time.sleep(0.03)
    pytest.fail("Plugin job did not finish: " + str(job))


def render(client, project_id, mode="default"):
    response = client.post(
        f"/api/projects/{project_id}/render", json={"approved_native_execution": True, "mode": mode}
    )
    assert response.status_code == 200, response.text
    return await_job(client, response.json()["id"])


@pytest.mark.parametrize(
    ("engine", "runtime"), [("sdk-python-example", "Python"), ("sdk-node-example", "Node")]
)
def test_external_programmable_adapter_renders_standard_svg(plugin_workspace, engine, runtime):
    if runtime == "Node" and not shutil.which("node"):
        pytest.skip("Node.js is not installed")
    with TestClient(studio.app, headers=HEADERS) as client:
        engines = client.get("/api/engines").json()
        assert engines["errors"] == []
        entry = next(item for item in engines["engines"] if item["id"] == engine)
        assert entry["kind"] == "custom" and entry["available"]
        project = client.post(
            "/api/projects", json={"name": runtime + " SDK", "engine": engine}
        ).json()
        unauthorized = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": False}
        )
        assert unauthorized.status_code == 403
        job = render(client, project["id"], "draft")
        assert job["status"] == "succeeded", job["log"]
        assert job["artifact"]["mime"] == "image/svg+xml"
        assert job["artifact"]["preview_capability"] == "image"
        result = client.get(job["artifact"]["url"])
        tree = ET.fromstring(result.content)
        assert tree.tag == "{http://www.w3.org/2000/svg}svg"
        assert "draft" in "".join(tree.itertext()), "Selected mode must reach the SDK context"
        assert "A plugin, a common preview" in result.text
        for step in ("prepare", "render", "cleanup"):
            assert runtime + " adapter: " + step in job["log"]
        assert (
            job["log"].index("prepare") < job["log"].index("render") < job["log"].index("cleanup")
        )
        exported = client.get(job["artifact"]["url"], params={"download": True})
        assert "attachment" in exported.headers["content-disposition"]
        assert exported.content == result.content


@pytest.mark.parametrize("engine", ["sdk-python-example", "sdk-node-example"])
def test_programmable_source_validation_reports_error_without_render(plugin_workspace, engine):
    if engine == "sdk-node-example" and not shutil.which("node"):
        pytest.skip("Node.js is not installed")
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Invalid source", "engine": engine}
        ).json()
        client.put(
            f"/api/projects/{project['id']}/file",
            json={"path": project["entrypoint"], "content": '{"title": 42}'},
        )
        job = render(client, project["id"])
        assert job["status"] == "failed" and job["artifact"] is None
        assert "title must be a string" in job["log"]
        assert "adapter: prepare" not in job["log"]


def test_adapter_is_imported_only_inside_approved_render(plugin_workspace):
    folder = plugin_workspace / "sdk-python"
    source = folder / "adapter.py"
    original = source.read_text(encoding="utf-8")
    source.write_text(
        "from pathlib import Path\nPath(__file__).with_name('imported.marker').write_text('loaded')\n"
        + original,
        encoding="utf-8",
    )
    marker = folder / "imported.marker"
    with TestClient(studio.app, headers=HEADERS) as client:
        assert client.get("/api/engines").status_code == 200
        assert not marker.exists(), "Registry discovery must not import an external adapter"
        project = client.post(
            "/api/projects", json={"name": "Trusted import", "engine": "sdk-python-example"}
        ).json()
        assert not marker.exists()
        assert render(client, project["id"])["status"] == "succeeded"
        assert marker.read_text() == "loaded"


def test_invalid_adapter_api_is_reported_as_a_failed_job(plugin_workspace):
    adapter = plugin_workspace / "sdk-python" / "adapter.py"
    adapter.write_text(
        "class Adapter:\n    def discover(self): return {'api_version': 999}\n    def render(self, context): context.output.write_text('<svg/>')\n",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Wrong API", "engine": "sdk-python-example"}
        ).json()
        job = render(client, project["id"])
        assert job["status"] == "failed"
        assert "Unsupported programmable adapter API version" in job["log"]


def test_python_adapter_imports_helpers_dataclasses_and_render_settings(plugin_workspace):
    folder = plugin_workspace / "sdk-python"
    (folder / "palette.py").write_text("TEXT_COLOR = 'white'\n", encoding="utf-8")
    (folder / "adapter.py").write_text(
        """from __future__ import annotations
from dataclasses import dataclass
from palette import TEXT_COLOR
@dataclass
class Label:
    text: str
class Adapter:
    def render(self, context):
        assert 'trusted_native' not in context.settings
        label = Label('Helper loaded; ' + context.settings['format'])
        context.output.write_text('<svg xmlns="http://www.w3.org/2000/svg"><text fill="'+TEXT_COLOR+'">'+label.text+'</text></svg>')
""",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Python helper imports", "engine": "sdk-python-example"}
        ).json()
        assert (
            client.patch(
                f"/api/projects/{project['id']}/settings",
                json={"trusted_native": True, "format": ".svg"},
            ).status_code
            == 200
        )
        job = render(client, project["id"])
        assert job["status"] == "succeeded", job["log"]
        assert "Helper loaded; .svg" in client.get(job["artifact"]["url"]).text


def test_cleanup_hook_runs_when_render_raises(plugin_workspace):
    adapter = plugin_workspace / "sdk-python" / "adapter.py"
    adapter.write_text(
        "class Adapter:\n    def render(self, context): raise RuntimeError('example-render-failure')\n    def cleanup(self, context): print('example-cleanup-ran',flush=True)\n",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Cleanup on failure", "engine": "sdk-python-example"}
        ).json()
        job = render(client, project["id"])
        assert job["status"] == "failed" and job["artifact"] is None
        assert "example-render-failure" in job["log"] and "example-cleanup-ran" in job["log"]


def test_programmable_adapter_collects_multiple_artifacts(plugin_workspace):
    adapter = plugin_workspace / "sdk-python" / "adapter.py"
    adapter.write_text(
        """class Adapter:
    def render(self, context):
        context.output.write_text('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle r="12" cx="16" cy="16"/></svg>')
        context.output.with_name('render-note.c2mnote').write_text('A secondary local artifact. <script> remains text.')
    def collect_artifacts(self, context):
        return [context.output, context.output.with_name('render-note.c2mnote')]
""",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Multiple artifacts", "engine": "sdk-python-example"}
        ).json()
        job = render(client, project["id"])
        assert job["status"] == "succeeded", job["log"]
        assert len(job["artifacts"]) == 2
        assert job["artifact"]["preview_capability"] == "image"
        note = next(
            artifact for artifact in job["artifacts"] if artifact["name"] == "render-note.c2mnote"
        )
        assert note["extension"] == ".c2mnote" and note["preview_capability"] == "unknown"
        content = client.get(note["url"])
        assert content.status_code == 200 and "secondary local artifact" in content.text
        assert "sandbox" in content.headers["content-security-policy"]
        viewer = client.get("/api/preview-plugins").json()["viewers"][0]
        assert note["extension"] in viewer["extensions"]


def test_programmable_collected_paths_cannot_escape_output_directory(plugin_workspace):
    adapter = plugin_workspace / "sdk-python" / "adapter.py"
    adapter.write_text(
        """class Adapter:
    def render(self, context):
        context.output.write_text('<svg/>')
    def collect_artifacts(self, context):
        return [context.input]
""",
        encoding="utf-8",
    )
    with TestClient(studio.app, headers=HEADERS) as client:
        project = client.post(
            "/api/projects", json={"name": "Invalid collected path", "engine": "sdk-python-example"}
        ).json()
        job = render(client, project["id"])
        assert job["status"] == "failed" and job["artifact"] is None
        assert "Collected artifact must be a file in the output directory" in job["log"]


def test_registry_returns_invalid_manifest_errors(plugin_workspace):
    invalid = plugin_workspace / "invalid"
    invalid.mkdir()
    manifest = json.loads((plugin_workspace / "sdk-python" / "plugin.json").read_text())
    manifest.update(api_version=999, id="invalid-api-example")
    (invalid / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    with TestClient(studio.app, headers=HEADERS) as client:
        response = client.get("/api/engines").json()
        assert not any(entry["id"] == "invalid-api-example" for entry in response["engines"])
        assert any("api_version" in error["error"] for error in response["errors"])


def declarative_manifest():
    manifest = json.loads((EXAMPLES / "sdk-python" / "plugin.json").read_text())
    manifest.pop("adapter")
    manifest.pop("required_paths")
    manifest.update(
        id="managed-example",
        name="Managed manifest example",
        executable="{python}",
        args=[
            "-c",
            'from pathlib import Path; import sys; Path(sys.argv[2]).write_text(\'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12"/></svg>\')',
            "{input}",
            "{output}",
        ],
    )
    return manifest


def test_manage_manifest_registration_disable_probe_and_remove(plugin_workspace):
    with TestClient(studio.app, headers=HEADERS) as client:
        manifest = declarative_manifest()
        assert client.post("/api/plugins", json={"manifest": manifest}).status_code == 200
        assert client.post("/api/plugins", json={"manifest": manifest}).status_code == 409
        assert (studio.DATA / "plugins" / "managed-example" / "plugin.json").is_file()
        project = client.post(
            "/api/projects", json={"name": "Managed plugin", "engine": manifest["id"]}
        ).json()
        assert client.patch("/api/plugins/managed-example", json={"enabled": False}).json() == {
            "enabled": False
        }
        disabled = client.post(
            f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
        )
        assert disabled.status_code == 400 and "disabled" in disabled.text
        assert (
            client.patch("/api/plugins/managed-example", json={"enabled": True}).status_code == 200
        )
        assert (
            client.post(
                "/api/plugins/managed-example/health", json={"approved_native_execution": False}
            ).status_code
            == 403
        )
        assert client.post(
            "/api/plugins/managed-example/health", json={"approved_native_execution": True}
        ).json()["available"]
        assert render(client, project["id"])["status"] == "succeeded"
        assert client.delete("/api/plugins/sdk-python-example").status_code == 400, (
            "Source directories must not be deleted through registration removal"
        )
        assert client.delete("/api/plugins/managed-example").status_code == 200
        assert not (studio.DATA / "plugins" / "managed-example").exists()
        assert client.delete("/api/plugins/managed-example").status_code == 404
        invalid = declarative_manifest()
        invalid["api_version"] = 2
        assert client.post("/api/plugins", json={"manifest": invalid}).status_code == 400


def test_preview_plugin_discovery_and_sandboxed_html(plugin_workspace):
    with TestClient(studio.app, headers=HEADERS) as client:
        listing = client.get("/api/preview-plugins").json()
        assert listing["errors"] == []
        viewer = next(item for item in listing["viewers"] if item["id"] == "plain-note-viewer")
        assert viewer["mime_types"] == ["application/x-c2m-note"]
        assert viewer["extensions"] == [".c2mnote"]
        response = client.get(viewer["url"])
        assert response.status_code == 200 and response.headers["content-type"].startswith(
            "text/html"
        )
        policy = response.headers["content-security-policy"]
        assert "default-src 'none'" in policy and "sandbox allow-scripts" in policy
        assert "allow-same-origin" not in policy and "connect-src *" not in policy
        assert response.headers["x-content-type-options"] == "nosniff"
        assert "studio-artifact" in response.text and "textContent=text" in response.text
        assert client.get("/api/preview-plugins/missing").status_code == 404


@pytest.mark.parametrize(
    "change",
    [
        {"api_version": 999},
        {"file": "../outside.html"},
        {"file": "missing.html"},
        {"file": "viewer.js"},
    ],
)
def test_invalid_preview_plugins_are_reported(plugin_workspace, change):
    folder = plugin_workspace / "preview-text"
    manifest = json.loads((folder / "preview.json").read_text())
    manifest.update(change)
    (folder / "preview.json").write_text(json.dumps(manifest), encoding="utf-8")
    (plugin_workspace / "outside.html").write_text("<html>outside</html>", encoding="utf-8")
    (folder / "viewer.js").write_text("console.log('no')", encoding="utf-8")
    with TestClient(studio.app, headers=HEADERS) as client:
        listing = client.get("/api/preview-plugins").json()
        assert listing["viewers"] == []
        assert listing["errors"]
        assert client.get("/api/preview-plugins/plain-note-viewer").status_code == 404
