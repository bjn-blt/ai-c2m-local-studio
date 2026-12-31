# Security and execution trust

## Intended use

This is a local, single-user creative coding studio. It executes user-authored source and third-party engine code. Native execution has the same filesystem, network and account privileges as the studio user. Only approve source and plugins you trust. An interpreter environment, source snapshot, ordinary subprocess or Windows job object is not a native-code security sandbox.

The launcher binds to `127.0.0.1` and serves the production interface/API from one origin. Do not expose it through a public bind, network proxy or shared-host deployment. There is no mandatory account, authentication server, cloud API, telemetry or project upload workflow.

## Implemented protections

| Area | Controls | Boundary |
| --- | --- | --- |
| Local API | Loopback launch, allowed host validation, same-origin checks when Origin is supplied, custom header required on mutation requests | Defense in depth against drive-by web requests; not authentication against local native software |
| Project files | Validated identities, confined resolved paths, hidden/reserved-name checks, traversal/stream rejection, bounded imports, revision-aware saves | Protects API operations; native code can still access other paths directly |
| File operations | Reviewed replace/skip imports, revision-checked moves/deletes, entrypoint protection, symlink/junction rejection, staged rollback and source/asset distinction | Ordinary write-failure rollback does not cover power loss or an independent native writer |
| Project archives | Validated manifest, bounded ZIP entries/uncompressed size, path and symlink rejection, cleared imported execution trust | Not a scan for malicious source or vulnerable parser inputs |
| Render jobs | Argument arrays without a shell, explicit approval, one active render slot, separate source snapshots/output directories, timeouts, obsolete-job cancellation | Controls scheduling/lifecycle; not native filesystem/network isolation |
| Process trees | Windows kill-on-close job objects with taskkill fallback; POSIX process groups; optional Windows job-memory hint | Assignment/fallback limits remain; not a privilege or network boundary |
| Artifacts | Safe retrieval IDs, checked stored paths, detected media signatures/structured formats, bounded browser exports, nosniff headers | Identification and confinement are not full file validation, content disarm or malware scanning |
| Browser previews | Opaque iframe origin, scripts/downloads allowed without same-origin permission, restrictive CSP, frame-source/message checks | Browser-origin isolation; browser vulnerabilities, resource exhaustion and malicious behavior remain possible |
| AI destinations | Local mode uses loopback HTTP; external mode is explicit HTTPS with public-address validation, no redirects/proxy environment, destination identity checks and no automatic fallback | Local services can themselves proxy traffic; an explicitly selected external provider receives enabled context and applies its own policies/charges |
| AI credentials | Backend session memory by default, optional current-user Windows DPAPI persistence, endpoint/protocol scoping, status-only configuration responses | Entered keys briefly exist in the input/request; software running as the same user can inspect process memory or use that user's DPAPI access |
| AI edits | Bounded chosen context, reviewed drafts/edits, stale revision checks, rollback and execution-trust revocation | Model output can be incorrect or unsafe; application is not permission to execute it |

The server blocks unsupported content from becoming an active built-in viewer merely because a plugin declares an HTML MIME or uses an attractive extension. Unknown formats remain downloadable. SVG displayed as an image does not receive script execution in the studio origin. HTML never runs directly in the editor application's DOM. Imported project HTML is served with a non-executable content policy and is not upgraded into an approved interactive engine output by the file viewer.

## Approval and plugins

Rendering requires an explicit approval flag; the UI requests native trust before running unfamiliar projects. A user may remember project trust to enable a configured automatic browser-preview workflow. Applying AI drafts or approved multi-file edits clears remembered trust and disables that workflow until approved again. Generation, explanations and file application do not create render jobs.

Manifest discovery validates data and does not import programmable adapter modules. Built-in dependency probes are maintained with the studio; external probes require explicit native approval before their code is run. Adding a manifest registers metadata and does not install dependencies or grant privilege isolation. Permission declarations such as `project-files` or `network` describe intent; native code is not restricted to them by an OS capability policy.

External preview plugins are a separate interface. Their self-contained HTML runs in a restrictive iframe and receives artifact data through a checked bridge. Treat a viewer as code that can observe any artifact sent to it. Installing an engine manifest does not inject that plugin's JavaScript into the studio application origin.

## Process and file limitations

Windows job objects improve descendant cleanup and can apply a memory limit. When job assignment is unavailable the backend records a taskkill fallback. A process can start children before assignment; operating-system restrictions and process behavior can affect termination. POSIX process groups likewise do not guarantee containment of deliberately escaping or privileged descendants. CPU/pid/other resource declarations are not generally enforced in native mode.

Source snapshots keep routine editing separate from render inputs and prevent stale jobs from publishing newer-job outputs. A native renderer can ignore its working directory and change files elsewhere, use the network, consume resources or leave external files. Cleanup removes managed temporary work and approved lifecycle hooks where possible; it cannot promise cleanup code will run after forced termination.

