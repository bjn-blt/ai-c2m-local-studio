# Contributing

For bug reports, include the version or commit, operating system, engine, expected result and steps to reproduce with a minimal example. Remove API keys, personal paths and private assets. Report vulnerabilities through the [security policy](SECURITY.md).

For code changes, follow [installation](docs/INSTALLATION.md), install `requirements-dev.txt`, and read the [architecture](docs/ARCHITECTURE.md) and [acceptance record](docs/ACCEPTANCE.md). Run `npm run desktop:test` for desktop changes.

Before submitting changes, run `npm run check`, `npm run format:check`, Python's `-m ruff check backend engines plugins tests`, `-m ruff format --check backend engines plugins tests`, and `-m pytest -q`. Run `npm run test:e2e` for changes to editing, previews, exports or project/plugin workflows. Python commands use the selected virtual environment; on Windows its interpreter is `.venv/Scripts/python.exe`.

Use `npm run format` and Python's `-m ruff format backend engines plugins tests` to format source. Add behavior tests for substantive changes. Document missing optional engines as skips and retain real integration tests so contributors with the dependency can verify them. Never label an adapter render-verified based only on compilation, mocks or manifest validation.

New engines register through the [plugin SDK](docs/PLUGIN_DEVELOPMENT.md). Existing output formats reuse the preview registry. Update API guidance, examples, installation/license notes and dependency detection together. A plugin must not be imported or executed by merely browsing settings. Runtime execution and explicit custom dependency probes require approval.

Keep the UI monochrome, dependencies justified and media libraries local. Do not introduce telemetry, remote scripts, mandatory accounts or silent downloads. Explain any changes to the [trust model](docs/SECURITY.md). Do not commit local project data, generated render files, virtual environments, engine binaries or credentials. The Windows/macOS/Linux CI matrix is configured to verify the base installation; optional engine runs must report the actual tested runtime and format.
