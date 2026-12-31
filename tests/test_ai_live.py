"""Opt-in integration with an already installed local model; never downloads one."""

import asyncio
import json
import os
import re

import httpx
import pytest

from backend import ai
from backend import app as studio


@pytest.mark.asyncio
@pytest.mark.skipif(
    os.environ.get("STUDIO_TEST_OLLAMA") != "1",
    reason="Set STUDIO_TEST_OLLAMA=1 to exercise an installed local model",
)
async def test_real_ollama_structured_starter_approval_and_separate_render(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path)
    monkeypatch.setattr(studio, "PROJECTS", tmp_path / "projects")
    monkeypatch.setattr(ai, "provider_settings", lambda: ai.ProviderConfig())
    async with ai.client() as provider:
        try:
            models = await ai.discover_models(provider)
        except httpx.HTTPError:
            pytest.skip("Ollama is unavailable")
    model = os.environ.get("STUDIO_TEST_MODEL", "qwen3.5:2b")
    if model not in models:
        pytest.skip(f"The requested local model {model} is not installed")
    async with studio.lifespan(studio.app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=studio.app),
            base_url="http://127.0.0.1:8765",
            headers={"x-studio-request": "1"},
            timeout=180,
        ) as session:
            created = await session.post(
                "/api/projects", json={"name": "Isolated live AI validation", "engine": "p5"}
            )
            assert created.status_code == 200, created.text
            project = created.json()
            root = studio.project_dir(project["id"])
            original = (root / "main.js").read_text("utf-8")
            await session.patch(
                f"/api/projects/{project['id']}/settings", json={"trusted_native": True}
            )
            prompt = (
                "Return exactly one JSON object with an edits array containing exactly two files: main.js and README.md. "
                "main.js must be a tiny complete p5 global-mode sketch: setup creates a 640 by 400 canvas; "
                "draw paints background(8), stroke(255), noFill and a centered circle. "
                "README.md must contain one sentence describing the sketch. "
                "Use complete file contents in each edit content string, no external assets, no imports, no explanation."
            )
            response = await session.post(
                "/api/ai/chat",
                json={
                    "model": model,
                    "intent": "starter",
                    "messages": [{"role": "user", "content": prompt}],
                    "context": {
                        "engine": "p5",
                        "language": "javascript",
                        "file": "main.js",
                        "source": original,
                        "output": "text/html",
                    },
                },
            )
            events = [json.loads(line) for line in response.text.splitlines()]
            assert events[-1].get("done") is True, events[-1]
            assert not any(event.get("error") for event in events), events
            answer = "".join(event.get("content", "") for event in events)
            blocks = re.findall(r"```(?:json)?\s*\n([\s\S]*?)\n```", answer)
            assert len(blocks) <= 1, answer
            proposal = json.loads(blocks[0] if blocks else answer)
            for edit in proposal["edits"]:
                while edit["path"].startswith("./"):
                    edit["path"] = edit["path"][2:]
            assert {edit["path"] for edit in proposal["edits"]} == {"main.js", "README.md"}, answer
            edits = [
                {
                    "path": edit["path"],
                    "content": edit["content"],
                    "expected_original": original if edit["path"] == "main.js" else None,
                }
                for edit in proposal["edits"]
            ]
            endpoint = f"/api/ai/projects/{project['id']}/apply"
            assert (await session.post(endpoint, json={"edits": edits})).status_code == 403
            assert (root / "main.js").read_text("utf-8") == original
            assert not studio.JOBS
            applied = await session.post(
                endpoint, json={"approved": True, "expected_engine": "p5", "edits": edits}
            )
            assert applied.status_code == 200, applied.text
            assert not studio.read_project(root)["settings"]["trusted_native"]
            assert not studio.JOBS  # generation and approved edits never trigger rendering
            run = await session.post(
                f"/api/projects/{project['id']}/render", json={"approved_native_execution": True}
            )
            assert run.status_code == 200, run.text
            for _ in range(300):
                job = (await session.get("/api/jobs/" + run.json()["id"])).json()
                if job["status"] in {"succeeded", "failed", "cancelled"}:
                    break
                await asyncio.sleep(0.05)
            assert job["status"] == "succeeded", job["log"]
            assert job["artifact"]["mime"] == "text/html"
            assert (root / "README.md").is_file()
            print(
                f"Live model {model}: streamed structured starter, denied unapproved write, approved two files, revoked trust, no automatic render, explicit p5 bundle succeeded."
            )
