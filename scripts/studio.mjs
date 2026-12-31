import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const python =
  process.env.STUDIO_PYTHON ||
  (process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
if (!existsSync(resolve(python)) && !process.env.STUDIO_PYTHON) {
  console.error(
    'Python environment not found. Follow docs/INSTALLATION.md to create .venv and install requirements.',
  );
  process.exit(1);
}
const development = process.argv.includes('--dev');
const port = Number(process.env.STUDIO_PORT || 8765);
if (!Number.isInteger(port) || port < 1024 || port > 65535)
  throw new Error('STUDIO_PORT must be between 1024 and 65535.');
async function checkPort(value) {
  await new Promise((resolveCheck, reject) => {
    const server = createServer();
    server.once('error', () =>
      reject(
        new Error(
          `Port ${value} is already in use. Stop the existing studio or set STUDIO_PORT to another port.`,
        ),
      ),
    );
    server.listen(value, '127.0.0.1', () => server.close(resolveCheck));
  });
}
try {
  await checkPort(port);
  if (development) await checkPort(5173);
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
function newest(directory) {
  return Math.max(
    0,
    ...readdirSync(directory).map((name) => {
      const path = resolve(directory, name);
      return statSync(path).isDirectory() ? newest(path) : statSync(path).mtimeMs;
    }),
  );
}
if (
  !development &&
  (!existsSync('dist/index.html') ||
    Math.max(
      newest('frontend'),
      newest('public'),
      statSync('index.html').mtimeMs,
      statSync('package-lock.json').mtimeMs,
    ) > statSync('dist/index.html').mtimeMs)
) {
  console.log('Building the studio interface…');
  for (const args of [
    ['node_modules/typescript/bin/tsc', '-b'],
    ['node_modules/vite/bin/vite.js', 'build'],
  ]) {
    const result = spawnSync(process.execPath, args, { stdio: 'inherit', windowsHide: true });
    if (result.status !== 0) process.exit(result.status || 1);
  }
}
const children = [];
let closing = false;
function stop(code = 0) {
  if (closing) return;
  closing = true;
  for (const child of children) {
    if (child.exitCode !== null) continue;
    if (process.platform === 'win32' && child.pid)
      spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true,
      });
    else child.kill('SIGTERM');
  }
  process.exitCode = code;
}
const backend = spawn(
  python,
  ['-m', 'uvicorn', 'backend.app:app', '--host', '127.0.0.1', '--port', String(port)],
  { stdio: 'inherit', windowsHide: true },
);
children.push(backend);
if (development)
  children.push(
    spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1'], {
      stdio: 'inherit',
      windowsHide: true,
    }),
  );
for (const child of children) {
  child.on('error', (error) => {
    console.error(error.message);
    stop(1);
  });
  child.on('exit', (code) => {
    if (!closing) stop(code || 0);
  });
}
process.on('SIGINT', () => stop());
process.on('SIGTERM', () => stop());
const url = `http://127.0.0.1:${development ? 5173 : port}`;
for (let attempt = 0; attempt < 160 && !closing; attempt++) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(500),
    });
    if (response.ok) {
      console.log(
        `\nLocal Studio: ${url}\nCtrl+C stops the studio. Rendering engines are optional; check Engines & plugins for availability.`,
      );
      if (!process.argv.includes('--no-open') && process.env.STUDIO_NO_OPEN !== '1') {
        const browser = spawn(
          python,
          ['-c', 'import sys,webbrowser; webbrowser.open(sys.argv[1])', url],
          { stdio: 'ignore', windowsHide: true },
        );
        browser.unref();
      }
      break;
    }
  } catch {
    /* Wait for the local backend. */
  }
  if (attempt === 159) {
    console.error('The local backend did not start.');
    stop(1);
  }
  await new Promise((done) => setTimeout(done, 100));
}
