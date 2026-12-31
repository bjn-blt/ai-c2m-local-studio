import json

import httpx
import pytest
from fastapi import FastAPI

from backend import ai


@pytest.fixture
def application(monkeypatch):
    monkeypatch.setattr(ai, "provider_settings", lambda: ai.ProviderConfig())
    app = FastAPI()
    app.include_router(ai.router)
    return app


def test_provider_configuration_stays_on_loopback():
    from pydantic import ValidationError

    for url in [
        "https://127.0.0.1:11434",
        "http://example.com",
        "http://127.0.0.1.evil.invalid",
        "http://user@localhost",
        "http://127.0.0.1?target=external",
        "file:///tmp/model",
        "http://localhost:bad",
    ]:
        with pytest.raises(ValidationError):
            ai.ProviderConfig(base_url=url)
    assert (
        ai.ProviderConfig(base_url="http://127.0.0.1:1234/v1/").base_url
        == "http://127.0.0.1:1234/v1"
    )
    assert ai.ProviderConfig(base_url="http://[::1]:1234/v1").base_url == "http://[::1]:1234/v1"


def test_engine_guidance_and_selected_context_are_explicit():
    assert set(ai.ENGINE_GUIDANCE) == {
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
    body = ai.ChatRequest(
        model="local",
        messages=[{"role": "user", "content": "Fix"}],
        intent="debug",
        context={
            "engine": "tone",
            "selected_source": "const selected = true;",
            "files": [{"path": "notes.js", "content": "export const notes = [];"}],
            "error": "Render failed",
        },
    )
    text = ai.provider_messages(body)[0]["content"]
    assert "Tone.Offline" in text and "selected = true" in text and "notes.js" in text
    assert "expected revision" not in text
    assert "never automatically runs" in text
    assert "12 create/replace edits" in text


def test_custom_manifest_guidance_reaches_ai_without_importing_or_probing(tmp_path, monkeypatch):
    from backend import app as studio

    folder = tmp_path / "plugins" / "custom-guide"
    folder.mkdir(parents=True)
    marker = folder / "plugin-was-executed"
    (folder / "adapter.py").write_text(
        "raise RuntimeError('Adapter must never be imported for AI guidance')\n", encoding="utf-8"
    )
    manifest = {
        "api_version": 1,
        "id": "custom-guide",
        "name": "Custom guide",
        "version": "1",
        "license": "MIT",
        "language": "python",
        "input_extension": ".py",
        "output_extension": ".svg",
        "output_mime": "image/svg+xml",
        "adapter": {"runtime": "python", "file": "adapter.py"},
        "dependency_probe": ["{python}", "-c", f"open({str(marker)!r}, 'w').write('executed')"],
        "api_guidance": "Use the custom draw_symbol(size=64) API to export SVG.",
        "installation": "Test only",
        "template": "",
    }
    (folder / "plugin.json").write_text(json.dumps(manifest), encoding="utf-8")
    monkeypatch.setattr(studio, "PLUGIN_DIRS", [folder.parent])
    body = ai.ChatRequest(
        model="local",
        messages=[{"role": "user", "content": "Generate"}],
        context={"engine": "custom-guide"},
    )
    text = ai.provider_messages(body)[0]["content"]
    assert "draw_symbol(size=64)" in text
    assert "never over studio approval" in text
    assert not marker.exists()


def test_manifest_guidance_keeps_generic_reference_and_has_a_hard_limit(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from backend import app as studio

    custom = "Adapter-specific instruction. " * 1000
    monkeypatch.setattr(
        studio, "plugins", lambda: ({"p5": (SimpleNamespace(api_guidance=custom), tmp_path)}, [])
    )
    text = ai.engine_guidance("p5")
    assert text.index("Adapter-specific instruction") < text.index("Generic engine reference")
    assert "createCanvas" in text
    assert len(text) <= 24000


@pytest.mark.asyncio
async def test_openai_compatible_local_provider_normalizes_sse(application, monkeypatch):
    seen = []
    config = ai.ProviderConfig(kind="openai-compatible", base_url="http://127.0.0.1:1234/v1")
    monkeypatch.setattr(ai, "provider_settings", lambda: config)

    async def local_server(request):
        seen.append(request)
        if request.url.path == "/v1/models":
            return httpx.Response(200, json={"data": [{"id": "local-chat"}, {"id": "embed-small"}]})
        return httpx.Response(
            200,
            text='data: {"choices":[{"delta":{"content":"Working"},"finish_reason":null}]}\n\ndata: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
        )

    monkeypatch.setattr(
        ai,
        "client",
        lambda: httpx.AsyncClient(
            base_url=config.base_url + "/", transport=httpx.MockTransport(local_server)
        ),
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        assert (await session.get("/api/ai/models")).json() == {
            "available": True,
            "models": ["local-chat"],
            "connection_id": ai.connection_id(config),
        }
        response = await session.post(
            "/api/ai/chat",
            json={"model": "local-chat", "messages": [{"role": "user", "content": "Hi"}]},
        )
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"content": "Working"},
        {"done": True},
    ]
    assert seen[-1].url.path == "/v1/chat/completions"
    assert json.loads(seen[-1].content)["stream"] is True


@pytest.mark.asyncio
async def test_model_length_limit_is_not_a_complete_proposal(application, monkeypatch):
    async def provider(request):
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "x"}]})
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"capabilities": ["completion"]})
        return httpx.Response(
            200, text='{"message":{"content":"partial"},"done":true,"done_reason":"length"}\n'
        )

    monkeypatch.setattr(
        ai,
        "client",
        lambda: httpx.AsyncClient(base_url=ai.OLLAMA_URL, transport=httpx.MockTransport(provider)),
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            "/api/ai/chat", json={"model": "x", "messages": [{"role": "user", "content": "Hi"}]}
        )
    events = [json.loads(line) for line in response.text.splitlines()]
    assert "output limit" in events[-1]["error"]
    assert not any(item.get("done") for item in events)


