# Navigation and regression testing — 2026-11-08

The live application at `http://127.0.0.1:8765/` was navigated through the in-app browser using separate QA projects. The earlier 2026-10-29 walkthrough created and rendered a real Manim starter, opened project history, changed engines, rendered a real Typst PDF, exercised document controls, and inspected settings and keyboard navigation. The 2026-11-08 pass rendered a real p5 starter and imported SVG and Markdown files through the file-review workflow. Existing user projects were preserved. Automated checks use isolated temporary project directories.

## Issues reproduced and corrected

| Area | Failure | Correction and evidence |
| --- | --- | --- |
| Dialog navigation | Keyboard focus stayed behind dialogs or escaped with Shift+Tab; global render shortcuts still ran | Native modal dialogs isolate the workspace, cycle keyboard focus, restore the opener and focus text fields. Dialogs suppress background shortcuts. Browser regression covers both directions, Escape and Ctrl+Enter. |
| Command palette | Enter could activate a restored toolbar button after executing the command, toggling a panel twice | Handled Enter events prevent browser default activation. The existing tabs/engine/palette workflow verifies preview toggling happens once. |
| Form submission | Enter did not submit project/file forms; repeated submissions could create duplicate projects | Forms submit from the keyboard; pending form actions share one request and disable their submit button. A held real create request proves only one project is submitted. |
| Engine switching | Revisiting an engine attempted to recreate an existing starter and failed with an overwrite error | Existing engine entrypoints are selected. Returning through p5 → SVG → p5 → SVG preserves source. The same failure was reproduced and verified fixed through Manim/Typst navigation. |
| File navigation | A slower earlier file response could replace the file clicked most recently | Navigation requests are versioned; stale responses are ignored. A deliberately delayed real file request verifies the final selected tab and source. |
| ZIP export | An export could contain the saved version while the editor held newer changes | Export waits for all drafts to save. A browser download test verifies ZIP bytes and current source with autosave off. |
| Plugin settings | Source-installed plugins showed an unusable Remove action | The registry reports whether a registration is app-managed, and the UI shows removal only for those registrations. |
| Editor saves | Deleted, binary or directory replacements could be overwritten or cause a server error | Revision conflicts reject the save and preserve external data; path errors return actionable responses. |
| Engine templates | A missing asset or storage failure could leave a partly changed project | Template destinations are validated before writing; failures roll back new files and preserve the manifest and existing assets. |
| Archives and registration | Malformed ZIPs, path collisions, orphan registrations, reserved IDs or malformed settings could trigger server errors | Inputs are validated, conflicts are reported and partial projects/registrations are not created. Twenty-eight focused backend regressions cover these cases. |
| AI retry and empty editor | A failed stream left an empty assistant turn that prevented retry; closing all tabs broke chat | Failed turns are removed, the prompt can be retried, and chat no longer fetches an empty file path. |
| AI errors and application | Provider validation hid useful errors; applying structured edits could discard an inactive unsaved draft | Errors retain actionable validation details; competing actions are disabled during application; unsaved target drafts block the write. Browser cases use deterministic model responses with real review/apply/file APIs and verify no automatic rendering. |
| Models | Valid GLB content with a generic extension selected the wrong loader | Model loader selection follows detected MIME. A real GLB artifact named with a generic extension loads through the same viewer. |
| PDF | Fit width subtracted padding twice; an error removed the canvas and prevented recovery | Fit follows the actual padded viewport; the canvas remains available and page navigation/retry recovers. Browser checks include resizing and an injected canvas failure. |
| Preview lifetime | Hidden model/plugin viewers left requests running; a broken custom matcher could crash selection | Requests abort on unmount, late results are ignored and faulty matchers are contained. Browser cancellation tests and registry unit tests pass. |
| Delayed export | A media export completing after project navigation could replace the new project's preview | Completion checks the active project before changing preview/history. |
| Browser refresh/close | A browser reload or closed tab could silently discard unsaved source drafts | The browser's native unload warning is registered only while source drafts are dirty and removed when those drafts are saved. Inactive dirty tabs are included. |
| Portable filenames | Client-side validation did not reject all invalid Windows filename characters | File destinations now reject wildcard/colon/quote characters, hidden or reserved names, trailing periods/spaces and parent traversal before submission. Backend validation remains authoritative. |
| Managed folders on Windows | Mixed-case names could bypass the dependency-folder guard on a case-insensitive filesystem | Listing and file operations compare protected path segments without case distinctions. A backend regression verifies mixed-case dependency paths remain hidden, inaccessible and unchanged. |

