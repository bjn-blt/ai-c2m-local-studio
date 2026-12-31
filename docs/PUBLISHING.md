# Release checklist

The source repository contains the studio, examples, documentation, manifests, lockfile and tests. Windows installers are separate release assets.

## Check the source

Use a clean checkout with the [development requirements](INSTALLATION.md) and the Playwright Chromium browser installed. Activate the Python virtual environment. Run these checks from the repository root.

```sh
npm ci
npm run check
npm run format:check
npm run desktop:test
npm audit
python -m pip_audit -r requirements.txt
python -m ruff check backend engines plugins tests
python -m ruff format --check backend engines plugins tests
python -m pytest -q -rs
npm run test:e2e
```

- Check the [verification record](ACCEPTANCE.md) and report optional runtime skips alongside passing results.
- Review [LICENSE](../LICENSE), the package author fields, [third-party notices](../THIRD_PARTY_LICENSES.md) and [dependency inventory](DEPENDENCY_LICENSES.md). Regenerate the inventory with `npm run licenses` after a dependency change.
- Review tracked files, screenshots and staged changes for private projects, credentials, local paths and build products. Keep `studio-data/`, `.env` files, virtual environments, downloaded runtimes, test reports and `release/` out of Git.
- Run `git diff --cached --check` before committing. Check the author, committer and intended branch with `git log -1 --format=fuller` and `git status -sb`. Check the destination with `git remote -v`.

## Publish on GitHub

For the first push, create an empty repository under the intended account. Leave automatic README, license and ignore-file generation off so the local history is the starting point. Add the empty repository's HTTPS URL as `origin` and run `git push -u origin main`. For subsequent releases, verify the existing remote before pushing.

Check the README, license, commit attribution and Actions results on GitHub. Enable [private vulnerability reporting](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/configure-vulnerability-reporting) and verify the [security policy](../SECURITY.md). Review the hosted checks before tagging a release.

## Build a Windows release

Use the [Windows build guide](DESKTOP.md) with matching root and desktop package versions. Rebuild from the intended commit so the installer has the correct license, author and runtime files.

```powershell
npm run desktop:dist
npm run desktop:smoke
$version = (Get-Content -Raw desktop/package.json | ConvertFrom-Json).version
Get-FileHash -Algorithm SHA256 -LiteralPath "release/AI-C2M-Studio-Setup-$version-x64.exe"
```

Inspect the generated runtime inventory, notices and included source files. Check the installer and uninstall behavior on a clean Windows account. If signing, sign before computing the final checksum. Clearly label unsigned builds. Attach the tested installer and its SHA-256 checksum to the corresponding GitHub Release. Keep raw logs, user data and development environments private.