@pytest.mark.asyncio
async def test_provider_configuration_persists_without_replacing_other_settings(
    application, monkeypatch, tmp_path
):
    from backend import app as studio
    from backend.plugin_management import settings, save_settings

    monkeypatch.setattr(studio, "DATA", tmp_path)
    save_settings({"disabled_plugins": ["example"]})
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.put(
            "/api/ai/provider",
            json={"kind": "openai-compatible", "base_url": "http://localhost:1234/v1"},
        )
        assert response.status_code == 200
        assert (
            await session.put(
                "/api/ai/provider", json={"kind": "ollama", "base_url": "http://remote.invalid"}
            )
        ).status_code == 422
    assert settings()["disabled_plugins"] == ["example"]
    assert settings()["ai_provider"]["kind"] == "openai-compatible"


@pytest.mark.asyncio
async def test_local_models_and_stream(application, monkeypatch):
    requests = []

    async def ollama(request):
        requests.append(request)
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "local-model"}]})
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"capabilities": ["completion"]})
        return httpx.Response(
            200,
            text="\n".join(
                [
                    json.dumps({"message": {"content": "Hello "}, "done": False}),
                    json.dumps({"message": {"content": "world"}, "done": True}),
                ]
            ),
        )

    monkeypatch.setattr(
        ai,
        "client",
        lambda: httpx.AsyncClient(base_url=ai.OLLAMA_URL, transport=httpx.MockTransport(ollama)),
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        assert (await session.get("/api/ai/models")).json() == {
            "available": True,
            "models": ["local-model"],
            "connection_id": ai.connection_id(ai.ProviderConfig()),
        }
        response = await session.post(
            "/api/ai/chat",
            json={
                "model": "local-model",
                "messages": [{"role": "user", "content": "Explain"}],
                "context": {"engine": "p5", "source": "const x = 1"},
            },
        )
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"content": "Hello "},
        {"content": "world"},
        {"done": True},
    ]
    assert all(str(req.url).startswith("http://127.0.0.1:11434/") for req in requests)
    payload = json.loads(requests[-1].content)
    assert payload["stream"] is True
    assert "const x = 1" in payload["messages"][0]["content"]


@pytest.mark.asyncio
async def test_unavailable_and_stream_failure(application, monkeypatch):
    async def offline(request):
        raise httpx.ConnectError("offline", request=request)

    monkeypatch.setattr(
        ai,
        "client",
        lambda: httpx.AsyncClient(base_url=ai.OLLAMA_URL, transport=httpx.MockTransport(offline)),
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        assert (await session.get("/api/ai/models")).json() == {
            "available": False,
            "models": [],
            "connection_id": ai.connection_id(ai.ProviderConfig()),
        }
        response = await session.post(
            "/api/ai/chat",
            json={"model": "local-model", "messages": [{"role": "user", "content": "Hi"}]},
        )
        assert "Cannot reach Ollama" in json.loads(response.text)["error"]
        assert (
            await session.post("/api/ai/chat", json={"model": "x", "messages": []})
        ).status_code == 422


@pytest.mark.asyncio
async def test_truncated_stream_is_not_success(application, monkeypatch):
    async def truncated(request):
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "x"}]})
        if request.url.path == "/api/show":
            return httpx.Response(200, json={"capabilities": ["completion"]})
        return httpx.Response(200, text='{"message":{"content":"partial"},"done":false}\n')

    monkeypatch.setattr(
        ai,
        "client",
        lambda: httpx.AsyncClient(base_url=ai.OLLAMA_URL, transport=httpx.MockTransport(truncated)),
    )
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://test"
    ) as session:
        response = await session.post(
            "/api/ai/chat", json={"model": "x", "messages": [{"role": "user", "content": "Hi"}]}
        )
    events = [json.loads(line) for line in response.text.splitlines()]
    assert events[0] == {"content": "partial"}
    assert "unexpectedly" in events[-1]["error"]


def test_cloud_and_embedding_models_are_not_offered():
    assert ai.local_models(
        {
            "models": [
                {"name": "local", "capabilities": ["completion"]},
                {"name": "embed", "capabilities": ["embedding"]},
                {"name": "remote:cloud"},
                {"name": "remote-cloud:latest"},
                {"name": "proxy", "remote_host": "example.org"},
            ]
        }
    ) == ["local"]


@pytest.mark.asyncio
async def test_model_details_exclude_embedding_and_remote(monkeypatch):
    async def provider(request):
        if request.url.path == "/api/tags":
            return httpx.Response(
                200, json={"models": [{"name": "chat"}, {"name": "embed"}, {"name": "remote"}]}
            )
        model = json.loads(request.content)["model"]
        details = {
            "chat": {"capabilities": ["completion"]},
            "embed": {"capabilities": ["embedding"]},
            "remote": {"capabilities": ["completion"], "remote_host": "example.org"},
        }
        return httpx.Response(200, json=details[model])

    async with httpx.AsyncClient(
        base_url=ai.OLLAMA_URL, transport=httpx.MockTransport(provider)
    ) as session:
        assert await ai.discover_models(session) == ["chat"]
