import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const headers = { 'X-Studio-Request': '1' };
async function createProject(request: APIRequestContext, engine: string, name: string) {
  const response = await request.post('/api/projects', { headers, data: { engine, name } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: string; name: string; entrypoint: string }>;
}
async function renderProject(request: APIRequestContext, id: string) {
  const response = await request.post(`/api/projects/${id}/render`, {
    headers,
    data: { approved_native_execution: true },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const { id: job } = await response.json();
  await expect
    .poll(async () => (await (await request.get(`/api/jobs/${job}`)).json()).status, {
      timeout: 30000,
    })
    .toBe('succeeded');
  return (await request.get(`/api/jobs/${job}`)).json();
}
async function openProject(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 30000 });
}
async function registerFixture(
  request: APIRequestContext,
  id: string,
  extension: string,
  mime: string,
  bytes: Buffer,
) {
  const template = `import base64, sys\nfrom pathlib import Path\nPath(sys.argv[1]).write_bytes(base64.b64decode('${bytes.toString('base64')}'))\n`;
  const response = await request.post('/api/plugins', {
    headers,
    data: {
      manifest: {
        api_version: 1,
        id,
        name: `Preview fixture ${id}`,
        version: '1.0.0',
        license: 'MIT',
        language: 'python',
        input_extension: '.py',
        output_extension: extension,
        output_mime: mime,
        executable: '{python}',
        args: ['{input}', '{output}'],
        installation: 'Standard Python. Generated only inside the isolated test data directory.',
        template,
      },
    },
  });
  expect(response.ok(), await response.text()).toBeTruthy();
  const project = await createProject(request, id, id);
  const job = await renderProject(request, project.id);
  return { project, job };
}
function twoPagePdf() {
  const contents = ['0 0 0 rg 20 20 360 360 re f\n', '0.5 g 20 20 360 360 re f\n'];
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 6 0 R >>',
    ...contents.map(
      (content) => `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`,
    ),
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(pdf);
  pdf +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
      .join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf);
}

test.beforeEach(async ({ page }) => {
  page.on('dialog', (dialog) => void dialog.accept());
});

test('neutral shell and all ten first-party engines are discoverable', async ({
  page,
  request,
}) => {
  const engines = (await (await request.get('/api/engines')).json()).engines as { id: string }[];
  for (const engine of [
    'manim',
    'motion-canvas',
    'blender',
    'three',
    'p5',
    'mermaid',
    'typst',
    'openscad',
    'tone',
    'ffmpeg',
  ])
    expect(engines.map((value) => value.id)).toContain(engine);
  await page.goto('/');
  await expect(page.locator('.app')).toBeVisible();
  for (const selector of ['header', 'aside', '.editor-pane', '.preview-pane', 'footer', '.run']) {
    const color = await page
      .locator(selector)
      .first()
      .evaluate((element) => getComputedStyle(element).backgroundColor);
    const channels = color
      .match(/[\d.]+/g)!
      .slice(0, 3)
      .map(Number);
    expect(
      Math.max(...channels) - Math.min(...channels),
      `${selector}: ${color}`,
    ).toBeLessThanOrEqual(1);
  }
  await page.getByRole('button', { name: 'New project', exact: true }).first().click();
  await expect(page.getByRole('combobox', { name: 'Rendering engine', exact: true })).toContainText(
    'Manim',
  );
});

