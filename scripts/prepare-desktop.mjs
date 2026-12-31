import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, extname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const output = resolve(root, 'desktop-build');
const studio = resolve(output, 'studio');
const runtime = resolve(output, 'runtime');

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('Desktop packaging currently supports Windows x64 only.');
}
if (!existsSync(resolve(root, 'dist/index.html'))) {
  throw new Error('Build the interface first with npm run build.');
}

function run(binary, args, cwd = root) {
  const result = spawnSync(binary, args, { cwd, stdio: 'inherit', windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${basename(binary)} failed (${result.status}).`);
}

function safeOutputDirectory() {
  const path = relative(root, output);
  if (path !== 'desktop-build' || isAbsolute(path) || output === root) {
    throw new Error('Refusing to replace a directory outside desktop-build.');
  }
  if (existsSync(output) && lstatSync(output).isSymbolicLink()) {
    throw new Error('Refusing to replace a linked desktop-build directory.');
  }
  rmSync(output, { recursive: true, force: true });
  mkdirSync(studio, { recursive: true });
  mkdirSync(runtime, { recursive: true });
}

const excluded = new Set([
  '__pycache__',
  '.pytest_cache',
  '.ruff_cache',
  'node_modules',
  '.venv',
  '.tools',
  'studio-data',
  '.git',
]);
function copyResource(name, destination = name) {
  const source = resolve(root, name);
  if (!existsSync(source)) throw new Error(`Required application resource is missing: ${name}`);
  cpSync(source, resolve(studio, destination), {
    recursive: true,
    filter: (path) => {
      if (lstatSync(path).isSymbolicLink()) {
        throw new Error(`Linked application resources cannot be packaged: ${relative(root, path)}`);
      }
      const parts = relative(source, path).split(sep);
      return (
        !parts.some((part) => excluded.has(part) || part.startsWith('.env')) &&
        !['.pyc', '.pyo', '.log'].includes(extname(path))
      );
    },
  });
}

function npmCli() {
  const configured = process.env.npm_execpath;
  const candidates = [
    configured,
    resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js'),
    resolve(dirname(process.execPath), '../lib/node_modules/npm/bin/npm-cli.js'),
  ];
  const found = candidates.find((path) => path && existsSync(path) && extname(path) === '.js');
  if (!found)
    throw new Error(
      'npm CLI was not found. Run npm run desktop:prepare from an installed Node/npm runtime.',
    );
  return found;
}

function inventory(directory) {
  const files = [];
  for (const item of readdirSync(directory, { withFileTypes: true })) {
    // Interpreter caches are optional and can be regenerated after relocation.
    if (item.name === '__pycache__' || ['.pyc', '.pyo'].includes(extname(item.name))) continue;
    const path = resolve(directory, item.name);
    if (item.isSymbolicLink()) throw new Error('The packaged runtime contains a symbolic link.');
    if (item.isDirectory()) files.push(...inventory(path));
    else {
      const content = readFileSync(path);
      files.push({
        path: relative(output, path).split(sep).join('/'),
        bytes: content.length,
        sha256: createHash('sha256').update(content).digest('hex'),
      });
    }
  }
  return files;
}

safeOutputDirectory();
for (const name of ['backend', 'engines', 'sdk', 'dist', 'examples']) copyResource(name);
for (const name of ['LICENSE', 'THIRD_PARTY_LICENSES.md', 'README.md', 'SECURITY.md'])
  copyResource(name);
copyResource('scripts/adapter-runner.mjs');
mkdirSync(resolve(studio, 'docs'), { recursive: true });
for (const name of readdirSync(resolve(root, 'docs'))) {
  if (['.md', '.json'].includes(extname(name))) copyResource(`docs/${name}`);
}
copyResource('docs/engines');
copyResource('docs/images');

const buildPython = process.env.STUDIO_BUILD_PYTHON || resolve(root, '.venv/Scripts/python.exe');
const pythonTarget = resolve(runtime, 'python');
const pythonArgs = [resolve(root, 'scripts/desktop-python-runtime.py'), pythonTarget];
const typstSite = resolve(root, '.venv/media/Lib/site-packages');
if (existsSync(resolve(typstSite, 'typst'))) pythonArgs.push('--typst-site-packages', typstSite);
run(buildPython, pythonArgs);
mkdirSync(resolve(runtime, 'node'));
cpSync(process.execPath, resolve(runtime, 'node/node.exe'));
const nodeLicense = resolve(dirname(process.execPath), 'LICENSE');
if (existsSync(nodeLicense)) cpSync(nodeLicense, resolve(runtime, 'node/LICENSE'));
else {
  const response = await fetch(
    `https://raw.githubusercontent.com/nodejs/node/v${process.versions.node}/LICENSE`,
  );
  if (!response.ok)
    throw new Error('The exact bundled Node distribution license could not be retrieved.');
  const license = await response.text();
  if (!license.includes('Node.js')) throw new Error('The Node license response was not valid.');
  writeFileSync(resolve(runtime, 'node/LICENSE'), license);
}

// Use the project's exact lockfile and keep package license/source files intact.
// Ignore lifecycle scripts: esbuild's platform package already provides its binary.
copyResource('package.json');
copyResource('package-lock.json');
run(
  process.execPath,
  [npmCli(), 'ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
  studio,
);

// The frontend is already compiled under dist. Only render-time libraries belong
// in the Node sidecar; Monaco, PDF.js and icon build sources are unnecessary.
// Retain notices for the compiled editor and viewers before pruning their packages.
for (const name of [
  '@monaco-editor/loader',
  '@monaco-editor/react',
  'lucide-react',
  'monaco-editor',
  'pdfjs-dist',
  'state-local',
]) {
  const source = resolve(studio, 'node_modules', name);
  const notices = resolve(studio, 'third-party-notices', name);
  mkdirSync(notices, { recursive: true });
  cpSync(resolve(source, 'LICENSE'), resolve(notices, 'LICENSE'));
  if (name === 'monaco-editor')
    cpSync(resolve(source, 'ThirdPartyNotices.txt'), resolve(notices, 'ThirdPartyNotices.txt'));
}
const sourcePackage = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
const renderLibraries = [
  '@motion-canvas/2d',
  '@motion-canvas/core',
  'esbuild',
  'p5',
  'three',
  'tone',
  'react',
  'react-dom',
];
writeFileSync(
  resolve(studio, 'package.json'),
  JSON.stringify(
    {
      name: 'ai-c2m-studio-engine-runtime',
      private: true,
      author: sourcePackage.author,
      license: sourcePackage.license,
      type: 'module',
      version: sourcePackage.version,
      dependencies: Object.fromEntries(
        renderLibraries.map((name) => [name, sourcePackage.dependencies[name]]),
      ),
    },
    null,
    2,
  ) + '\n',
);
run(
  process.execPath,
  [npmCli(), 'prune', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'],
  studio,
);

const bundledPython = resolve(pythonTarget, 'python.exe');
run(
  bundledPython,
  [
    '-I',
    '-c',
    [
      'import sys,ssl,sqlite3,ctypes,asyncio,httpx,httpcore,anyio,uvicorn,fastapi,pydantic',
      'from pathlib import Path',
      'import backend.app',
      'root=Path(sys.executable).resolve().parent',
      'assert Path(sys.prefix).resolve()==root, sys.prefix',
      'assert sys.flags.isolated and not sys.flags.ignore_environment==0',
      'assert all(Path(p).resolve().is_relative_to(root.parent.parent) for p in sys.path)',
      'print("Relocated Python imports and isolated search paths verified.")',
    ].join(';'),
  ],
  studio,
);
run(
  resolve(runtime, 'node/node.exe'),
  [
    '--input-type=module',
    '-e',
    [
      'import esbuild from "esbuild";',
      'await esbuild.transform("const value: number = 1",{loader:"ts"});',
      'await import("three"); await import("tone");',
      'console.log("Bundled Node and production engine dependencies verified.");',
    ].join(''),
  ],
  studio,
);

const lock = JSON.parse(readFileSync(resolve(studio, 'package-lock.json'), 'utf8'));
const npm = Object.entries(lock.packages)
  .filter(
    ([path, value]) =>
      path.startsWith('node_modules/') && !value.dev && existsSync(resolve(studio, path)),
  )
  .map(([path, value]) => ({
    name: path.split('node_modules/').at(-1),
    version: value.version,
    license: value.license || 'UNKNOWN',
  }))
  .sort((left, right) => left.name.localeCompare(right.name));
const python = JSON.parse(readFileSync(resolve(pythonTarget, 'runtime-manifest.json'), 'utf8'));
const files = [...inventory(studio), ...inventory(runtime)].sort((left, right) =>
  left.path.localeCompare(right.path),
);
const manifest = {
  schema_version: 1,
  application: 'AI C2M Studio',
  version: JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).version,
  platform: 'win32-x64',
  node: process.versions.node,
  python,
  npm,
  bundled_engines: [
    'three',
    'p5',
    'tone',
    'motion-canvas',
    ...(python.packages.some((item) => item.name.toLowerCase() === 'typst') ? ['typst'] : []),
  ],
  optional_engines: ['manim', 'blender', 'openscad', 'mermaid', 'ffmpeg'],
  files,
};
writeFileSync(resolve(studio, 'desktop-resources.json'), `${JSON.stringify(manifest, null, 2)}\n`);
const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
console.log(
  `Desktop resources ready: ${files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MiB.`,
);
console.log(`Output: ${output}`);