## Browser/workflow verification, 2026-11-08

- Full Python suite, with both Docker integrations explicitly enabled against the existing local test image: **291 passed, 8 skipped** in 85.91 seconds. File transactions, source aliases, nested asset paths and case-insensitive managed-folder protection are included. Seven absent Blender/OpenSCAD cases and one live-AI opt-in remain skipped. The existing upstream Starlette/httpx deprecation warning remains.
- Complete frontend unit suite: **17 passed**.
- Complete Chromium aggregate: **46 passed** in 2.6 minutes, including imported browser-engine assets, file/folder workflows, held navigation/delete races and dirty-only browser reload warnings.
- TypeScript, ESLint, Ruff, formatting, production build, bundle budgets and license-metadata checks passed.
- Fresh npm and Python requirements audits report zero known vulnerabilities. The npm result includes a temporary `minimatch` 11.0.1 override for the development lint chain, documented in [Security](SECURITY.md#dependency-maintenance); application runtime packages were unchanged. The inventory contains 300 npm and 49 Python packages, with no unknown license metadata.

No engine/model downloads or external publication were performed. AI error/review tests use controlled responses rather than claiming that the installed small model can reliably generate complete projects. Platform and optional-engine limits in [ACCEPTANCE.md](ACCEPTANCE.md) remain unchanged.

![Live Manim rendering walkthrough](images/studio-walkthrough.jpg)

## Local and external AI extension, 2026-10-29

The live application was navigated through Local, OpenAI, Anthropic, Google Gemini and custom endpoint controls alongside the existing Manim project. The interface remains monochrome and the default saved connection remains local. The setup view below is ready for the user's provider key and model ID; no real credential was entered or paid inference performed.

New regressions cover secret-free validation and configuration responses, endpoint/protocol key scoping, actual Windows DPAPI encryption/decryption and forgetting, native Responses/Messages and compatible streams, sanitized authentication/quota errors, truncation/refusals, public DNS pinning, and immutable request destinations. Browser cases exercise real configuration APIs with synthetic keys and controlled chat responses, preserve the local profile, verify explicit context/review, and delay a status response while another tab changes the destination. This caught and fixed a stale status warning that could describe the wrong connection. Local parsing/size failures also abort their request stream.

A credential-free request through the public HTTPS transport reached OpenAI's models endpoint and received the expected HTTP 401. This checks DNS/TLS transport, not account access or model generation. TypeScript/build/bundle checks, lint/formatting, dependency consistency, license metadata and both base dependency audits passed.

![Local and external AI provider setup](images/external-ai-setup.jpg)

## Source and asset file workflows, 2026-10-29

The explorer now handles folders, editable source and binary assets together. Batch file/folder import and drag-and-drop preserve relative paths, review destinations and default existing files to Skip. Explicit replacements, moves and deletions check revisions; ordinary storage failures roll back changes. Entrypoint moves update the manifest, entrypoint deletion is blocked, and portable ZIPs retain empty folders. Imported HTML stays non-executable; supported assets use read-only viewers, while text formats retain per-file syntax, drafts and undo.

Independent review found navigation/draft races around pending project loads, deletions and delayed AI trust updates. Busy dialogs now prevent dismissal, project loading checks source generations, and delayed project state updates check the active navigation before committing. The file-workflow browser cases include held responses, dirty-draft protection, entrypoint moves, import collisions, download bytes, safe HTML and SVG source/preview switching. The final aggregate counts are recorded above.

Engine contracts now separate accepted source aliases from advisory asset types. Three/Motion Canvas/Tone explicitly bundle module assets; p5 preserves global-mode source with literal referenced assets, declared computed paths and classic helpers. The four executed browser-asset checks verify imported PNG/embedded GLTF/TTF in real Three WebGL pixels, sampled WAV synthesis/export in Tone, imported SVG in Motion Canvas and asynchronous Three error reporting. Embedded data/blob fetches and fonts work while HTTP remains blocked. Compilation alone is not counted as successful decoding of every packaged format.

See [FILE_WORKFLOWS.md](FILE_WORKFLOWS.md) for exact source suffixes, path rules, limits and examples. Blender/OpenSCAD asset rendering remains unverified locally because those runtimes are absent; native tool behavior, browser codecs and external-resource model graphs retain their existing limits.

## Product QA, 2026-11-08

A separate QA project was created in the live production app, a real p5 starter
was rendered, and SVG/Markdown files were imported through the review dialog.
The SVG asset was renamed and previewed alongside the rendered p5 scene;
Markdown opened with its own source language. Reopening the saved project kept
the files and preview available. The inspected browser log contained no errors
or warnings, and the interface retained its black, white and gray theme.

The new QA fixes protect dirty drafts from browser reload/close, reject invalid
filename characters before submission, and close the Windows letter-case bypass
around managed dependency folders. These add to the earlier held-response
navigation/delete protection and file import/preview regressions.

![Live file import, SVG asset preview and p5 render](images/file-workflow.jpg)

## Windows desktop package, 2026-11-19

The desktop edition includes its own Electron window, Node runtime and relocatable Python runtime. The current package includes Three.js, p5.js, Tone.js, Motion Canvas and Typst; Manim, Blender, OpenSCAD, Mermaid, FFmpeg and AI services remain separately configured installations. The service binds to loopback, selects another private port if its preferred port is occupied, and uses an instance identifier to verify startup. Closing the parent pipe requests graceful shutdown and cancellation of active renders.

Desktop data is separate from the installation under `%APPDATA%\AI C2M Studio\studio-data`. The workspace installation helper copies existing data only when the destination is absent, preserves original files and revokes execution trust in copied projects. It can retain existing optional engine paths; these paths may still refer to the workspace's `.venv` or `.tools` folders. The [desktop guide](DESKTOP.md) explains access, settings and source builds.

The November run passed **301 Python tests** in 88.95 seconds with Docker integration enabled and 8 skips. All **12 desktop helper tests** and **17 frontend unit tests** passed. Lint, formatting, TypeScript, production build, bundle budgets and license checks also passed.

Packaging checks caught an omitted render-time `node_modules` folder, inherited stdin blocking Python probes behind the parent-pipe watchdog, and p5's helper import under isolated Python. Explicit resource mapping, noninteractive child stdin and an explicit adapter helper path corrected these failures. The real pipe regression now checks completed probes and native rendering before shutdown. Hash verification confirms **13,775 required resource files (318.4 MiB)**; regenerated Python caches are not required resources.

The actual unpacked and installed executables both passed with system Node/Python removed from PATH. Three, Tone and Motion Canvas produced HTML; Typst produced a real PDF; p5 painted real canvas pixels. Both AI mode controls loaded without credentials, renderer sandbox/isolation settings were checked, no unhandled UI errors occurred, and closing the window stopped its service.

The per-user NSIS installer created verified Desktop and Start Menu shortcuts targeting the installed executable. All six existing projects were copied, copied execution trust was reset, and the originals remained in place. Repeated launch kept one main instance. The installed app reopened the migrated file-workflow project, source, SVG asset and render history through its own native window. Eight engines are available with this machine's existing optional installations; Blender/OpenSCAD remain absent.

The November installation used an unsigned local build. Its installed executable is `%LOCALAPPDATA%\Programs\AI C2M Studio\AI C2M Studio.exe`. See the [release checklist](PUBLISHING.md) to compute a checksum for a particular installer.

The November runtime audit returned zero findings. See the [verification record](ACCEPTANCE.md) for the latest full dependency audit.

![Installed desktop app with migrated assets and render history](images/desktop-installed.jpg)

## Windows source release check, 2026-12-31

The fresh checkout passed the frontend build, 270 Python tests with 39 optional skips and all 46 Chromium tests. The environment with additional renderers passed 299 Python tests with 10 optional skips. See the [verification record](ACCEPTANCE.md) for the two environments.

The updated Windows package passed resource verification and the packaged executable check in an isolated profile. The test used the app's own Node and Python runtimes. It produced output with all five bundled engines, opened both AI provider modes and verified backend shutdown. The installer was built unsigned. The November per-user installation check applies to the earlier build.

![Packaged p5.js sketch and preview](images/desktop-smoke.png)
