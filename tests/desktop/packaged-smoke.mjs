import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron as electron, expect } from '@playwright/test';

// Run against the real packaged EXE, never against the source Electron shell.
// Every project, AI setting and Chromium profile remains in a disposable folder.
const root = fileURLToPath(new URL('../../', import.meta.url));
const executable = resolve(process.argv[2] || join(root, 'release/win-unpacked/AI C2M Studio.exe'));
assert.equal(process.platform, 'win32', 'The current desktop package targets Windows.');
assert.ok(existsSync(executable), `Packaged executable not found: ${executable}`);
const output = join(root, 'test-results');
await mkdir(output, { recursive: true });
const work = await mkdtemp(join(output, 'desktop-packaged-'));
const profile = join(work, 'profile');
const readyFile = join(work, 'ready.json');
const screenshot = join(output, 'desktop-smoke.png');
const environment = { ...process.env };
for (const key of Object.keys(environment)) {
  if (
    key.startsWith('STUDIO_') ||
    ['path', 'pythonhome', 'pythonpath', 'pythonstartup', 'electron_run_as_node'].includes(
      key.toLowerCase(),
    )
  )
    delete environment[key];
}
Object.assign(environment, {
  PATH: join(process.env.SystemRoot || 'C:\\Windows', 'System32'),
  STUDIO_DESKTOP_USER_DATA: profile,
  STUDIO_DESKTOP_SMOKE_FILE: readyFile,
});

const pause = (milliseconds) =>
  new Promise((resolvePause) => setTimeout(resolvePause, milliseconds));
async function until(action, description, timeout = 60000) {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await action();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await pause(100);
  }
  throw new Error(`Timed out: ${description}`, { cause: lastError });
}

let application,
  state,
  normalClose = false;
