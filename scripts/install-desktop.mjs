import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { readSettings, writeJson, migrateData } = require('../desktop/lib.cjs');
if (process.platform !== 'win32') throw new Error('This installer supports Windows only.');
const root = fileURLToPath(new URL('..', import.meta.url));
const version = require('../package.json').version;
const installer = resolve(root, `release/AI-C2M-Studio-Setup-${version}-x64.exe`);
if (!existsSync(installer))
  throw new Error('Build the Windows installer with npm run desktop:dist first.');
const profile = join(process.env.APPDATA, 'AI C2M Studio');
const settingsFile = join(profile, 'desktop-settings.json');
const settings = readSettings(settingsFile);
const destination = settings.dataDirectory || join(profile, 'studio-data');
const migration = migrateData(resolve(root, 'studio-data'), destination);
const environment = { ...settings.engineEnvironment };
for (const [name, relative] of Object.entries({
  STUDIO_MANIM_PYTHON: '.venv/manim/Scripts/python.exe',
  STUDIO_MERMAID_BIN: '.tools/mermaid/node_modules/@mermaid-js/mermaid-cli/src/cli.js',
})) {
  const candidate = resolve(root, relative);
  if (!environment[name] && existsSync(candidate)) environment[name] = candidate;
}
const media = resolve(root, '.venv/media/Scripts/python.exe');
if (!environment.STUDIO_FFMPEG_BIN && existsSync(media)) {
  const result = spawnSync(
    media,
    ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'],
    { encoding: 'utf8', windowsHide: true },
  );
  const candidate = result.stdout?.trim();
  if (result.status === 0 && candidate && existsSync(candidate))
    environment.STUDIO_FFMPEG_BIN = candidate;
}
if (!environment.STUDIO_CHROMIUM_BIN) {
  const cache = join(process.env.LOCALAPPDATA, 'ms-playwright');
  if (existsSync(cache)) {
    const candidate = readdirSync(cache)
      .filter((name) => name.startsWith('chromium_headless_shell-'))
      .sort()
      .reverse()
      .map((name) => join(cache, name, 'chrome-headless-shell-win64/chrome-headless-shell.exe'))
      .find((name) => existsSync(name));
    if (candidate) environment.STUDIO_CHROMIUM_BIN = candidate;
  }
}
writeJson(settingsFile, { ...settings, engineEnvironment: environment });
const result = spawnSync(installer, ['/S'], { stdio: 'inherit', windowsHide: true });
if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`The installer exited with code ${result.status}.`);
const installed = join(process.env.LOCALAPPDATA, 'Programs', 'AI C2M Studio', 'AI C2M Studio.exe');
if (!existsSync(installed))
  throw new Error(
    'Installation completed but the application executable was not found in its expected folder.',
  );
console.log(`Installed: ${installed}`);
console.log(`Projects: ${destination}`);
console.log(
  `Existing project copy: ${migration.copied ? 'created; original data preserved' : migration.reason}`,
);
console.log('Open AI C2M Studio from the Desktop shortcut or Windows Start menu.');
