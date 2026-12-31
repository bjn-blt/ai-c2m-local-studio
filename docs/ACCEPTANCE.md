# AI C2M Studio verification record

The following results cover local Windows testing of AI C2M Studio 0.1.0 on 2026-12-31. Earlier integration and installation checks are dated separately. Each result covers the runtimes and environment used for that test. See [testing](TESTING.md) to reproduce the checks and [publishing](PUBLISHING.md) for the release workflow.

## Executed checks

| Check | Recorded local result | Scope |
| --- | --- | --- |
| Clean source checkout | **270 Python tests passed, 39 skipped** | Fresh virtual environment, development requirements and `npm ci` with no optional engines installed in the checkout. `npm run check` and all 46 browser tests passed. |
| Python unit/API/native integration suite | **299 passed, 10 skipped, 1 warning** in 109.29 s | Seven Blender/OpenSCAD cases need missing runtimes. Two Docker cases and one live AI case require opt-in. Starlette warned about the HTTPX test client. |
| Frontend Vitest | **17 passed** | Includes preview registry/bridge, matcher containment, AI parsing and file-language coverage |
| TypeScript / ESLint / production build and bundle budgets | Passed | Local frontend checks; heavy editor/PDF/model code remains lazy |
| Python Ruff lint / formatting; frontend formatting | Passed | Local Python and JavaScript/TypeScript source checks |
| Chromium end-to-end suite | **46 passed** in 2.0 min | Real exports, imported browser-engine assets, file/folder workflow, unsaved changes, viewers and concurrent navigation, save, delete and AI requests |
| Desktop helper tests | **12 passed** | Settings validation, exact-origin navigation, migration rollback, source preservation, trust reset, link exclusion and no overwrite |
| Packaged desktop resources | **13,795 required files, 318.9 MiB**, hashes verified | Relocatable Python/Node, engine libraries, editor and viewer notices, and packaged licenses |
| Packaged application | **5 bundled engines passed** | The unpacked Electron 45.8.3 executable used bundled Node and Python. Three.js, Motion Canvas and Tone.js returned HTML, Typst produced a PDF and p5.js painted a canvas. AI mode controls, isolation and shutdown passed. The installer was built unsigned. |
| Windows installation and executable tests | Passed on 2026-11-19 | Per-user NSIS installation, shortcuts, project migration, five bundled engine outputs, AI controls, renderer isolation and service shutdown. See [QA walkthrough](QA_WALKTHROUGH.md). |
| Real Docker containment/export/cancellation, opt-in | **18 passed** in the November isolation suite | An existing local image exercised restricted mounts, output, networking, API download and cleanup on cancellation. |
| Base Python requirements audit | **0 known vulnerabilities reported** | `pip-audit -r requirements.txt` covers the base requirements. Check separately installed engines and images independently. |
| npm dependency audits | **0 vulnerabilities reported** | Full `npm audit` and production-only `npm audit --omit=dev` after refreshing the development toolchain |
| License metadata inventory | **565 npm packages, 49 Python distributions, 0 unknown** | Declared metadata from the lockfile and local environment. See [third-party notices](../THIRD_PARTY_LICENSES.md). |
| Performance benchmark | Executed on Windows | Raw data and limits in [PERFORMANCE.md](PERFORMANCE.md) / [performance-results.json](performance-results.json) |

The 2026-11-19 run passed 301 Python tests with 8 skips when both Docker cases were enabled using an existing local image. The live AI starter experiment is recorded separately below.

The [QA walkthrough](QA_WALKTHROUGH.md) preserves the earlier live Manim/Typst navigation and records the latest p5 render/file-import checks and concrete failures corrected by regression coverage. Browser AI regressions use controlled provider responses with real review/apply/file APIs; they do not count as successful generation by the installed local model.

## The ten initial engines

All ten are registered with templates, dependency detection, source/output contracts, logs/errors, export paths, examples and tests. The current desktop package includes five engine runtimes; optional local installations make eight available on this development machine. Availability on another machine depends on the package inventory and optional installations. See the [desktop guide](DESKTOP.md).

