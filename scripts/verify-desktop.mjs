import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const application = resolve(process.argv[2] || resolve(root, 'release/win-unpacked'));
const resources = resolve(application, 'resources');
const manifest = JSON.parse(
  readFileSync(resolve(resources, 'studio/desktop-resources.json'), 'utf8'),
);
if (
  !existsSync(resolve(application, 'AI C2M Studio.exe')) ||
  !existsSync(resolve(resources, 'app.asar'))
) {
  throw new Error('The desktop application shell is missing.');
}
let bytes = 0;
for (const notice of ['LICENSE.electron.txt', 'LICENSES.chromium.html']) {
  if (!statSync(resolve(application, notice)).size) throw new Error(`Empty notice: ${notice}`);
}
for (const path of [
  'studio/LICENSE',
  'studio/THIRD_PARTY_LICENSES.md',
  'studio/third-party-notices/monaco-editor/ThirdPartyNotices.txt',
  'studio/third-party-notices/lucide-react/LICENSE',
  'studio/third-party-notices/pdfjs-dist/LICENSE',
  'studio/node_modules/p5/license.txt',
  'runtime/node/LICENSE',
  'runtime/python/LICENSE.txt',
]) {
  if (!manifest.files.some((file) => file.path === path && file.bytes > 0))
    throw new Error(`Missing packaged notice: ${path}`);
}
for (const file of manifest.files) {
  const destination = resolve(resources, file.path);
  const inside = relative(resources, destination);
  if (!inside || inside.startsWith('..') || isAbsolute(inside))
    throw new Error('Invalid packaged resource path.');
  if (!existsSync(destination))
    throw new Error(`A required desktop resource was omitted: ${file.path}`);
  if (
    statSync(destination).size !== file.bytes ||
    createHash('sha256').update(readFileSync(destination)).digest('hex') !== file.sha256
  ) {
    throw new Error(`A packaged resource changed: ${file.path}`);
  }
  bytes += file.bytes;
}
console.log(
  `Verified ${manifest.files.length} packaged resources (${(bytes / 1048576).toFixed(1)} MiB), including engine dependencies and runtime licenses.`,
);
