# Local and external AI

The optional **AI assistant** defaults to **Local** mode with Ollama at `http://127.0.0.1:11434`. Start Ollama separately and install a chat model yourself; the studio never downloads models. Select an installed local model and send a prompt. Responses stream as they arrive. The studio remains usable when no AI service is running.

Local and External keep separate provider settings, endpoints and model selections. Switching modes does not rewrite the other profile, and failure never silently switches to a different provider or mode.

## Local setup

Choose Ollama or a local server implementing OpenAI-compatible `GET /models` and streaming `POST /chat/completions`, then save its base URL. For a compatible local runtime, a typical base is `http://127.0.0.1:1234/v1`. Local URLs must use HTTP on `127.0.0.1`, `localhost` or `[::1]`. Refresh discovers installed models; Ollama discovery excludes identifiable cloud aliases, remote-backed models and embedding-only models. An independently configured local service may itself proxy requests elsewhere, so an offline requirement must include its configuration.

## External setup

Select **External**, choose the API protocol and check the complete base URL before entering a provider API key. Enter a model ID available to your account; the studio does not require or automatically query an external model catalog. Saving settings does not generate a response. Review the destination, model, selected source/files/errors and usage-charge notice, then explicitly send your prompt.

| Provider choice | Protocol and base URL | Notes |
| --- | --- | --- |
| OpenAI | Native Responses, `https://api.openai.com/v1` | Streams typed Responses events; the studio requests `store: false` |
| Anthropic | Native Messages, `https://api.anthropic.com/v1` | Uses the Messages streaming protocol, not a Chat Completions translation |
| Gemini | OpenAI-compatible Chat Completions, `https://generativelanguage.googleapis.com/v1beta/openai` | Uses Google's documented compatibility endpoint; it does not implement the full native Gemini API |
| Custom compatible provider | OpenAI-compatible Chat Completions at an explicitly entered HTTPS base | Compatibility and model access depend on that server; protocol support is not a guarantee for every vendor |

External requests go from the local backend to the selected provider. Sending transmits your prompt, conversation history, engine guidance and enabled context to that destination. External model status uses the saved configuration and manual model ID rather than making a paid inference or automatically querying a catalog. Provider pricing, limits, retention and account policies apply. `store: false` disables Responses object storage requested through that API; it is not a blanket zero-retention guarantee. The studio does not estimate or cap provider charges.

Both modes disable redirects and proxy environment variables. External endpoints require HTTPS and reject embedded credentials, query strings and fragments. Keys are scoped to the full normalized endpoint and protocol: changing the host, path or API kind cannot reuse the previous endpoint's key. The visible connection identity accompanies each external chat; if another tab changes the destination before sending, the request is rejected rather than sent to the newly selected endpoint. There is no automatic fallback from local inference to a paid provider.

## API keys

Keys stay in backend process memory by default. They are not returned by configuration/model APIs, written to project files, stored in browser local/session storage or included in portable project ZIPs. The input necessarily holds a key briefly while you enter it; the browser sends it only to the local backend and clears it after saving. A backend restart requires re-entry for a session-only key.

On Windows, an explicit remember option encrypts the key with the current user's Windows DPAPI before storing it in the studio's credential file. It is separate from ordinary provider settings and projects. Other platforms use session-only keys; there is no plaintext persistence fallback. Forgetting a key removes the active endpoint's retained credential. DPAPI protects data at rest against other accounts; it does not protect a running process from software already operating as your user, and encrypted credentials are not a portable backup. See [security](SECURITY.md).

## Context and review

**Generate**, **Explain**, **Debug error** and **Starter project** prepare useful prompts. Each of the ten first-party engines has a baseline API guide. Registered manifest `api_guidance` is read as declarative data and supplied too; its adapter-specific API details take precedence over generic examples, never over approval/privacy rules. Custom guidance is capped at 20,000 characters and the combined guide at 24,000; reading it does not import or probe a plugin. The active source is included by default; selection, render errors and up to six relevant files are explicit choices. Source context is limited to 180,000 characters. Additional files are read only when selected; the app does not send entire projects automatically.

For one fenced source block, compare the original and proposed versions and choose **Apply to editor**. It updates an unsaved draft. A change to the file, project or engine invalidates that proposal.

For multiple files, the model can return one fenced JSON block (a raw JSON object is accepted too). Ollama starter requests use its JSON-schema output constraint:

```json
{"edits":[{"path":"main.js","content":"complete reviewed source"},{"path":"lib/palette.js","content":"export const ink = '#ffffff';"}]}
```

The review panel shows each original and replacement. **Apply approved files** creates or replaces up to 12 project files. Existing files must have been included as context; proposed new files must still be absent. Original versions are captured by the studio, never trusted from model output. The backend validates every path and revision before committing, stages the complete edit set, and rolls back on write failures. It refuses hidden metadata, traversal, symbolic links and edits during an active render. Approval also clears remembered native execution trust. Applying never runs a command or starts rendering.

The transaction protects against conflicting studio requests and ordinary I/O failures. A machine/process crash during a multi-file commit, or an independent native process rewriting the same files, is outside its atomicity guarantee. Save or back up important source before large changes.

The provider abstraction normalizes text streams; malformed, truncated and token-limited responses are reported as errors and do not become editable proposals. External providers do not gain filesystem tools or permission to execute engine code. The same review and separate render approval apply in both modes.

Protocol references: [Ollama API](https://github.com/ollama/ollama/blob/main/docs/api.md), [OpenAI Responses streaming](https://developers.openai.com/api/docs/guides/streaming-responses), [Responses storage behavior](https://developers.openai.com/api/docs/guides/migrate-to-responses), [Anthropic Messages](https://platform.claude.com/docs/en/api/messages/create), [Anthropic streaming](https://platform.claude.com/docs/en/build-with-claude/streaming), [Gemini OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai), [Windows DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata).

## Validation limits

External protocol/security checks use deterministic transports and synthetic keys; no paid external inference or real credential validation is claimed. See [TESTING.md](TESTING.md) and the current [acceptance record](ACCEPTANCE.md) for executed results.

Validation on 2026-10-28: deterministic tests cover local discovery/streaming, both provider protocols, bounded context, approved multi-file application, stale revisions, write rollback, path rejection and native trust revocation. Three live structured-starter attempts with the installed `qwen3.5:2b` streamed successfully but produced invalid filenames/code or reached the model output limit. They were stopped before applying files; a live structured starter followed by approved rendering has not passed with that model. The opt-in test `STUDIO_TEST_OLLAMA=1 python -m pytest tests/test_ai_live.py -s` records this model-dependent acceptance separately. Model output needs human review; the app does not guarantee generated code correctness or retry execution automatically.
