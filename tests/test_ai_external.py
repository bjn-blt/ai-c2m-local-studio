"""External AI protocols and credential boundaries, with no paid/network calls."""

import json
import os
from types import SimpleNamespace

import httpcore
import httpx
import pytest
from fastapi import FastAPI
from pydantic import ValidationError

from backend import ai, ai_credentials
from backend import app as studio


KEY = "synthetic-private-api-key-do-not-expose"


@pytest.fixture
def application(tmp_path, monkeypatch):
    monkeypatch.setattr(studio, "DATA", tmp_path)
    application = FastAPI()
    application.include_router(ai.router)
    return application


def external_config(kind="openai-responses", **overrides):
    return {
        "mode": "external",
        "kind": kind,
        "base_url": "https://api.example.com/v1",
        "model": "manual-chat-model",
        "api_key": KEY,
        **overrides,
    }


def chat_body(config):
    return {
        "model": "manual-chat-model",
        "provider_id": config["connection_id"],
        "messages": [{"role": "user", "content": "Explain this sketch"}],
        "context": {"engine": "p5", "source": "function setup(){createCanvas(640,400);}"},
    }


def session(application):
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://studio.test"
    )


def frames(*items):
    return "".join(
        "data: " + (item if isinstance(item, str) else json.dumps(item)) + "\n\n" for item in items
    )


@pytest.mark.parametrize(
    "url",
    [
        "http://api.example.com/v1",
        "https://127.0.0.1/v1",
        "https://10.0.0.1/v1",
        "https://169.254.169.254/v1",
        "https://[::1]/v1",
        "https://[::ffff:127.0.0.1]/v1",
        "https://user:password@api.example.com/v1",
        "https://api.example.com/v1?key=hidden",
        "https://api.example.com/v1#hidden",
        "https://localhost/v1",
        "https://api.example.com/v1%0dheader",
    ],
)
def test_external_endpoint_validation(url):
    with pytest.raises(ValidationError):
        ai.ProviderConfig(mode="external", kind="openai-responses", base_url=url)


@pytest.mark.asyncio
async def test_configuration_validation_never_echoes_submitted_credentials(application):
    async with session(application) as client:
        for update in [
            {"base_url": "https://user:" + KEY + "@api.example.com/v1"},
            {"base_url": "https://api.example.com:" + KEY},
            {"api_key": KEY + "\ninvalid"},
            {"temperature": {"secret": KEY}},
            {"kind": KEY},
            {"unexpected_field": KEY},
        ]:
            response = await client.put("/api/ai/provider", json=external_config(**update))
            assert response.status_code == 422, response.text
            assert KEY not in response.text
            assert '"input"' not in response.text and '"ctx"' not in response.text


@pytest.mark.asyncio
async def test_profiles_keys_and_endpoint_scoping(application, tmp_path):
    async with session(application) as client:
        configured = await client.put("/api/ai/provider", json=external_config())
        assert configured.status_code == 200, configured.text
        initial = configured.json()
        assert initial["has_api_key"] and initial["key_storage"] == "session"
        assert initial["profiles"]["local"]["base_url"] == ai.OLLAMA_URL
        assert configured.headers["cache-control"] == "no-store"
        assert KEY not in configured.text
        stored = (tmp_path / "settings.json").read_text("utf-8")
        assert KEY not in stored and "api_key" not in stored
        changed = await client.put(
            "/api/ai/provider",
            json=external_config(api_key="", base_url="https://other.example.com/v1"),
        )
        assert not changed.json()["has_api_key"]
        changed_kind = await client.put(
            "/api/ai/provider", json=external_config(kind="anthropic", api_key="")
        )
        assert not changed_kind.json()["has_api_key"]
        local = await client.put(
            "/api/ai/provider",
            json={
                "mode": "local",
                "kind": "openai-compatible",
                "base_url": "http://localhost:1234/v1",
                "model": "local-chat",
            },
        )
        assert local.json()["profiles"]["external"]["kind"] == "anthropic"
        assert local.json()["model"] == "local-chat"
        restored = await client.put("/api/ai/provider", json=external_config(api_key=""))
        assert (
            restored.json()["has_api_key"]
            and restored.json()["connection_id"] == initial["connection_id"]
        )
        assert restored.json()["profiles"]["local"]["model"] == "local-chat"
        forgotten = await client.put(
            "/api/ai/provider", json=external_config(api_key="", clear_api_key=True)
        )
        assert not forgotten.json()["has_api_key"] and forgotten.json()["key_storage"] == "none"
        assert KEY not in (tmp_path / "settings.json").read_text("utf-8")
        response = await client.get("/api/ai/provider")
        assert response.headers["cache-control"] == "no-store" and KEY not in response.text