| Engine | Implemented behavior | Actual evidence / remaining acceptance |
| --- | --- | --- |
| Manim Community | Native Python Scene selection, draft settings, headless MP4/PNG/GIF export | Installed; real media tests, API preview/export tests, syntax-error reporting and cancellation/temporary-media tests execute in the native suite |
| Motion Canvas | Native TSX generators and `makeProject` imports, real Player/Stage playback, PNG and WebM export | Actual bundling/API tests; Chromium test evaluates changing animation frames and records/persists a real WebM. Recording is real-time/video-only, not deterministic upstream MP4 export |
| Blender Python | Headless `bpy` scene evaluation, PNG/MP4/GLB/BLEND export | Adapter/argument/error/configuration tests exist. Blender is **not installed**, so real PNG/MP4/GLB tests are **skipped**; no local render-verification claim |
| Three.js | Native ES modules bundled with actual Three.js; WebGL HTML and PNG snapshots | Real bundle/API tests and Chromium WebGL execution: painted pixels and changing frames, PNG download signature/dimensions, persisted PNG bytes, image preview and history. Browser-player runtime errors remain separate from bundle success |
| p5.js | Native global-mode JavaScript with actual p5 runtime; canvas HTML and PNG snapshots | Real bundle/API tests and Chromium canvas execution: painted pixels and changing frames, PNG download signature/dimensions, persisted PNG bytes, image preview and history. No fabricated image/video substitute |
| Mermaid | Actual CLI/browser rendering with strict monochrome theme, malformed-source errors | Installed CLI/local headless shell; SVG/PNG/PDF and mathematical-expression render tests execute |
| Typst | CLI or separate binding, project-relative source/assets; PDF and first-page SVG/PNG | Installed binding; real format, multi-page behavior and invalid-source tests execute |
| OpenSCAD | Native CLI settings and STL/3MF/PNG formats | Adapter/structured-command tests exist. OpenSCAD is **not installed**, so real three-format tests are **skipped**; STL viewer tests use a separate real STL fixture |
| Tone.js | Actual `Tone.Offline` synthesis, waveform/playback, 16-bit PCM WAV download/history export | Actual bundle/API/WAV codec tests; Chromium test checks nonzero rendered samples and persists a real WAV. Browser output is not inferred from HTML compilation |
| FFmpeg | Actual input assets, validated video/audio filters, MP4/WebM/WAV/GIF processing | Installed optional binary; real output-signature, non-silent audio, filter-validation and API export tests execute |

See [ENGINE_CATALOG.md](ENGINE_CATALOG.md) and each engine guide for exact scope. Browser exports generated after the server job join persistent history through the checked export API. A failed browser scene can leave a successful HTML-build job with a separate runtime error; the UI reports that distinction. No AI visual-quality assessment is claimed.

## Requirements matrix

