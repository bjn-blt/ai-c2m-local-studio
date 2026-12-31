# Architecture

## Runtime and storage

The default launcher serves a built React/Vite/TypeScript interface and FastAPI API from one loopback origin at `127.0.0.1:8765`. The development option runs Vite at port 5173 with an API proxy. Monaco, PDF.js and the Three.js model viewer load on demand. Browser engine libraries are bundled only when their projects are rendered. Plain CSS and small React components keep the monochrome IDE compact; Tailwind, shadcn/ui, a global state library and a database are not required for this implementation.

Filesystem storage defaults to `studio-data/`, configurable with `STUDIO_DATA_DIR`. Each project contains native source/assets, a versioned `.studio.json` manifest and `.renders/<job-id>/` history. The manifest records identity, engine, entrypoint, timestamps and render/trust settings. A portable ZIP exports source and a sanitized manifest; imports clear execution trust. Duplicates copy saved source and omit render history. Per-user preferences and managed plugin registrations remain separate from project source.

The file-tree API supplies checked paths, text/asset classification, detected preview metadata and revisions for files/folders. Reviewed batch imports, folder creation, moves and deletions reject stale revisions, preserve entrypoint identity during moves and roll back ordinary storage failures. Source/asset replacement never implies execution. Read-only file previews reuse universal viewers while preventing uploaded HTML from becoming an interactive render. Engine manifests declare accepted entrypoint aliases separately from advisory asset extensions and file guidance. See [file workflows](FILE_WORKFLOWS.md) for limits and path contracts.

## Three extension layers

| Layer | Responsibility | Main implementation |
| --- | --- | --- |
| Engines | Native source or validated instructions to artifacts | `engines/*/plugin.json`, `backend/app.py`, adapter wrappers |
| Universal preview | Artifact format/capability to a viewer | `backend/artifacts.py`, `frontend/preview.tsx`, `frontend/previews/` |
| Plugins | Discover and configure engine and independent preview extensions | `backend/plugin_management.py`, `backend/plugin_sdk.py`, `backend/preview_plugins.py` |

A new SVG-producing engine automatically uses the existing image viewer. It does not add an engine-specific case to preview components. A genuinely new format can supply a separate `preview.json` and isolated HTML viewer, or trusted application code can call `registerPreview`. See [plugin development](PLUGIN_DEVELOPMENT.md) and [preview system](PREVIEW_SYSTEM.md).

Engine directories include exactly the requested ten adapters. `plugins/svg-example` is an external extensibility example, not an eleventh first-party engine. Additional Python/Node SDK and preview examples live under `examples/plugins/` and are discovered only when put in configured plugin directories.

## Render lifecycle

1. The API validates project identity, paths, engine availability, output format, mode and explicit execution approval. It never imports external adapter modules merely to enumerate manifests.
2. Source/assets and the selected manifest/mode produce an input fingerprint. An unchanged automatic request can reuse an existing successful artifact. Explicit Run requests can force a fresh render.
3. A new job cancels an obsolete job for the same project, copies source/assets into a unique work snapshot and enters the single-render queue. Hidden state and project `node_modules` are omitted.
4. The executor starts an argument array without a shell, in the snapshot or output directory as configured. SSE publishes changed job state/logs; log retention is bounded. The last successful preview remains visible while work runs.
5. A timeout, Stop action, superseding render or server shutdown terminates the process tree. Windows uses kill-on-close job objects where assignment succeeds, with a taskkill fallback; POSIX uses process groups. An optional Windows memory hint can limit a job's memory. These controls do not restrict native filesystem or network access.
6. Successful outputs are checked by signatures or structured content, assigned detected MIME/capability metadata and persisted with job records. Programmable adapters can collect additional files confined to the output directory. Browser exports join the same artifact history after independent validation.
7. Work snapshots are removed after terminal jobs. On restart, terminal history is restored and interrupted records become failed jobs. Native programs may still create files outside these managed directories under the native trust model.

The fingerprint covers visible project content, adapter manifest, selected format and mode. It does not prove reproducibility of external tools, assets outside the project, randomness or native dependency upgrades; use an explicit fresh run after those changes. Copying a project is an execution snapshot, not an OS sandbox or a transactional lock against unrelated native processes changing files during copying.

Optional [Docker execution](DOCKER.md) is selected explicitly for a plugin with a configured local image/entrypoint. The launcher never pulls images. The container receives read-only source/plugin mounts, a read-only root filesystem and writable job output, no external network interface, dropped capabilities/no-new-privileges and fixed CPU/pid/memory/tmpfs limits. Studio cancellation removes its named container. Real containment/export/cancellation tests passed using an already present image; this is separate from the native job-object lifecycle and is not a claim that all ten engines have tested container images.

