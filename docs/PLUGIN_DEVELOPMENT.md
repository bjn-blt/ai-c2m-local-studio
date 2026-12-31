# Plugin development — API v1

Rendering engines and format viewers are independent registrations. An engine
producing SVG, PNG, MP4, WAV, PDF, or another existing format automatically uses
the corresponding universal viewer. A new format can add a separate preview
plugin without changing the engine or rebuilding the frontend.

The complete external examples are:

- `plugins/svg-example`: a declarative Python CLI producing SVG.
- `examples/plugins/sdk-python`: a Python SDK adapter producing SVG.
- `examples/plugins/sdk-node`: a portable Node SDK adapter producing SVG.
- `examples/plugins/preview-text`: an isolated viewer for `.c2mnote` files.

Original example code is MIT licensed. Install third-party runtime dependencies
separately and preserve their license notices.

## Discovery and management

Put each plugin in its own directory containing `plugin.json` (engine) or
`preview.json` (viewer). The studio discovers these directories at startup and
on registry refresh:

1. Repository `engines/` for the ten first-party engines.
2. Repository `plugins/` for user-managed source registrations.
3. `studio-data/plugins/` for app-managed manifest registrations.
4. `~/.ai-c2m-studio/plugins/` for per-user source plugins.
5. Additional directories from `STUDIO_PLUGIN_DIRS`, separated by the platform's
   path separator (`;` on Windows, `:` on macOS/Linux).

`STUDIO_DATA_DIR` changes the data directory. IDs must be unique and match
`[a-z][a-z0-9-]{1,40}`. API version is exactly `1`; unknown manifest fields and
unsupported API versions are rejected. Registry responses include errors with
their source manifest paths. Engine and viewer registries use independent IDs.

To try the SDK examples on Windows:

```powershell
Copy-Item -Recurse examples/plugins/sdk-python plugins/sdk-python
Copy-Item -Recurse examples/plugins/sdk-node plugins/sdk-node
Copy-Item -Recurse examples/plugins/preview-text plugins/preview-text
npm run studio
```

Use the Engines/Plugins settings screen to inspect versions, formats,
availability, errors, and installation instructions; enable/disable engines;
register a custom manifest; and remove app-managed registrations. Removing a
registration never deletes a user-managed source plugin directory or a project.
For adapters with local scripts, copy the whole directory into a discovery
location; registering just a manifest does not upload its source files.

External adapters are not imported in the backend server during discovery.
External dependency probes execute only after explicit approval. A probe can
report a more complete status than file/executable detection alone. Its native
code has the same trust requirements as a render.

## Declarative engine manifests

A minimal CLI manifest has this shape:

```json
{
  "api_version": 1,
  "id": "my-svg-engine",
  "name": "My SVG engine",
  "version": "1.0.0",
  "license": "MIT",
  "language": "json",
  "input_extension": ".json",
  "output_extension": ".svg",
  "output_mime": "image/svg+xml",
  "executable": "{python}",
  "args": ["{plugin_dir}/render.py", "{input}", "{output}"],
  "required_paths": ["{plugin_dir}/render.py"],
  "timeout_seconds": 30,
  "installation": "Uses the studio interpreter; no additional packages.",
  "template": "{\"title\": \"Hello\"}\n"
}
```

The executable must create the specified output file and return a nonzero exit
code on failure. Stdout and stderr stream into the render console. Commands are
argument arrays executed without a shell. Do not depend on shell expansion,
redirection, command chaining, or environment-variable interpolation.

| Manifest field | Meaning |
| --- | --- |
| `version`, `license` | Adapter version and applicable runtime licensing information |
| `input_extensions` | Optional accepted source suffixes, such as `[".js", ".mjs", ".ts"]`; the primary `input_extension` is always included. Entrypoint selection and render validation accept these aliases; new starters still use the primary suffix |
| `asset_extensions` | Optional advisory list of useful asset suffixes displayed with the engine; this does not restrict imports or guarantee that every codec or file variant can be decoded |
| `file_guidance` | Optional file/path/import guidance displayed in the explorer. Include the relevant rules in `api_guidance` as well when the AI assistant needs them; first-party engines do this |
| `output_formats` | Optional extension-to-MIME map, such as `{ ".png": "image/png", ".svg": "image/svg+xml" }` |
| `modes` | Optional mode identifiers; defaults to `["default"]` |
| `required_paths` | Required runtime files; supports `{plugin_dir}` |
| `required_executables` | Executable names that must be on PATH |
| `required_environment` | Required environment variable names |
| `environment` | Environment overrides for the child process |
| `working_directory` | `project` (default source snapshot) or `output` |
| `template_files` | Project-relative destination to plugin-relative source file map |
| `dependency_probe` | Approved probe command array; final stdout line is JSON with `available`, `version`, `detail` |
| `dependency_version_file` | Optional local JSON package metadata file providing a `version` field |
| `cleanup_args` | Optional command arguments run after the process tree stops, using the engine executable |
| `api_guidance` | Engine-specific guidance supplied to the optional AI assistant; included with context sent to the explicitly selected local or external provider |
| `live_preview` | Advertises debounced live execution; defaults to false |
| `permissions` | Declared needs: `native-execution`, `project-files`, `network` |
| `resource_hints` | Advisory numeric resource metadata, rather than an OS memory sandbox |

Argument and cleanup templates support `{input}`, `{output}`, `{project_dir}`,
`{plugin_dir}`, and `{mode}`. `{python}` in `executable` means the studio's Python
interpreter; dependency-probe arrays also support `{python}`. Escape literal
braces in argument templates as `{{` and `}}`. Extensions start with a dot and
contain at most ten lowercase letters/digits. Template files are limited to
20 MiB each and cannot overwrite the entrypoint or escape the project.

