# Verification workflow

Install the studio dependencies from [INSTALLATION.md](INSTALLATION.md), then run these commands from the repository root:

```powershell
npm run check
.\.venv\Scripts\python.exe -m pytest -q
npm audit --audit-level=high
```

On macOS/Linux use `.venv/bin/python -m pytest -q`. `npm run check` runs ESLint with zero allowed warnings, strict TypeScript checks for the frontend/config/browser tests, frontend unit tests, the production build, explicit bundle budgets, and dependency license metadata validation. Python tests cover the API, security boundaries, job lifecycle, projects, plugins, AI protocol handling, and available native engines. Tests requiring absent engine executables are reported as skipped.

For real browser tests, install the optional Chromium test binary separately, then run:

```powershell
npm run test:e2e:install
npm run build
npm run test:e2e
```

Playwright downloads a test browser only when the install command is requested. It does not install Manim, Blender, models, or other engine executables. CI uses `npx playwright install --with-deps chromium` to provision browser system dependencies on its runners.

Each Playwright worker starts a production backend on `127.0.0.1:8766` with a fresh temporary directory for projects, jobs and test plugins. A retry starts a new worker, so registrations and project names from a failed attempt cannot conflict. Run one worker at a time. The fixture refuses an occupied port. Use `STUDIO_PYTHON` to select a Python interpreter if the repository's `.venv` is unavailable. Normal shutdown removes the server and temporary data. An interrupted worker can leave a `c2m-studio-test-*` directory containing test data.

Browser checks include the actual local Monaco editor; source editing/saving/reopening; the external SVG plugin; image controls/download; PDF pages/zoom; STL/OBJ/GLB/GLTF model loading; unsupported-format fallback; Tone non-silent PCM synthesis and persisted WAV; Motion Canvas animated TSX and recorded WebM; p5.js/Three.js painted and animated canvases with both PNG download and persisted PNG history; tabs/autosave; overlapping autosave/manual-save revision serialization; independent per-file undo/redo; source-preserving engine switching; the command palette; and custom plugin registration/enable/disable/removal. The save race test holds a real in-flight PUT while the user continues editing, then verifies successful writes and the final saved content. Generated preview fixtures exercise real artifact files and the normal plugin/render API rather than mocked successful jobs.

The additional regression files exercise the failure paths found during the [QA walkthrough](QA_WALKTHROUGH.md):

- `navigation-regression.spec.ts` checks modal focus isolation/restoration, suppressed background shortcuts, repeated Enter submissions during a held create request, revisiting existing engine entrypoints, delayed file responses, saving dirty source before ZIP export and actionable plugin/engine controls.
- `preview-regression.spec.ts` checks detected GLB content with a generic extension, exact PDF fit before/after resizing, page navigation after a transient canvas failure, and cancellation of pending model/plugin artifact requests when previews are hidden.
- `ai-regression.spec.ts` checks retry after stream errors, chat with no source tab, useful provider-validation errors, offline refresh recovery, explicit structured-edit review, stale-original rejection, successful approved application without rendering and preservation of inactive unsaved drafts. Controlled provider responses make these cases deterministic; review, apply and file operations use the real application APIs. They do not establish local-model generation quality.
- `browser-assets.spec.ts` checks actual imported PNG/embedded GLTF/font decoding in a Three WebGL scene, sampled Tone WAV synthesis/export, SVG rendering in Motion Canvas, typed helper imports, blocked HTTP fetches and asynchronous Three error reporting. `test_browser_file_inputs.py` separately compiles source suffixes and explicit binary/text/JSON imports, and verifies missing asset failure. Packaging tests do not establish runtime decoding for every packaged codec or format.

File-management checks exercise content-based text/asset metadata, safe downloads, explicit collision/revision handling, batch rollback, folder creation and moves, entrypoint protection, binary source rejection, render-busy guards, symlink/junction restrictions and empty-folder ZIP round trips. Windows open-file sharing checks are platform-specific. See [file workflows](FILE_WORKFLOWS.md); absent Blender/OpenSCAD runtimes still prevent live asset-render verification for those engines.

Failure screenshots, videos and traces go to the ignored `test-results/` and `playwright-report/` directories. CI records video and traces on the first retry to reduce overhead during software rendering. Open `npx playwright show-report` to inspect the last report. The core workflow also attaches a successful monochrome UI screenshot to the report.

The CI workflow defines jobs for Windows, macOS, and Linux. Configuring those jobs is not evidence that they have run; local results in this development session apply to Windows. Native engine availability remains environment-dependent.

External AI verification must use deterministic transports or intercepted responses and synthetic keys by default. Exercise native Responses and Messages event streams separately from Chat Completions; verify manual model IDs, preserved mode profiles, explicit external-send approval, stale connection rejection, endpoint/protocol key scoping, no credential echo or plaintext persistence, public HTTPS destination checks, disabled redirects/proxies, abort/error handling and the unchanged edit-review/render-approval boundary. Windows-only DPAPI round trips need a platform-specific test; do not describe a skipped non-Windows case as executed. Do not run paid provider requests or use real credentials as part of the ordinary suite. Live provider/model quality remains a separate, explicitly authorized acceptance exercise.

For a reproducible local measurement, run `npm run benchmark` after building. It uses an independent temporary data directory and port `8767`, writes actual results to [PERFORMANCE.md](PERFORMANCE.md) and `performance-results.json`, and records its hardware/runtime context. Benchmarks are not fabricated CI thresholds.

`npm run licenses` regenerates the committed inventory after dependency changes. Review the diff before committing. `npm run licenses:check` rejects missing license metadata or an npm inventory that no longer matches the lockfile; it does not certify legal compatibility. Read [THIRD_PARTY_LICENSES.md](../THIRD_PARTY_LICENSES.md) for distribution considerations.