## Plugin SDK

Version-1 declarative manifests describe executable argument arrays, supported formats/modes, dependencies, environment, working directory, timeouts, resource hints and permission declarations. Version-1 programmable adapters run in child processes. Python uses `RenderContext`/`EngineAdapter`/`BaseAdapter`; Node uses the matching adapter runner and documented context contract. Render is required; discovery, health, capability, project creation, validation, preparation, cancellation, artifact collection and cleanup have optional hooks.

The normal runner invokes discovery, health, validation, preparation, render, collection and cleanup. Other hook operations are available through the runner's explicit operation interface. Studio cancellation remains process-tree termination; a plugin cancel hook is not guaranteed to run after forced termination. Permission declarations describe intent and do not enforce an OS capability boundary. API version mismatches are rejected. The SDK is small and versioned; future breaking changes require an explicit version transition.

## Preview and browser execution

The detector recognizes known image/audio/video/PDF/model signatures and structured SVG/HTML/GLTF. Declared MIME and filename alone cannot force arbitrary text into an active built-in viewer. Unrecognized content remains downloadable, and an explicitly installed preview extension may handle its format. Signature checks are identification, not full structural validation or malware scanning.

Interactive HTML runs in an opaque iframe with scripts/downloads allowed and same-origin access omitted. Response CSP permits `data:`/`blob:` fetches and fonts for embedded samples/models/assets while blocking HTTP(S) network connections and forms. Three/Motion Canvas/Tone compile explicit asset imports through shared data-URL/text loaders; p5 packages literal referenced assets, declared computed-path assets and explicit classic helpers. A narrow message bridge checks the current frame source, payload shape and size. It persists recognized image/audio/video/document/model exports and records runtime errors. Preview code never executes directly in the studio application's DOM.

Tone.js HTML runs `Tone.Offline`, generates actual PCM WAV and exposes native audio playback. Motion Canvas HTML runs real generator scenes through its Player/Stage and captures real-time video-only WebM. A server-side HTML build is recorded separately from browser runtime errors; it does not imply successful audio synthesis, animation or visual quality.

## Optional local and external AI

The provider abstraction separates Local and External profiles. Local defaults to Ollama and also supports loopback HTTP OpenAI-compatible servers. External is explicitly selected and uses native OpenAI Responses, native Anthropic Messages, Gemini's OpenAI-compatible endpoint or a custom HTTPS Chat Completions service. Protocol adapters normalize text deltas and completion/error states rather than treating different wire formats as interchangeable. External model IDs can be entered manually; no vendor model/version is hardcoded as universally available.

Non-secret endpoint/model/generation settings persist separately for the two modes. Keys default to a backend-only session map scoped by full normalized endpoint and protocol. Optional Windows DPAPI encryption persists a separate credential record, never a plaintext key in ordinary settings or project source. Public profiles expose presence/storage status only. An external chat names the visible connection identity; a concurrent endpoint change causes rejection before outbound contact, and an accepted request snapshots its configuration and corresponding credential. There is no automatic provider fallback.

Local destinations remain loopback HTTP. External destinations require HTTPS and validated public addresses; a pinned transport connects to the validated address with hostname/TLS preservation. Both disable proxy environment variables and redirects. Requests pass through the local backend, never directly from the browser to the provider. The external UI identifies the destination, chosen context and possible charges before explicit Send. AI remains off the rendering path when unused. Context consists of engine guidance and explicitly chosen source, selection, files and errors within bounded limits.

Single-file suggestions become editor drafts. Structured proposals display per-file originals/replacements; the apply API validates all original revisions before staged writes, rolls back ordinary write failures and revokes remembered native trust. It never creates render jobs. Multi-file application is not crash-atomic across a machine failure or unrelated native writers. These rules apply to every provider. See [AI setup](OLLAMA.md) and [credential/privacy boundaries](SECURITY.md).

## Scope of verification

Windows is the local verification platform. Cross-platform paths, POSIX process groups and a Windows/macOS/Linux CI matrix exist, but configuration is not evidence that those hosted jobs ran. Native Blender/OpenSCAD integration remains conditional on installing those tools. Security and acceptance limits are recorded in [SECURITY.md](SECURITY.md) and [ACCEPTANCE.md](ACCEPTANCE.md).