`input_extensions` accepts at most 20 entries and `asset_extensions` at most
100; duplicate suffixes are removed. `file_guidance` is limited to 4,000
characters. The adapter must actually support each advertised source alias;
the registry does not add parsing or conversion for it. See
[file workflows](FILE_WORKFLOWS.md) for the first-party engine contracts.

The input and project paths refer to a per-job source snapshot, preserving
the exact source version while editing continues. Write results only into the
provided output directory. The studio detects the artifact's actual format,
stores metadata/history, and exposes safe retrieval/download identifiers.
Unchanged source, adapter metadata, output format, and render mode reuse cached
successful results. Force render is available when an external dependency has
changed without a project source change.

`cleanup_args` supports wrappers that create short system temporary paths for
native libraries. Cleanup runs after cancellation, timeout, success, or failure.
Validate any persisted ownership record before deleting a temporary directory;
the Manim adapter is a working example. Ordinary process termination cannot
guarantee that a plugin's in-process `finally` hook executes.

## Programmable adapters

Use a programmable adapter when a CLI template is insufficient:

```json
{
  "adapter": {"runtime": "python", "file": "adapter.py"}
}
```

For Node, use `"runtime": "node"` and an `.mjs` entrypoint. Include the same
identity, source/output, template, timeout, and installation fields as a
declarative manifest. The runner exports an `Adapter` class from that module and
executes it in a child process. Sync and async lifecycle methods are supported.
Python plugins can extend `backend.plugin_sdk.BaseAdapter`; Node can use the
structural API, or copy/import `sdk/node.mjs` into its own portable package.

The read-only context contains:

- `input`: absolute entrypoint path in the source snapshot.
- `output`: absolute required primary output path.
- `project_dir`: absolute source snapshot directory.
- `mode`: the selected manifest mode.
- `settings`: portable project rendering settings, excluding trusted-execution
  approval preferences.

Python paths are `pathlib.Path`; Node paths are strings. Python method names use
snake_case; their Node equivalents use camelCase:

| Python / Node | Contract |
| --- | --- |
| `discover` | Optional metadata including `api_version: 1`; incompatible versions fail clearly |
| `health_check` / `healthCheck` | Optional `{available, detail}` check before rendering |
| `get_capabilities` / `getCapabilities` | Optional capability discovery |
| `create_project` / `createProject` | Optional starter-generation hook |
| `validate_source` / `validateSource` | Optional list of user-facing errors; nonempty lists stop the render |
| `prepare` | Optional work before rendering |
| `render` | Required; writes the primary output file |
| `cancel` | Optional cooperative cancellation operation |
| `collect_artifacts` / `collectArtifacts` | Optional list of completed files directly inside the output directory |
| `cleanup` | Runs after preparation/render, including render exceptions |

The ordinary render path calls discovery/health, validation, preparation, render,
artifact collection, and cleanup. Capability, starter-generation, cancellation,
and other individual operations can be dispatched through the runner's
`--operation` interface. Project creation currently uses the manifest template;
the UI does not automatically call an adapter's custom `create_project` hook.
Hard cancellation is enforced by the studio's process-tree manager; cooperative
`cancel` hooks are not a security or cleanup guarantee.

Python runner operation example (all four context paths are explicit):

```powershell
.\.venv\Scripts\python.exe backend/adapter_runner.py --operation get_capabilities plugins/sdk-python/adapter.py examples/manim/main.py output.svg examples/manim
```

Node uses `node scripts/adapter-runner.mjs --operation getCapabilities ...` with
the same four paths. These operations execute trusted native plugin code and
should not be used for unaudited startup probing.

The SDK passes no reference to the live application's mutable server objects.
It does not grant an OS sandbox: child code still runs with the current user's
filesystem and network permissions in trusted native mode. Manifest permissions
are declarations; timeouts, concurrency limits, source snapshot boundaries, and
artifact path validation are enforced controls. Use the documented stronger
execution mode when available for untrusted projects.

## Preview plugins

Create a self-contained HTML viewer and a separate `preview.json`:

```json
{
  "api_version": 1,
  "id": "plain-note-viewer",
  "name": "Plain note viewer",
  "mime_types": ["application/x-c2m-note"],
  "extensions": [".c2mnote"],
  "file": "viewer.html"
}
```

The HTML file must remain within its plugin directory, have an `.html`
extension, and be no larger than 2 MiB. `/api/preview-plugins` returns valid
viewers and diagnostic errors. The frontend registers discovered formats at
runtime, with no build step. Extension matching remains useful when an unknown
format's MIME cannot be verified from its bytes.

Viewers run in a sandboxed iframe with scripts allowed, an opaque origin, and
network access blocked by Content Security Policy. They receive selected local
artifact bytes via a transferable message:

```js
{
  type: 'studio-artifact',
  api_version: 1,
  artifact: {
    id, name, mime, extension, size, engine, url,
    buffer // ArrayBuffer; use these bytes instead of fetching url
  }
}
```

Validate `event.source === parent`, the message type/API version, and the buffer
type. Treat content as untrusted input; the example uses `TextDecoder` and
`textContent`, never HTML injection. Bundle JavaScript/CSS directly in the HTML;
remote libraries cannot load. The host transfers files up to 32 MiB and offers
export for larger or unsupported files. A renderer producing an existing format
does not need a preview plugin.

## Validation

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_plugin_sdk.py -q
```

The tests copy examples into a temporary external discovery directory, execute
real Python/Node renders, parse their SVG, verify generic image metadata and
downloads, exercise source/runtime/API errors and cleanup, verify registry
management, and test preview discovery/path checks and sandbox headers. These
checks require no modifications to built-in engines or preview components.
The browser suite separately verifies the live viewer protocol and UI behavior.