| Original brief | Current implementation and evidence | Status / limit |
| --- | --- | --- |
| §1 Local, code-first, optional AI, no account/cloud dependency | Native source files, local browser shell, loopback backend, local AI default; explicit external AI is optional and has no automatic fallback. Core E2E observes no external requests during the tested SVG workflow | Implemented/locally tested. External Send intentionally transmits selected context; native source or independently configured local services can also make network requests |
| §2 Independent engines, preview and plugins | Declarative engine registry, content-based artifact recognition, universal viewer registry, separate engine/preview SDKs | Implemented; external standard-SVG and new-format preview examples/tests demonstrate the separation |
| §3 Lightweight stack | React/Vite/TS, Monaco, Lucide, Python/FastAPI/Pydantic/asyncio; filesystem metadata and SSE | Implemented. Plain CSS/small components deliberately replace optional Tailwind/shadcn; no database/state service needed |
| §4 Exactly ten first-party integrations | Ten maintained manifests/wrappers and ten portable example directories | Implemented; eight dependency-available locally, two native render acceptances conditional on installation |
| §5 Declarative plugins | Validated versioned manifests, argument arrays, dependency/version/environment checks, modes, formats, working directory, timeouts and resource/permission declarations | Implemented; declarations are not general native OS permission enforcement |
| §5 Programmable SDK | Python protocol/context/base adapter and Node runner/context; optional lifecycle hooks, multiple collected artifacts and API-version rejection | Implemented/tested. Normal render calls relevant lifecycle hooks; explicit runner operations expose the remainder. Forced termination cannot guarantee a cancel/cleanup hook runs |
| §5 Plugin settings/discovery | Built-in, repository, managed, per-user and configured directories; inspect errors/versions, enable/disable, add manifest, remove app-managed registration | API and UI tests exist. Source plugin directories are intentionally removed by filesystem operations, not by the managed-registration delete action |
| §5 Future engine catalog | All requested candidate groups listed separately | Documented only; not installed or advertised as supported |
| §6 Image/video/audio/PDF/model/browser viewers | Image pan/zoom/fit/original; media controls/speed/loop/fullscreen; local PDF.js navigation/zoom; STL/OBJ/GLB/embedded GLTF orbit/fit/wireframe; isolated HTML | Actual viewer tests use real fixture files and browser runtimes. Browser codec support and supported signature detection limit formats; external model dependency packages are not automatically imported |
| §6 Unknown output and preview extensions | Unknown metadata/download fallback, React registrations, external `preview.json` HTML viewer | Unit/API/browser cases exist. A native “open external application” control and automatic unsupported-codec conversion are not implemented; export remains available |
| §6 Artifact contract/history | Safe IDs, MIME/extension/size/time/engine/capability, detected content, primary/additional artifacts, browser media persistence | API tests cover signature mismatch, safe downloads and additional artifacts; history survives restart |
| §6 Preview updates | Last successful preview retained, async job status, trusted/debounced auto preview for eligible browser engines | Implemented. Browser source changes rebuild an isolated document; general incremental engine hot-module updates are not promised |
| §7 Monochrome professional IDE | Neutral surfaces/editor tokens/active controls, searchable folder/source/asset explorer, file tabs, console, engine/output/mode controls, commands, hideable/resizable panels | UI color assertions and workflow tests exist. Model selection lives in the AI panel rather than occupying the top toolbar |
| §7 Monaco and keyboard use | Local workers, syntax selected per file, JS/TS/JSON language services, independent source/undo models, highlighting/completion/diagnostics/search and keyboard actions | Implemented. Binary assets never enter editable models. Native Python/SCAD/Typst API intelligence is not a separate language-server integration |
| §8 Local AI | Ollama discovery/streaming, ten-engine guidance, explain/generate/debug/starter prompts; selected source/relevant files/errors and provider abstraction | Deterministic tests pass. Actual qwen discovery/streaming worked; reliable multi-file starter generation is **not verified** with the installed 2B model |
| Subsequent external AI support | Separate Local/External profiles, native OpenAI Responses/Anthropic Messages, Gemini/custom HTTPS compatibility, manual external model IDs, explicit destination/context-aware Send, backend-only scoped keys and optional Windows DPAPI remembering | Protocol/security checks use synthetic keys and controlled responses. No paid provider inference, real account/model access or output-quality result is claimed; no local-to-external fallback |
| §8 Safe AI file changes | Review originals/replacements, draft-only single file or approved multi-file apply, revision/engine conflict checks, bounded paths/content, rollback, trust revocation, no automatic job | Unit/API tests verify denial before approval, no writes on conflict, rollback, no render jobs and cleared trust. Not crash-atomic against power loss/external native writers |
| §8 Optional AI iteration | User may ask for a fix after inspecting errors, review it and separately render | Manual approved loop supported. An autonomous render/retry agent and automated visual-quality evaluator are not implemented and are not required optional features |
| §9 Project management | New/open/save/autosave/rename/duplicate/recent projects; folder explorer, reviewed batch file/folder/drop import, collision/revision checks, move/delete/entrypoint actions, read-only asset preview, templates and empty-folder ZIP portability | Backend checks cover content classification, paths, rollback, busy/entrypoint guards and conflicts. Browser cases cover drafts, navigation, import review and safe previews; refresh/close warnings activate only for unsaved source drafts. Exact aliases/assets/path contracts are in [FILE_WORKFLOWS.md](FILE_WORKFLOWS.md); native/codec limits remain |
| §10 Local service/file protections | Loopback/origin/host/header checks, safe paths and archives, portable filename validation, case-insensitive managed-dependency folder guards, revision-aware saves, confined artifact retrieval, active SVG/HTML isolation | Executed security/API tests; personal local service, not an authenticated multi-user server |
| §10 Rendering lifecycle | Single-slot queue, source snapshots, unique outputs, supersession, timeout/cancellation, bounded logs, cleanup, crash recovery, Windows job objects/POSIX groups | Unit/API/native tests execute. Process-group/job lifetime controls do not grant native filesystem/network isolation |
| §10 Stronger isolation | Optional Docker execution for a manifest declaring a local image/entrypoint | Real containment/export/cancellation tests passed for one selected existing image; no automatic pull or universal prebuilt images for all ten engines. See [DOCKER.md](DOCKER.md) |
| §11 Performance | Lazy editor/PDF/model modules, render-on-demand, unchanged-input cache, debounced auto preview, SSE, bounded concurrency | Actual Windows benchmark recorded. No claimed Blender/Manim/AI latency or cross-platform performance guarantee; cache is not a reproducible-build system |
| §12 Local launch | `npm run studio` builds as needed, checks ports, starts production single origin, opens URL; `--dev` available | Local launch/build tested; optional dependencies never installed at startup |
| Standalone desktop | Windows x64 Electron shell, bundled Node/Python and render libraries, per-user data, NSIS installer, shortcuts and migration helper | The November installation copied six projects without changing originals. See [desktop access](DESKTOP.md). |
| §13 Open-source release preparation | MIT license, contribution and security policies, documentation, examples, tests, CI, ignore rules and dependency inventory | See [release checklist](PUBLISHING.md) for publication and binary distribution checks. |
| §14 Testing | Unit/API/native smoke/browser/build/lint/type checks and audits; dependency-dependent skips | Executed local results above. Configured GitHub Actions across three OSes has not been run/published from this session |
| §15–17 End-to-end definition of success | Edit native code, approve execution, see real supported media, persist source/history, export, extend engines/viewers | Core features implemented with real test evidence. Remaining environmental acceptance covers absent Blender/OpenSCAD and local small-model starter quality; registration/implemented features are distinguished from those conditional tests |

