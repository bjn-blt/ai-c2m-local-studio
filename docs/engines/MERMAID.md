# Mermaid

The Mermaid adapter renders ordinary `.mmd` syntax to SVG, PNG, or PDF. The
outputs use existing image/document viewers and standard artifact downloads.
The default is a strict, monochrome theme with a black background, white text,
subtle gray borders, and HTML flowchart labels disabled.

## Installation

Install [Mermaid CLI](https://github.com/mermaid-js/mermaid-cli) separately. To
keep it outside the studio's main frontend dependencies on Windows:

```powershell
$env:PUPPETEER_SKIP_DOWNLOAD = '1'
New-Item -ItemType Directory -Force .tools/mermaid | Out-Null
Copy-Item engines/mermaid/optional-package.json .tools/mermaid/package.json
npm install --prefix .tools/mermaid
```

This selected installation contains approximately 368 MiB of packages on the
tested Windows machine and deliberately does not download another browser.
`.tools` is ignored by Git and is not needed to launch other engines. Mermaid
CLI 12 requires Node.js 22.13 or newer; the tested Node version is 24.20.0.
The supplied optional package manifest pins KaTeX 0.19.1 through an npm override
because the CLI's default transitive range includes an advisory affecting older
KaTeX versions. This selected runtime passes its rendering tests and `npm audit`
reports zero vulnerabilities.

Configure an existing Chromium-compatible browser if it is not automatically
found:

```powershell
$env:STUDIO_CHROMIUM_BIN = 'C:\path\to\chrome-headless-shell.exe'
npm run studio
```

The wrapper also honors `PUPPETEER_EXECUTABLE_PATH`. It reuses a downloaded
Playwright Chromium headless shell when the studio's optional browser test
tools are installed, or detects conventional local Chrome/Edge/Chromium
installations. It does not download a browser during rendering.

An existing CLI can be selected with `STUDIO_MERMAID_BIN` pointing to the CLI's
JavaScript entrypoint or executable. The wrapper detects `.tools/mermaid`
automatically and resolves standard npm Windows command shims to the underlying
Node script, avoiding shell execution.

The status probe reads the local CLI package version and checks browser discovery
(using `--version` only for standalone executable installs). A browser's presence
cannot guarantee that its native runtime dependencies work; browser launch
failures appear in the console. On this Windows environment the full downloaded
Chrome binary had an incorrect side-by-side runtime configuration; its matching
headless shell works and is automatically preferred.

## Usage and validation

Create a Mermaid project and edit the included flowchart using native Mermaid
syntax without Markdown fences. Choose SVG, PNG, or PDF output, then render.
All formats are also available through the standalone adapter:

```powershell
.\.venv\Scripts\python.exe engines/mermaid/render.py examples/mermaid/main.mmd output.svg
.\.venv\Scripts\python.exe engines/mermaid/render.py examples/mermaid/main.mmd output.png
.\.venv\Scripts\python.exe engines/mermaid/render.py examples/mermaid/main.mmd output.pdf
```

The adapter supplies strict Mermaid settings and a temporary Puppeteer
configuration that points to the selected local browser. Included Chromium
flags direct network traffic to an unreachable loopback proxy and disable DNS
resolution, so remote diagram assets are unavailable. This is a best-effort
browser network restriction, not an OS execution sandbox. Native render approval
and the studio's timeouts/process-tree cancellation apply.

Actual API tests render SVG/PNG/PDF, verify output signatures and download
metadata, and verify that malformed syntax fails with useful logs. Tests skip
when the CLI or browser is absent. Mermaid CLI 12.0.0 with Chromium headless
shell 156.0.8078.4 was actually tested on Windows.

Mermaid CLI and original adapter code use MIT licenses. Its separately installed
browser and transitive font/assets retain their own licenses. See the official
[existing Chromium configuration guide](https://github.com/mermaid-js/mermaid-cli/blob/master/docs/already-installed-chromium.md).
