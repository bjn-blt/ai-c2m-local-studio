import { chromium } from '@playwright/test';
import { cpus, totalmem, platform, release, arch } from 'node:os';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { startTestServer } from './test-server.mjs';

const server = await startTestServer(8767);
const results = {};
const measure = async (name, run, count = 10) => {
  const values = [];
  for (let index = 0; index < count; index++) {
    const start = performance.now();
    await run();
    values.push(performance.now() - start);
  }
  values.sort((a, b) => a - b);
  results[name] = {
    count,
    medianMs: Number(values[Math.floor(values.length / 2)].toFixed(2)),
    p95Ms: Number(
      values[Math.min(values.length - 1, Math.ceil(values.length * 0.95) - 1)].toFixed(2),
    ),
  };
};
const checkedFetch = async (path, init) => {
  const response = await fetch(server.url + path, init);
  if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
  return response;
};
let browser;
try {
  results.backendStartupMs = Number(server.startupMs.toFixed(2));
  await measure('health', () => checkedFetch('/api/health'), 30);
  await measure('engineDiscovery', () => checkedFetch('/api/engines'), 5);
  await measure('projectList', () => checkedFetch('/api/projects'), 30);
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Studio-Request': '1' },
    body: JSON.stringify({ name: 'Benchmark SVG', engine: 'svg-example' }),
  };
  const project = await (await checkedFetch('/api/projects', options)).json();
  const render = async () => {
    const job = await (
      await checkedFetch(`/api/projects/${project.id}/render`, {
        ...options,
        body: JSON.stringify({ approved_native_execution: true, force: true }),
      })
    ).json();
    for (let attempt = 0; attempt < 200; attempt++) {
      const state = await (await checkedFetch(`/api/jobs/${job.id}`)).json();
      if (state.status === 'succeeded') return;
      if (state.status === 'failed' || state.status === 'cancelled') throw new Error(state.log);
      await new Promise((resolveWait) => setTimeout(resolveWait, 20));
    }
    throw new Error('Benchmark render timed out');
  };
  await measure('svgRenderWith20msPolling', render, 5);
  browser = await chromium.launch({ headless: true });
  await measure(
    'browserDomContentLoaded',
    async () => {
      const page = await browser.newPage();
      await page.goto(server.url, { waitUntil: 'domcontentloaded' });
      await page.locator('.app').waitFor();
      await page.close();
    },
    5,
  );
  const bytes = (directory) =>
    readdirSync(directory).reduce((sum, name) => {
      const path = join(directory, name);
      return sum + (statSync(path).isDirectory() ? bytes(path) : statSync(path).size);
    }, 0);
  results.productionBytes = bytes('dist');
  // Windows venv Python uses a redirector, so include its real Python child process.
  // Measure after startup/discovery/render requests have settled.
  if (platform() === 'win32') {
    const query = `$benchmarkIds = [System.Collections.Generic.HashSet[int]]::new(); [void]$benchmarkIds.Add(${server.process.pid}); $benchmarkProcesses = Get-CimInstance Win32_Process; do { $benchmarkAdded = $false; foreach ($benchmarkProcess in $benchmarkProcesses) { if ($benchmarkIds.Contains([int]$benchmarkProcess.ParentProcessId) -and $benchmarkIds.Add([int]$benchmarkProcess.ProcessId)) { $benchmarkAdded = $true } } } while ($benchmarkAdded); ($benchmarkProcesses | Where-Object { $benchmarkIds.Contains([int]$_.ProcessId) } | Measure-Object -Property WorkingSetSize -Sum).Sum`;
    const result = spawnSync('powershell.exe', ['-NoProfile', '-Command', query], {
      encoding: 'utf8',
      windowsHide: true,
    });
    if (result.status === 0 && Number(result.stdout.trim()))
      results.backendRssBytes = Number(result.stdout.trim());
  } else {
    const result = spawnSync('ps', ['-o', 'rss=', '-p', String(server.process.pid)], {
      encoding: 'utf8',
    });
    if (result.status === 0 && Number(result.stdout.trim()))
      results.backendRssBytes = Number(result.stdout.trim()) * 1024;
  }
  const context = {
    measuredAt: new Date().toISOString(),
    os: `${platform()} ${release()} ${arch()}`,
    cpu: cpus()[0]?.model || 'Unavailable',
    logicalCpus: cpus().length,
    ramGiB: Number((totalmem() / 1024 ** 3).toFixed(1)),
    node: process.version,
    packageVersion: JSON.parse(readFileSync('package.json', 'utf8')).version,
  };
  const report = { context, results };
  writeFileSync('docs/performance-results.json', JSON.stringify(report, null, 2) + '\n');
  const table = Object.entries(results)
    .filter(([, value]) => typeof value === 'object')
    .map(([name, value]) => `| ${name} | ${value.count} | ${value.medianMs} | ${value.p95Ms} |`)
    .join('\n');
  writeFileSync(
    'docs/PERFORMANCE.md',
    `# Local performance measurements

Measured by \`npm run benchmark\` on ${context.measuredAt}. These are observed results from one development machine, not a platform guarantee. The script starts an isolated backend on loopback port 8767, uses a temporary project directory, serves the existing production build, then stops and removes only its temporary data.

Environment: ${context.os}; ${context.cpu}; ${context.logicalCpus} logical CPUs; ${context.ramGiB} GiB RAM; Node ${context.node}; studio ${context.packageVersion}. Build with \`npm run build\` first. Install the optional test browser with \`npm run test:e2e:install\`. No native engines or AI models are downloaded by the benchmark.

Backend startup to first successful health response: **${results.backendStartupMs} ms**. Production files on disk: **${(results.productionBytes / 1024 / 1024).toFixed(2)} MiB**, including lazy editor/PDF/model modules and workers.${results.backendRssBytes ? ` Backend process tree working set/RSS after the requests: **${(results.backendRssBytes / 1024 / 1024).toFixed(2)} MiB**. Windows includes the virtual-environment redirector and its Python child; Linux/macOS read the server process RSS.` : ' Backend RSS was unavailable on this host.'}

| Operation | Samples | Median (ms) | P95 (ms) |
| --- | --- | --- | --- |
${table}

The SVG render includes a real Python plugin subprocess and polling every 20 ms, so it measures end-to-end completion with polling granularity. Browser timings create a fresh page and wait for DOMContentLoaded plus the React shell; they exclude editor startup until a project is opened. API requests run sequentially. Engine discovery may benefit from the process's dependency cache. The benchmark does not measure Manim/Blender rendering, Ollama latency, concurrent rendering throughput, or sustained CPU utilization.

The editor, PDF renderer/worker, and 3D viewer load on demand. Native engines start only for render requests. The server caches unchanged render inputs and streams status through SSE; automatic preview is debounced. Repeat measurements after changing dependencies, hardware, or the build. Raw measurements are in [performance-results.json](performance-results.json).
`,
  );
  console.log(JSON.stringify(report, null, 2));
} finally {
  await browser?.close();
  await server.stop();
}