test('create, edit, save, render, inspect, export and reopen a real external SVG plugin project', async ({
  page,
  request,
}, testInfo) => {
  const errors: string[] = [],
    external: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (
      !request.url().startsWith('http://127.0.0.1:8766/') &&
      !request.url().startsWith('blob:') &&
      !request.url().startsWith('data:')
    )
      external.push(request.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project', exact: true }).first().click();
  await page.getByLabel('Project name', { exact: true }).fill('E2E external SVG');
  await page
    .getByRole('combobox', { name: 'Rendering engine', exact: true })
    .selectOption('svg-example');
  await page.getByRole('button', { name: 'Create project', exact: true }).last().click();
  await expect(page.locator('.monaco-editor').first()).toBeVisible({ timeout: 30000 });
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('background');
  const editor = page.locator('.monaco-editor textarea').first();
  await page.locator('.monaco-editor .view-lines').click();
  await editor.press(process.platform === 'darwin' ? 'Meta+Home' : 'Control+Home');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.press('Backspace');
  await expect
    .poll(() => page.locator('.monaco-editor .view-lines').textContent())
    .toMatch(/^\s*$/);
  await page.keyboard.insertText(
    '{"title":"Professional local workflow","background":"#080808","accent":"#ffffff"}',
  );
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
  await page.getByRole('button', { name: /^(Run|Render)$/ }).click();
  await page.getByRole('button', { name: 'Approve and run', exact: true }).click();
  const image = page.locator('.image-viewport img');
  await expect(image).toBeVisible({ timeout: 30000 });
  await expect
    .poll(() => image.evaluate((element) => (element as HTMLImageElement).naturalWidth))
    .toBe(960);
  await page.getByRole('button', { name: 'Original', exact: true }).click();
  await expect(page.locator('.zoom-label')).toHaveText('100%');
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click();
  await expect(page.locator('.zoom-label')).toHaveText('125%');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const downloadEvent = page.waitForEvent('download');
  await page.locator('.preview-tools').getByRole('link', { name: 'Export', exact: false }).click();
  const download = await downloadEvent;
  expect(download.suggestedFilename()).toMatch(/\.svg$/);
  const projects = (await (await request.get('/api/projects')).json()) as {
    id: string;
    name: string;
    entrypoint: string;
  }[];
  const project = projects.find((project) => project.name === 'E2E external SVG')!;
  const source = await (
    await request.get(
      `/api/projects/${project.id}/file?path=${encodeURIComponent(project.entrypoint)}`,
    )
  ).json();
  expect(source.content).toContain('Professional local workflow');
  await openProject(page, 'E2E external SVG');
  await expect(page.locator('.image-viewport img')).toBeVisible();
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  await testInfo.attach('studio-monochrome-preview', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('PDF page navigation/zoom and STL orbit viewer run through registered format adapters', async ({
  page,
  request,
}) => {
  await registerFixture(request, 'e2e-pdf', '.pdf', 'application/pdf', twoPagePdf());
  await openProject(page, 'e2e-pdf');
  await expect(page.locator('.pdf-viewport canvas')).toBeVisible();
  await expect(page.getByLabel('PDF page', { exact: true })).toHaveValue('1');
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.getByLabel('PDF page', { exact: true })).toHaveValue('2');
  await page.getByLabel('PDF zoom', { exact: true }).selectOption('1.5');
  await expect
    .poll(() => page.locator('.pdf-viewport canvas').evaluate((element) => element.style.width))
    .toBe('600px');
  const stl = Buffer.from(
    'solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 10 0 0\nvertex 0 10 0\nendloop\nendfacet\nendsolid test\n',
  );
  await registerFixture(request, 'e2e-stl', '.stl', 'model/stl', stl);
  await openProject(page, 'e2e-stl');
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toBeEnabled({
    timeout: 30000,
  });
  await page.getByRole('button', { name: 'Wireframe', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.getByRole('button', { name: 'Fit / reset', exact: true }).click();
});

test('an unknown artifact offers a usable download without breaking the editor', async ({
  page,
  request,
}) => {
  await registerFixture(
    request,
    'e2e-unknown',
    '.xyz',
    'application/x-studio-test',
    Buffer.from('A deliberately unsupported format.'),
  );
  await openProject(page, 'e2e-unknown');
  await expect(page.getByText('This format is ready to export')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download artifact', exact: true })).toBeVisible();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
});

test('Tone synthesizes non-silent PCM audio and persists a WAV export', async ({
  page,
  request,
}) => {
  const project = await createProject(request, 'tone', 'E2E Tone composition');
  await renderProject(request, project.id);
  await openProject(page, project.name);
  const frame = page.frameLocator('iframe[title="Interactive preview"]');
  await expect(frame.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  expect(Number(await frame.locator('body').getAttribute('data-peak'))).toBeGreaterThan(0.001);
  await frame.getByRole('button', { name: 'Save WAV to studio', exact: true }).click();
  await expect(page.locator('.media-stage audio')).toBeVisible({ timeout: 30000 });
  await expect(page.getByLabel('Playback speed', { exact: true })).toBeVisible();
});

test('Motion Canvas runs actual animated TSX and records a WebM export', async ({
  page,
  request,
}) => {
  const project = await createProject(request, 'motion-canvas', 'E2E Motion Canvas animation');
  await renderProject(request, project.id);
  await openProject(page, project.name);
  const frame = page.frameLocator('iframe[title="Interactive preview"]');
  await expect(frame.locator('body')).toHaveAttribute('data-state', 'ready', { timeout: 30000 });
  const initial = await frame.locator('body').getAttribute('data-frame');
  await expect.poll(() => frame.locator('body').getAttribute('data-frame')).not.toBe(initial);
  await frame.getByRole('button', { name: /Record WebM/ }).click();
  await expect(frame.locator('#save-studio')).toBeVisible({ timeout: 30000 });
  expect(Number(await frame.locator('body').getAttribute('data-recorded-bytes'))).toBeGreaterThan(
    1000,
  );
  await frame.locator('#save-studio').click();
  await expect(page.locator('.media-stage video')).toBeVisible({ timeout: 30000 });
});

test('multiple tabs preserve edits, autosave persists files, and engine switching preserves source', async ({
  page,
  request,
}) => {
  const project = await createProject(request, 'p5', 'E2E project editing');
  const original = (
    await (await request.get(`/api/projects/${project.id}/file?path=${project.entrypoint}`)).json()
  ).content;
  await openProject(page, project.name);
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page
    .getByRole('textbox', { name: 'Project-relative file path', exact: true })
    .fill('notes.txt');
  await page.getByRole('button', { name: 'Create file', exact: true }).click();
  await expect(page.locator('.active-tab')).toContainText('notes.txt');
  const editor = page.locator('.monaco-editor textarea').first();
  await editor.focus();
  await page.keyboard.insertText('An unsaved draft survives tab switches.');
  await page
    .locator('.tabs')
    .getByRole('button', { name: project.entrypoint, exact: true })
    .click();
  await page
    .locator('.tabs')
    .getByRole('button', { name: /notes\.txt/ })
    .first()
    .click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(
    'An unsaved draft survives tab switches.',
  );
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).check();
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/projects/${project.id}/file?path=notes.txt`)).json())
          .content,
    )
    .toContain('An unsaved draft survives tab switches.');
  await page.getByRole('combobox', { name: 'Active engine', exact: true }).selectOption('three');
  await page.getByRole('textbox', { name: 'Entrypoint', exact: true }).fill('three-scene.js');
  await page
    .getByRole('checkbox', { name: 'Create a starter in this new file', exact: true })
    .check();
  await page.getByRole('button', { name: 'Change engine', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Active engine', exact: true })).toHaveValue(
    'three',
  );
  const savedOriginal = (
    await (await request.get(`/api/projects/${project.id}/file?path=${project.entrypoint}`)).json()
  ).content;
  expect(savedOriginal).toBe(original);
  await expect(page.locator('.active-tab')).toContainText('three-scene.js');
  await page.getByRole('button', { name: 'Toggle preview', exact: true }).click();
  await expect(page.locator('.preview-pane')).toHaveCount(0);
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+P' : 'Control+Shift+P');
  await page.getByRole('textbox', { name: 'Search commands', exact: true }).fill('Toggle preview');
  await page.keyboard.press('Enter');
  await expect(page.locator('.preview-pane')).toBeVisible();
});

test('plugin settings register, disable, enable and remove a custom engine without rebuilding', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Engine settings', exact: true }).click();
  await page.getByRole('button', { name: 'Add manifest', exact: true }).click();
  const manifest = {
    api_version: 1,
    id: 'e2e-ui-plugin',
    name: 'E2E custom engine UI',
    version: '1.0.0',
    license: 'MIT',
    language: 'python',
    input_extension: '.py',
    output_extension: '.svg',
    output_mime: 'image/svg+xml',
    executable: '{python}',
    args: ['{input}', '{output}'],
    installation: 'Uses standard Python.',
    template:
      'import sys\nfrom pathlib import Path\nPath(sys.argv[1]).write_text(\'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="white"/></svg>\')\n',
  };
  await page
    .getByRole('textbox', { name: 'Engine manifest JSON', exact: true })
    .fill(JSON.stringify(manifest));
  await page.getByRole('button', { name: 'Register engine', exact: true }).click();
  const row = page.locator('.engine-row').filter({ hasText: 'E2E custom engine UI' });
  await expect(row).toBeVisible();
  await row.getByRole('checkbox', { name: 'Enabled', exact: true }).click();
  await expect(row.getByRole('checkbox', { name: 'Enabled', exact: true })).not.toBeChecked();
  await row.getByRole('checkbox', { name: 'Enabled', exact: true }).click();
  await expect(row.getByRole('checkbox', { name: 'Enabled', exact: true })).toBeChecked();
  await row.getByRole('button', { name: 'Remove registration', exact: true }).click();
  await expect(row).toHaveCount(0);
});

test('OBJ, binary GLB and self-contained GLTF use the same model viewer', async ({
  page,
  request,
}) => {
  const obj = Buffer.from('o triangle\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n');
  await registerFixture(request, 'e2e-obj', '.obj', 'model/obj', obj);
  await openProject(page, 'e2e-obj');
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toBeEnabled({
    timeout: 30000,
  });
  const positions = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => positions.writeFloatLE(value, index * 4));
  const description = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  };
  const json = Buffer.from(JSON.stringify(description));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const glb = Buffer.alloc(12 + 8 + padded.length + 8 + positions.length);
  glb.write('glTF', 0);
  glb.writeUInt32LE(2, 4);
  glb.writeUInt32LE(glb.length, 8);
  glb.writeUInt32LE(padded.length, 12);
  glb.write('JSON', 16);
  padded.copy(glb, 20);
  glb.writeUInt32LE(positions.length, 20 + padded.length);
  glb.writeUInt32LE(0x004e4942, 24 + padded.length);
  positions.copy(glb, 28 + padded.length);
  await registerFixture(request, 'e2e-glb', '.glb', 'model/gltf-binary', glb);
  await openProject(page, 'e2e-glb');
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toBeEnabled({
    timeout: 30000,
  });
  const gltf = {
    ...description,
    buffers: [
      {
        byteLength: 36,
        uri: `data:application/octet-stream;base64,${positions.toString('base64')}`,
      },
    ],
  };
  await registerFixture(
    request,
    'e2e-gltf',
    '.gltf',
    'model/gltf+json',
    Buffer.from(JSON.stringify(gltf)),
  );
  await openProject(page, 'e2e-gltf');
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toBeEnabled({
    timeout: 30000,
  });
});

test('a discovered third-party preview receives actual file bytes in an isolated frame', async ({
  page,
  request,
}) => {
  const note =
    'A custom format renders without changing the core preview.\n<script>This must remain literal text.</script>';
  await registerFixture(
    request,
    'e2e-note',
    '.c2mnote',
    'application/x-c2m-note',
    Buffer.from(note),
  );
  const viewers = await (await request.get('/api/preview-plugins')).json();
  expect(viewers.viewers.map((viewer: { id: string }) => viewer.id)).toContain('plain-note-viewer');
  await openProject(page, 'e2e-note');
  const frame = page.frameLocator('iframe[title="Plugin preview"]');
  await expect(frame.getByRole('document', { name: 'Note contents', exact: true })).toHaveText(
    note,
  );
  await expect(page.locator('iframe[title="Plugin preview"]')).toHaveAttribute(
    'sandbox',
    'allow-scripts',
  );
  await expect(frame.locator('body script')).toHaveCount(1);
});

test('autosave and repeated manual saves serialize revisions while the editor keeps accepting changes', async ({
  page,
  request,
}) => {
  const project = await createProject(request, 'p5', 'E2E concurrent saving');
  const created = await request.post(`/api/projects/${project.id}/assets?path=race.txt`, {
    headers: { ...headers, 'Content-Type': 'application/octet-stream' },
    data: Buffer.alloc(0),
  });
  expect(created.ok()).toBeTruthy();
  await openProject(page, project.name);
  await page.locator('aside').getByRole('button', { name: 'race.txt', exact: true }).click();
  await expect(page.locator('.active-tab')).toContainText('race.txt');
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).check();
  const url = `/api/projects/${project.id}/file`;
  const writes: number[] = [];
  page.on('response', (response) => {
    if (response.url().endsWith(url) && response.request().method() === 'PUT')
      writes.push(response.status());
  });
  let releaseFirst!: () => void,
    enteredFirst!: () => void,
    attempts = 0;
  const firstEntered = new Promise<void>((resolve) => {
    enteredFirst = resolve;
  });
  const held = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  await page.route(`**${url}`, async (route) => {
    if (route.request().method() === 'PUT' && ++attempts === 1) {
      enteredFirst();
      await held;
    }
    await route.continue();
  });
  try {
    await page.locator('.monaco-editor .view-lines').click();
    await page.keyboard.insertText('First saved version.');
    // Hold the real debounced autosave request in flight while additional edits and saves occur.
    await firstEntered;
    await page.keyboard.insertText(' Latest editor version.');
    for (let index = 0; index < 3; index++)
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
    expect(attempts).toBe(1);
    releaseFirst();
    const expected = 'First saved version. Latest editor version.';
    await expect
      .poll(async () => (await (await request.get(`${url}?path=race.txt`)).json()).content)
      .toBe(expected);
    await expect(page.locator('.project-title')).not.toContainText('●');
    expect(writes).toEqual([200, 200]);
    await expect(page.locator('.console pre')).not.toContainText('changed on disk');
  } finally {
    releaseFirst();
    await page.unroute(`**${url}`);
  }
});

test('each file retains its own Monaco source and undo history across tab switches', async ({
  page,
  request,
}) => {
  const project = await createProject(request, 'p5', 'E2E independent editor models');
  for (const [path, source] of [
    ['alpha.txt', 'Alpha baseline.'],
    ['beta.txt', 'Beta baseline.'],
  ]) {
    const response = await request.post(`/api/projects/${project.id}/assets?path=${path}`, {
      headers: { ...headers, 'Content-Type': 'application/octet-stream' },
      data: Buffer.from(source),
    });
    expect(response.ok()).toBeTruthy();
  }
  await openProject(page, project.name);
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  const lines = page.locator('.monaco-editor .view-lines');
  const open = async (path: string) => {
    await page.locator('aside .file').filter({ hasText: path }).click();
    await expect(page.locator('.active-tab')).toContainText(path);
  };
  const append = async (text: string) => {
    await lines.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End');
    await page.keyboard.insertText(text);
  };
  await open('alpha.txt');
  await expect(lines).toContainText('Alpha baseline.');
  await append('ALPHAEDIT');
  await open('beta.txt');
  await expect(lines).toContainText('Beta baseline.');
  await append('BETAEDIT');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Z' : 'Control+Z');
  await expect(lines).toContainText('Beta baseline.');
  await expect(lines).not.toContainText('BETAEDIT');
  await open('alpha.txt');
  await expect(lines).toContainText('ALPHAEDIT');
  await lines.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Z' : 'Control+Z');
  await expect(lines).toContainText('Alpha baseline.');
  await expect(lines).not.toContainText('ALPHAEDIT');
  await open('beta.txt');
  await expect(lines).not.toContainText('Alpha');
  await expect(lines).not.toContainText('BETAEDIT');
  await open('alpha.txt');
  await lines.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+Z' : 'Control+Y');
  await expect(lines).toContainText('ALPHAEDIT');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+S' : 'Control+S');
  await expect
    .poll(
      async () =>
        (await (await request.get(`/api/projects/${project.id}/file?path=alpha.txt`)).json())
          .content,
    )
    .toBe('Alpha baseline.ALPHAEDIT');
  const beta = await (await request.get(`/api/projects/${project.id}/file?path=beta.txt`)).json();
  expect(beta.content).toBe('Beta baseline.');
});

for (const engine of ['p5', 'three'] as const) {
  test(`${engine} paints an animated canvas and exports real PNG through download and studio history`, async ({
    page,
    request,
  }) => {
    const project = await createProject(request, engine, `E2E ${engine} real PNG export`);
    const job = await renderProject(request, project.id);
    await openProject(page, project.name);
    const frame = page.frameLocator('iframe[title="Interactive preview"]');
    const canvas = frame.locator('canvas').first();
    await expect(canvas).toBeVisible();
    await expect
      .poll(() =>
        canvas.evaluate((element, kind) => {
          const target = element as HTMLCanvasElement;
          if (!target.width || !target.height) return false;
          if (kind === 'p5') {
            const context = target.getContext('2d');
            return (
              !!context &&
              context
                .getImageData(0, 0, target.width, target.height)
                .data.some((value, index) => index % 4 !== 3 && value > 80)
            );
          }
          const context = target.getContext('webgl2') || target.getContext('webgl');
          if (!context) return false;
          const pixels = new Uint8Array(target.width * target.height * 4);
          context.readPixels(
            0,
            0,
            target.width,
            target.height,
            context.RGBA,
            context.UNSIGNED_BYTE,
            pixels,
          );
          return pixels.some((value, index) => index % 4 !== 3 && value > 80);
        }, engine),
      )
      .toBe(true);
    const firstFrame = await canvas.evaluate((element) =>
      (element as HTMLCanvasElement).toDataURL('image/png'),
    );
    await expect
      .poll(() =>
        canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL('image/png')),
      )
      .not.toBe(firstFrame);
    await expect(frame.locator('#error')).toBeEmpty();
    const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const downloadEvent = page.waitForEvent('download');
    await frame.getByRole('button', { name: 'Download PNG', exact: true }).click();
    const downloaded = await downloadEvent;
    expect(downloaded.suggestedFilename()).toMatch(/\.png$/);
    const downloadPath = await downloaded.path();
    expect(downloadPath).not.toBeNull();
    const bytes = await readFile(downloadPath!);
    expect(bytes.subarray(0, 8)).toEqual(pngSignature);
    expect(bytes.readUInt32BE(16)).toBeGreaterThan(0);
    expect(bytes.readUInt32BE(20)).toBeGreaterThan(0);
    const exportResponse = page.waitForResponse(
      (response) =>
        response.url().includes(`/api/jobs/${job.id}/exports?`) &&
        response.request().method() === 'POST',
    );
    await frame.getByRole('button', { name: 'Save PNG to studio', exact: true }).click();
    const response = await exportResponse;
    expect(response.ok(), await response.text()).toBeTruthy();
    const artifact = await response.json();
    expect(artifact.mime).toBe('image/png');
    expect(artifact.preview_capability).toBe('image');
    const persisted = await request.get(artifact.url);
    expect(persisted.ok()).toBeTruthy();
    expect((await persisted.body()).subarray(0, 8)).toEqual(pngSignature);
    const image = page.locator('.image-viewport img');
    await expect(image).toBeVisible();
    await expect(image).toHaveAttribute('src', artifact.url);
    await expect(page.locator(`#render-history option[value="${artifact.id}"]`)).toHaveCount(1);
    const saved = await (await request.get(`/api/jobs/${job.id}`)).json();
    expect(saved.artifacts.some((item: { id: string }) => item.id === artifact.id)).toBe(true);
  });
}