const pageErrors = [];
const rendered = [];
try {
  application = await electron.launch({
    executablePath: executable,
    env: environment,
    timeout: 60000,
  });
  const page = await application.firstWindow({ timeout: 60000 });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  state = await until(async () => {
    if (!existsSync(readyFile)) return null;
    return JSON.parse(await readFile(readyFile, 'utf8'));
  }, 'the packaged shell to report its own backend');
  assert.equal(new URL(state.origin).hostname, '127.0.0.1');
  assert.equal(state.dataDirectory, join(profile, 'studio-data'));
  assert.ok(state.resources.startsWith(join(dirname(executable), 'resources') + sep));
  assert.ok(state.python.startsWith(join(dirname(executable), 'resources/runtime/python') + sep));
  assert.ok(state.node.startsWith(join(dirname(executable), 'resources/runtime/node') + sep));
  assert.equal(state.title, 'AI C2M Studio');

  async function api(route, body) {
    const response = await fetch(`${state.origin}/api${route}`, {
      ...(body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'X-Studio-Request': '1', 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          }),
      signal: AbortSignal.timeout(60000),
    });
    assert.ok(response.ok, `${route}: ${response.status} ${await response.clone().text()}`);
    return response.json();
  }

  await expect(page.locator('.app')).toBeVisible({ timeout: 30000 });
  await expect(page.getByText('AI C2M Studio', { exact: true })).toBeVisible();
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined');
  const isolation = await application.evaluate(({ BrowserWindow }) => {
    const preferences = BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences();
    return {
      nodeIntegration: preferences.nodeIntegration,
      contextIsolation: preferences.contextIsolation,
      sandbox: preferences.sandbox,
      webSecurity: preferences.webSecurity,
    };
  });
  assert.deepEqual(isolation, {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
    webSecurity: true,
  });
  const resources = JSON.parse(
    await readFile(join(state.resources, 'desktop-resources.json'), 'utf8'),
  );
  const hasTypst = resources.bundled_engines.includes('typst');
  const registry = await api('/engines');
  assert.deepEqual(registry.errors, []);
  assert.equal(registry.engines.length, 10);
  for (const id of ['three', 'p5', 'tone', 'motion-canvas', ...(hasTypst ? ['typst'] : [])]) {
    const engine = registry.engines.find((item) => item.id === id);
    assert.ok(
      engine?.available,
      `${id} must be usable with only the packaged runtimes: ${JSON.stringify(engine)}`,
    );
  }

  // Three/Tone/Motion exercise the bundled Node/esbuild executable chain; Typst
  // exercises the relocated Python extension and produces a real PDF.
  for (const engine of ['three', 'tone', 'motion-canvas', ...(hasTypst ? ['typst'] : [])]) {
    const project = await api('/projects', { name: `Packaged ${engine} verification`, engine });
    const started = await api(`/projects/${project.id}/render`, {
      approved_native_execution: true,
    });
    const job = await until(
      async () => {
        const value = await api(`/jobs/${started.id}`);
        if (value.status === 'failed' || value.status === 'cancelled')
          throw new Error(`${engine} render did not succeed: ${value.log}`);
        return value.status === 'succeeded' ? value : null;
      },
      `${engine} render`,
      60000,
    );
    assert.ok(job.artifact, `${engine} did not produce an artifact`);
    const response = await fetch(new URL(job.artifact.url, state.origin), {
      signal: AbortSignal.timeout(15000),
    });
    assert.ok(response.ok);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.ok(bytes.length > 100, `${engine} artifact was empty`);
    if (engine === 'typst') assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
    else assert.match(bytes.toString('utf8', 0, 100).toLowerCase(), /<!doctype html|<html/);
    rendered.push({ engine, bytes: bytes.length, mime: job.artifact.mime });
  }

  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const create = page.getByRole('dialog', { name: 'New project', exact: true });
  await create.getByLabel('Project name', { exact: true }).fill('Orbital sketch');
  await create.getByRole('combobox', { name: 'Rendering engine', exact: true }).selectOption('p5');
  await create.getByRole('button', { name: 'Create project', exact: true }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible({ timeout: 30000 });
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  await page.getByRole('button', { name: 'Approve and run', exact: true }).click();
  const canvas = page.frameLocator('iframe[title="Interactive preview"]').locator('canvas');
  await expect(canvas).toBeVisible({ timeout: 30000 });
  await expect
    .poll(
      () =>
        canvas.evaluate((element) => {
          const context = element.getContext('2d');
          if (!context) return false;
          return context
            .getImageData(0, 0, element.width, element.height)
            .data.some((channel, index) => index % 4 !== 3 && channel > 128);
        }),
      { timeout: 15000 },
    )
    .toBe(true);
  rendered.push({ engine: 'p5', runtimeCanvas: true });

  await page.getByTitle('AI assistant', { exact: true }).click();
  await expect(page.getByRole('button', { name: 'Local', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'External', exact: true }).click();
  await expect(page.getByLabel('AI API key', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Local', exact: true }).click();
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveCount(0);
  await page.getByTitle('AI assistant', { exact: true }).click();
  const hideOutput = page.getByRole('button', { name: 'Hide output', exact: true });
  if (await hideOutput.isVisible()) await hideOutput.click();
  await mkdir(dirname(screenshot), { recursive: true });
  await page.screenshot({ path: screenshot });
  assert.deepEqual(pageErrors, [], 'The packaged UI emitted unhandled errors.');
  await application.close();
  normalClose = true;
  await until(
    async () => {
      try {
        await fetch(`${state.origin}/api/health`, { signal: AbortSignal.timeout(300) });
        return false;
      } catch {
        return true;
      }
    },
    'the desktop backend to stop after the window closes',
    15000,
  );
  const report = {
    checkedAt: new Date().toISOString(),
    executable,
    bundledRuntimesOnly: true,
    bundledEngines: resources.bundled_engines,
    registeredEngines: registry.engines.length,
    rendered,
    aiModes: ['local', 'external'],
    isolation,
    normalCloseStopsBackend: true,
    pageErrors,
    screenshot,
  };
  await writeFile(
    join(output, 'desktop-packaged-report.json'),
    JSON.stringify(report, null, 2) + '\n',
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  const log = join(profile, 'logs/desktop.log');
  if (existsSync(log)) console.error(await readFile(log, 'utf8'));
  throw error;
} finally {
  if (application && !normalClose) {
    try {
      await application.close();
    } catch {
      application.process().kill();
    }
  }
  const confined = relative(output, work);
  assert.ok(confined && !confined.startsWith('..') && !isAbsolute(confined));
  await rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
}