@pytest.mark.asyncio
async def test_external_models_are_manual_and_do_not_make_model_listing_calls(
    application, monkeypatch
):
    def unexpected_client():
        pytest.fail("External model discovery must not make a network request")

    monkeypatch.setattr(ai, "client", unexpected_client)
    async with session(application) as client:
        await client.put("/api/ai/provider", json=external_config(api_key=""))
        missing = await client.get("/api/ai/models")
        assert missing.json()["available"] is False and missing.json()["error"]
        await client.put("/api/ai/provider", json=external_config())
        response = await client.get("/api/ai/models")
        assert response.json() == {
            "available": True,
            "models": [],
            "manual": True,
            "connection_id": ai.connection_id(ai.provider_settings()),
        }
        assert response.headers["cache-control"] == "no-store"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kind,stream",
    [
        (
            "openai-compatible",
            frames(
                {"choices": [{"delta": {"content": "Hello"}, "finish_reason": None}]},
                {"choices": [{"delta": {}, "finish_reason": "stop"}]},
                "[DONE]",
            ),
        ),
        (
            "openai-responses",
            frames(
                {"type": "response.output_text.delta", "delta": "Hello"},
                {"type": "response.completed", "response": {"status": "completed", "output": []}},
            ),
        ),
        (
            "anthropic",
            frames(
                {"type": "message_start", "message": {}},
                {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hello"}},
                {"type": "message_delta", "delta": {"stop_reason": "end_turn"}},
                {"type": "message_stop"},
            ),
        ),
    ],
)
async def test_native_and_compatible_protocols_stream_with_server_side_auth(
    application, monkeypatch, kind, stream
):
    seen = []

    async def upstream(request):
        seen.append(request)
        return httpx.Response(200, text=stream, headers={"content-type": "text/event-stream"})

    monkeypatch.setattr(ai, "PublicTransport", lambda: httpx.MockTransport(upstream))
    async with session(application) as client:
        config = (await client.put("/api/ai/provider", json=external_config(kind))).json()
        response = await client.post("/api/ai/chat", json=chat_body(config))
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"content": "Hello"},
        {"done": True},
    ]
    assert KEY not in response.text and len(seen) == 1
    request = seen[0]
    payload = json.loads(request.content)
    assert payload["model"] == "manual-chat-model" and payload["stream"] is True
    assert KEY not in request.content.decode() and "createCanvas" in request.content.decode()
    if kind == "anthropic":
        assert request.url.path == "/v1/messages"
        assert request.headers["x-api-key"] == KEY
        assert request.headers["anthropic-version"] == ai.ANTHROPIC_VERSION
        assert "authorization" not in request.headers
        assert "temperature" not in payload and payload["max_tokens"] == 8192
        assert payload["messages"][0]["role"] == "user" and isinstance(payload["system"], str)
    else:
        assert request.headers["authorization"] == "Bearer " + KEY
        assert "x-api-key" not in request.headers
        if kind == "openai-responses":
            assert request.url.path == "/v1/responses" and payload["store"] is False
            assert "temperature" not in payload and payload["max_output_tokens"] == 8192
            assert payload["input"][0]["role"] == "system"
        else:
            assert request.url.path == "/v1/chat/completions" and payload["max_tokens"] == 8192
            assert "temperature" not in payload


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "kind,stream",
    [
        (
            "openai-compatible",
            frames(
                {"choices": [{"delta": {"content": "partial"}, "finish_reason": "length"}]},
                "[DONE]",
            ),
        ),
        (
            "openai-compatible",
            frames({"choices": [{"delta": {"refusal": "no"}, "finish_reason": "stop"}]}, "[DONE]"),
        ),
        (
            "openai-compatible",
            frames({"choices": [{"delta": {"content": "partial"}, "finish_reason": None}]}),
        ),
        ("openai-compatible", frames({"error": {"message": KEY}})),
        (
            "openai-responses",
            frames(
                {
                    "type": "response.incomplete",
                    "response": {"incomplete_details": {"reason": "max_output_tokens"}},
                }
            ),
        ),
        ("openai-responses", frames({"type": "response.refusal.delta", "delta": KEY})),
        (
            "openai-responses",
            frames({"type": "response.failed", "response": {"error": {"message": KEY}}}),
        ),
        ("openai-responses", frames({"type": "response.output_text.delta", "delta": "partial"})),
        (
            "anthropic",
            frames(
                {"type": "message_delta", "delta": {"stop_reason": "max_tokens"}},
                {"type": "message_stop"},
            ),
        ),
        (
            "anthropic",
            frames(
                {"type": "message_delta", "delta": {"stop_reason": "refusal"}},
                {"type": "message_stop"},
            ),
        ),
        (
            "anthropic",
            frames(
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn", "stop_details": {"type": "refusal"}},
                },
                {"type": "message_stop"},
            ),
        ),
        ("anthropic", frames({"type": "error", "error": {"message": KEY}})),
        (
            "anthropic",
            frames(
                {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "partial"}},
                {"type": "message_stop"},
            ),
        ),
    ],
)
async def test_incomplete_refused_or_failed_protocols_never_complete_a_proposal(
    application, monkeypatch, kind, stream
):
    monkeypatch.setattr(
        ai,
        "PublicTransport",
        lambda: httpx.MockTransport(lambda request: httpx.Response(200, text=stream)),
    )
    async with session(application) as client:
        config = (await client.put("/api/ai/provider", json=external_config(kind))).json()
        response = await client.post("/api/ai/chat", json=chat_body(config))
    events = [json.loads(line) for line in response.text.splitlines()]
    assert events[-1].get("error") and not any(item.get("done") for item in events)
    assert KEY not in response.text


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [302, 400, 401, 403, 429, 500])
async def test_http_errors_and_redirects_are_sanitized(application, monkeypatch, status):
    requests = []

    def upstream(request):
        requests.append(request)
        return httpx.Response(
            status, json={"error": KEY}, headers={"location": "https://other.example.com/"}
        )

    monkeypatch.setattr(ai, "PublicTransport", lambda: httpx.MockTransport(upstream))
    async with session(application) as client:
        config = (await client.put("/api/ai/provider", json=external_config())).json()
        response = await client.post("/api/ai/chat", json=chat_body(config))
    assert len(requests) == 1 and json.loads(response.text)["error"]
    assert KEY not in response.text and '"done"' not in response.text


