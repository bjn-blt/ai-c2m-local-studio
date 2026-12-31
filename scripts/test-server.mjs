import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'node:net';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
export async function startTestServer(port = 8766, pluginDirs = process.env.STUDIO_PLUGIN_DIRS) {
  await new Promise((accept, reject) => {
    const probe = createServer();
    probe.once('error', () =>
      reject(
        new Error(
          `Loopback test port ${port} is already in use. Stop only your previous test server before retrying.`,
        ),
      ),
    );
    probe.listen(port, '127.0.0.1', () => probe.close(accept));
  });
  const python =
    process.env.STUDIO_PYTHON ||
    resolve(root, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python');
  if (!process.env.STUDIO_PYTHON && !existsSync(python))
    throw new Error('Create .venv and install requirements.txt, or set STUDIO_PYTHON.');
  if (!existsSync(join(root, 'dist/index.html')))
    throw new Error('Run npm run build before starting browser tests or benchmarks.');
  const data = mkdtempSync(join(tmpdir(), 'c2m-studio-test-'));
  const started = performance.now();
  const child = spawn(
    python,
    ['-m', 'uvicorn', 'backend.app:app', '--host', '127.0.0.1', '--port', String(port)],
    {
      cwd: root,
      env: {
        ...process.env,
        STUDIO_DATA_DIR: data,
        STUDIO_NO_OPEN: '1',
        STUDIO_PLUGIN_DIRS: pluginDirs,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  let output = '',
    spawnError;
  child.stdout.on('data', (chunk) => {
    output = (output + chunk.toString()).slice(-12000);
  });
  child.stderr.on('data', (chunk) => {
    output = (output + chunk.toString()).slice(-12000);
  });
  child.on('error', (error) => {
    spawnError = error;
  });
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    if (child.exitCode === null && child.pid) {
      if (process.platform === 'win32')
        spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {
          stdio: 'ignore',
          windowsHide: true,
        });
      else child.kill('SIGTERM');
      await Promise.race([
        new Promise((resolveStop) => child.once('exit', resolveStop)),
        new Promise((resolveStop) => setTimeout(resolveStop, 3000)),
      ]);
    }
    // Verify the final resolved path is our named temporary directory before recursive removal.
    if (
      dirname(realpathSync(data)) !== realpathSync(tmpdir()) ||
      !basename(data).startsWith('c2m-studio-test-')
    )
      throw new Error('Refusing to remove an unexpected test data path.');
    rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const url = `http://127.0.0.1:${port}`;
  try {
    for (let attempt = 0; attempt < 240; attempt++) {
      if (spawnError) throw spawnError;
      if (child.exitCode !== null)
        throw new Error(`Test server exited (${child.exitCode}): ${output}`);
      try {
        const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) });
        if (response.ok)
          return { url, startupMs: performance.now() - started, stop, process: child };
      } catch {
        /* Wait for uvicorn to bind its isolated loopback port. */
      }
      await new Promise((resolveWait) => setTimeout(resolveWait, 125));
    }
    throw new Error(`Test server did not become ready: ${output}`);
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = await startTestServer(Number(process.env.STUDIO_TEST_PORT || 8766));
  console.log(`Isolated test server ready at ${server.url}`);
  let closing = false;
  const finish = async () => {
    if (closing) return;
    closing = true;
    await server.stop();
    process.exit(0);
  };
  process.on('SIGINT', finish);
  process.on('SIGTERM', finish);
  server.process.on('exit', () => {
    if (!closing) process.exitCode = 1;
  });
}