## Live local AI result

Three real structured-starter requests ran against the already installed `qwen3.5:2b`. Responses streamed. One used harmless `./` path prefixes, now normalized safely; another supplied invalid filenames and an invalid p5 API call; a subsequent constrained request reached the model output limit. The isolated validation stopped before application/rendering. No user project was overwritten, and no automatic execution occurred.

The protocol/parser, reviewed edits and separately approved render path are covered deterministically. A complete live multi-file starter followed by approved rendering did **not** pass with that model. Final prompt/schema changes improve consistency but were not followed by more inference attempts. The app rejects invalid/truncated proposals and reports runtime errors; it does not guarantee model-generated code correctness. See [OLLAMA.md](OLLAMA.md) and opt-in `tests/test_ai_live.py`.

External AI support does not replace that local-model result. Its protocol, destination and credential handling are verified without paid calls using controlled transports/responses and synthetic keys. External providers receive enabled context only through an explicit Send and apply their own account, billing and retention policies. No external output-quality acceptance has been executed.

## Test evidence locations

| Evidence | Files |
| --- | --- |
| Core API, paths, errors, history/cancel/restart | `tests/test_api.py`, `tests/test_jobs.py`, `tests/test_project_actions.py` |
| Native media | `tests/test_native_engines.py`, `tests/test_ffmpeg.py`, `tests/test_mermaid.py`, `tests/test_typst.py`, `tests/test_openscad.py` |
| Browser engine compilation / WAV encoding | `tests/test_engines.py`, `tests/test_browser_engines.py` |
| Source aliases, imported assets and nested engine paths | `tests/test_browser_file_inputs.py`, `tests/test_file_types.py`, `tests/e2e/browser-assets.spec.ts`, `tests/e2e/p5-project-files.spec.ts` |
| File metadata/import transactions/move/delete/entrypoints and editor workflows | `tests/test_project_files.py`, `tests/e2e/file-workflow.spec.ts`, `frontend/fileLanguage.test.ts` |
| Extensibility and artifact collection | `tests/test_plugin_sdk.py`, `examples/plugins/`, `plugins/svg-example/` |
| AI protocols, approval, revisions, rollback | `tests/test_ai.py`, `tests/test_ai_edits.py`, `frontend/ai.test.ts` |
| Optional real model | `tests/test_ai_live.py` |
| Optional containers | `tests/test_isolation.py`, `backend/isolation.py` |
| UI/viewers/exports | `tests/e2e/studio.spec.ts`, `tests/e2e/preview-regression.spec.ts`, `frontend/preview.test.ts`, `frontend/preview-frame.test.ts` |
| Navigation/focus/save/export regressions | `tests/e2e/navigation-regression.spec.ts` |
| AI retry/provider errors/review/apply/draft protection | `tests/e2e/ai-regression.spec.ts` |
| External AI protocols, keys, destination/status races and context review | `tests/test_ai_external.py`, `tests/e2e/ai-external.spec.ts` |
| Build/audits/licenses/performance | `scripts/check-bundle.mjs`, `scripts/licenses.mjs`, `scripts/benchmark.mjs`, `.github/workflows/ci.yml` |

## Remaining acceptance work

1. Install explicitly selected Blender and OpenSCAD runtimes and run their actual media/API cases; record versions and environment.
2. Obtain a usable reviewed structured starter from a suitable installed local model, apply it through the UI, and explicitly render/inspect it. Retain the failed 2B-model evidence rather than replacing it with mocked success.
3. Run the configured Windows/macOS/Linux CI matrix after the repository is published; validate platform-specific native dependencies separately.
4. Enable GitHub private vulnerability reporting on the public repository. Review each binary distribution and its notices separately.

Additional features such as deterministic Motion Canvas MP4 rendering, universal browser asset packaging, native language servers, external-application launch and automatic codec conversion remain explicit scope extensions, not hidden controls or claimed completed workflows.