AI multi-file edits validate expected originals and stage all replacements before commit, with rollback for ordinary write failures. They are not a crash-atomic filesystem transaction against power loss or an unrelated native writer. Native source files and generated HTML should be reviewed before execution or redistribution.

## Stronger isolation

The optional Docker path is implemented for engine manifests declaring `docker: {image, executable, args}`. A user selects it explicitly; there is no automatic fallback between native and Docker. The image must already exist locally: execution uses `--pull=never`, and health checks inspect rather than pull/build it.

The container runs with `--network=none`, a read-only root filesystem, dropped capabilities, no-new-privileges, a 128-pid limit, 2 CPU limit, bounded job memory (default 1024 MiB) and a 256 MiB noexec/nosuid temporary filesystem. Project/plugin mounts are read-only; the job output directory is writable. The source snapshot's alias under `/output/.work` is separately mounted read-only so the writable output parent does not expose a write path back into source. No host home directory or Docker socket is mounted. Cancellation force-removes the named studio container.

Real opt-in tests with an already present Python-capable image passed: writes to root/project/plugin/source-alias paths were denied, output was writable, only the loopback network interface was visible, the API exported the actual produced artifact and cancellation removed a running container. Resource flags and command constraints also have unit tests. The selected isolation suite passed 18 tests; without an explicitly selected image, two real cases skip. This is evidence for this configuration, not a general security certification, engine-image validation or protection against Docker/kernel vulnerabilities. Trust the image contents and keep the host runtime updated. See [DOCKER.md](DOCKER.md) and the exact [acceptance status](ACCEPTANCE.md). No image, runtime, native engine or AI model is downloaded silently.

## Privacy and redistribution

AI defaults to Local mode and requires no cloud account or credentials. External mode is a deliberate opt-in for OpenAI Responses, Anthropic Messages, Gemini's OpenAI-compatible endpoint or a custom compatible HTTPS service. Local and External profiles are stored separately; failures never choose another destination automatically. Source, selected files, logs, conversation and engine guidance enabled for an external request leave this computer only when the user explicitly sends that request. Provider charges and data handling apply; the studio provides no cost cap or provider-retention guarantee.

The backend validates the selected external destination and resolves only public addresses, then pins the request to the validated address while preserving the hostname for TLS verification and Host routing. Redirects, proxy environment variables, URL user information, query strings and fragments are disabled. The UI submits the saved connection identity with external chat requests; if another tab changes the active endpoint/protocol/mode first, the request is rejected before contact. Each request snapshots its configuration and matching key so concurrent settings changes do not redirect an in-flight stream.

API keys are retained only in backend process memory by default. Public configuration endpoints expose key-presence/storage status, never the key. Entered keys are cleared from the UI after saving and are not placed in localStorage/sessionStorage, project manifests, ordinary provider settings, exported archives or chat payloads sent back to the browser. Optional remembering encrypts the key through current-user Windows DPAPI in a separate studio credential file. No plaintext persistence fallback is offered; unsupported platforms use session-only credentials. Keys are scoped to the normalized full base URL and API protocol, so even a path change cannot inherit a credential from another endpoint. Remembering protects data at rest, not against code running with the current user's privileges. See [Microsoft's DPAPI scope](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) and [AI setup](OLLAMA.md).

Native source and separately configured local services may initiate their own network activity; an offline requirement must include those components' configuration. The HTML preview CSP blocks HTTP(S) network requests while allowing embedded `data:`/`blob:` decoding and fonts. It does not constrain a native renderer or external application opening an exported file. Explicit browser asset imports, referenced/declared p5 assets and included classic helpers become part of exported HTML. External AI support adds no cloud requirement to rendering or ordinary project editing.

The studio's MIT license does not replace the licenses of engines, browser runtimes, models, assets or fonts. See [third-party software](../THIRD_PARTY_LICENSES.md). No assurance of commercial rights to arbitrary imported/generated media is implied by the studio's code license.

## Dependency maintenance

The npm build tools still request older releases of `minimatch`, `tar` and `semver`. The overrides in [package.json](../package.json) select patched versions for consumers of minimatch 9/10, tar 7 and the copy of semver used by `app-builder-lib`. Older consumers of the minimatch 3 and 5 APIs keep their own versions.

Recheck these overrides when updating ESLint or Electron Builder. Remove each override once its consumers accept a patched version. Run a clean `npm ci`, the full `npm audit`, the [test suite](TESTING.md) and a [Windows desktop build](DESKTOP.md) after changing them. Regenerate the dependency inventory with `npm run licenses`. Audit Python separately with `python -m pip_audit -r requirements.txt` in the development environment.

## Reporting

Follow the [security reporting policy](../SECURITY.md) to arrange private disclosure. Keep sensitive details, credentials and reproductions out of public issues.