@pytest.mark.asyncio
async def test_stale_or_missing_destination_identity_rejected_before_network(
    application, monkeypatch
):
    monkeypatch.setattr(
        ai, "client", lambda: pytest.fail("A stale destination must not be contacted")
    )
    async with session(application) as client:
        initial = (await client.put("/api/ai/provider", json=external_config())).json()
        missing = chat_body(initial)
        del missing["provider_id"]
        assert (await client.post("/api/ai/chat", json=missing)).status_code == 409
        await client.put(
            "/api/ai/provider", json=external_config(base_url="https://other.example.com/v1")
        )
        assert (await client.post("/api/ai/chat", json=chat_body(initial))).status_code == 409


@pytest.mark.asyncio
async def test_anthropic_intermediate_usage_delta_does_not_end_generation(application, monkeypatch):
    stream = frames(
        {"type": "message_delta", "delta": {}, "usage": {"output_tokens": 1}},
        {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Complete"}},
        {"type": "message_delta", "delta": {"stop_reason": "end_turn"}},
        {"type": "message_stop"},
    )
    monkeypatch.setattr(
        ai,
        "PublicTransport",
        lambda: httpx.MockTransport(lambda request: httpx.Response(200, text=stream)),
    )
    async with session(application) as client:
        config = (await client.put("/api/ai/provider", json=external_config("anthropic"))).json()
        response = await client.post("/api/ai/chat", json=chat_body(config))
    assert [json.loads(line) for line in response.text.splitlines()] == [
        {"content": "Complete"},
        {"done": True},
    ]


@pytest.mark.asyncio
async def test_inflight_request_keeps_its_original_destination_and_key(application, monkeypatch):
    seen = []

    async def upstream(request):
        seen.append(request)
        # Simulate another tab switching the global connection after this request started.
        async with session(application) as other_tab:
            await other_tab.put(
                "/api/ai/provider",
                json=external_config(
                    base_url="https://other.example.com/v1", api_key="another-key"
                ),
            )
        return httpx.Response(
            200,
            text=frames(
                {"type": "response.output_text.delta", "delta": "Original connection"},
                {"type": "response.completed", "response": {"status": "completed", "output": []}},
            ),
        )

    monkeypatch.setattr(ai, "PublicTransport", lambda: httpx.MockTransport(upstream))
    async with session(application) as client:
        config = (await client.put("/api/ai/provider", json=external_config())).json()
        response = await client.post("/api/ai/chat", json=chat_body(config))
    assert json.loads(response.text.splitlines()[-1]) == {"done": True}
    assert len(seen) == 1 and seen[0].url.host == "api.example.com"
    assert seen[0].headers["authorization"] == "Bearer " + KEY


@pytest.mark.asyncio
async def test_local_connection_never_sends_an_external_key(application, monkeypatch):
    seen = []

    async def upstream(request):
        seen.append(request)
        return httpx.Response(200, json={"data": [{"id": "local-chat"}]})

    original_client = ai.client

    def local_client():
        result = original_client()
        assert "authorization" not in result.headers and "x-api-key" not in result.headers
        return httpx.AsyncClient(
            base_url="http://localhost:1234/v1/",
            transport=httpx.MockTransport(upstream),
            headers=result.headers,
        )

    monkeypatch.setattr(ai, "client", local_client)
    async with session(application) as client:
        await client.put("/api/ai/provider", json=external_config())
        await client.put(
            "/api/ai/provider",
            json={
                "mode": "local",
                "kind": "openai-compatible",
                "base_url": "http://localhost:1234/v1",
            },
        )
        assert (await client.get("/api/ai/models")).json()["models"] == ["local-chat"]
        rejected = await client.put("/api/ai/provider", json={"api_key": KEY})
        assert rejected.status_code == 400 and KEY not in rejected.text
    assert all("authorization" not in item.headers for item in seen)


@pytest.mark.asyncio
async def test_public_dns_is_pinned_and_private_or_mixed_results_are_rejected(monkeypatch):
    connected = []

    async def connect(self, host, port, timeout=None, local_address=None, socket_options=None):
        connected.append(host)
        return SimpleNamespace(host=host)

    async def public_dns(*args, **kwargs):
        return [(2, 1, 6, "", ("8.8.8.8", 443))]

    monkeypatch.setattr(httpcore.AnyIOBackend, "connect_tcp", connect)
    monkeypatch.setattr(ai.anyio, "getaddrinfo", public_dns)
    backend = ai.PublicNetworkBackend()
    assert (await backend.connect_tcp("api.example.com", 443, timeout=1)).host == "8.8.8.8"
    assert connected == ["8.8.8.8"]
    for addresses in [
        ["127.0.0.1"],
        ["8.8.8.8", "10.0.0.1"],
        ["169.254.169.254"],
        ["100.64.0.1"],
        ["224.0.0.1"],
    ]:

        async def unsafe_dns(*args, **kwargs):
            return [(2, 1, 6, "", (address, 443)) for address in addresses]

        monkeypatch.setattr(ai.anyio, "getaddrinfo", unsafe_dns)
        with pytest.raises(httpcore.ConnectError):
            await backend.connect_tcp("api.example.com", 443, timeout=1)
    assert connected == ["8.8.8.8"]


@pytest.mark.asyncio
async def test_client_ignores_proxy_environment_and_disallows_redirects(application, monkeypatch):
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:9191")
    config = ai.ProviderConfig(
        mode="external", kind="openai-responses", base_url="https://api.example.com/v1"
    )
    token = ai._REQUEST_PROVIDER.set(ai.ProviderSnapshot(config, KEY))
    try:
        async with ai.client() as client:
            assert client._trust_env is False and client.follow_redirects is False
            assert isinstance(client._transport._pool._network_backend, ai.PublicNetworkBackend)
            assert not client._mounts
    finally:
        ai._REQUEST_PROVIDER.reset(token)


@pytest.mark.skipif(os.name != "nt", reason="Windows user-bound DPAPI credential storage")
@pytest.mark.asyncio
async def test_windows_dpapi_roundtrip_retention_and_forget(application, tmp_path):
    async with session(application) as client:
        configured = await client.put("/api/ai/provider", json=external_config(remember_key=True))
        assert configured.status_code == 200, configured.text
        assert configured.json()["key_storage"] == "encrypted"
        sealed = tmp_path / "ai-credentials.json"
        assert KEY not in sealed.read_text("utf-8")
        assert KEY not in (tmp_path / "settings.json").read_text("utf-8")
        # Simulate a fresh process: remembered keys must decrypt without memory.
        for identity in list(ai_credentials._SESSION):
            if identity[0] == str(tmp_path.resolve()):
                del ai_credentials._SESSION[identity]
        reloaded = await client.get("/api/ai/provider")
        assert reloaded.json()["has_api_key"] and reloaded.json()["key_storage"] == "encrypted"
        identity = ai_credentials.scope("openai-responses", "https://api.example.com/v1")
        assert ai_credentials.get(tmp_path, identity) == (KEY, "encrypted")
        assert ai_credentials.get(
            tmp_path, ai_credentials.scope("anthropic", "https://api.example.com/v1")
        ) == (None, "none")
        kept = await client.put(
            "/api/ai/provider", json=external_config(api_key="", model="another-model")
        )
        assert kept.json()["key_storage"] == "encrypted"
        await client.put(
            "/api/ai/provider", json={"mode": "local", "kind": "ollama", "base_url": ai.OLLAMA_URL}
        )
        assert ai_credentials.get(tmp_path, identity) == (KEY, "encrypted")
        forgotten = await client.put(
            "/api/ai/provider", json=external_config(api_key="", clear_api_key=True)
        )
        assert not forgotten.json()["has_api_key"] and ai_credentials.get(tmp_path, identity) == (
            None,
            "none",
        )
        assert identity not in json.loads(sealed.read_text("utf-8"))["keys"]


@pytest.mark.asyncio
async def test_remember_unavailable_is_explicit_and_never_saves_plaintext(
    application, monkeypatch, tmp_path
):
    monkeypatch.setattr(ai_credentials, "remember_available", lambda: False)
    async with session(application) as client:
        response = await client.put("/api/ai/provider", json=external_config(remember_key=True))
        assert response.status_code == 400 and KEY not in response.text
        assert not (tmp_path / "ai-credentials.json").exists()
        assert (await client.get("/api/ai/provider")).json()["remember_available"] is False
