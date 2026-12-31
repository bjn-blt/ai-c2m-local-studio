import { expect, test, type APIRequestContext, type Page } from './studio-test';

const headers = { 'X-Studio-Request': '1' };
async function fixture(request: APIRequestContext, id: string, extension: string, bytes: Buffer) {
  const registered = await request.post('/api/plugins', {
    headers,
    data: {
      manifest: {
        api_version: 1,
        id,
        name: id,
        version: '1.0.0',
        license: 'MIT',
        language: 'python',
        input_extension: '.py',
        output_extension: extension,
        output_mime: 'application/octet-stream',
        executable: '{python}',
        args: ['{input}', '{output}'],
        installation: 'Isolated standard-Python preview regression fixture.',
        template: `import base64, sys\nfrom pathlib import Path\nPath(sys.argv[1]).write_bytes(base64.b64decode('${bytes.toString('base64')}'))\n`,
      },
    },
  });
  expect(registered.ok(), await registered.text()).toBeTruthy();
  const created = await request.post('/api/projects', { headers, data: { name: id, engine: id } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const project: { id: string; name: string } = await created.json();
  const rendered = await request.post(`/api/projects/${project.id}/render`, {
    headers,
    data: { approved_native_execution: true },
  });
  expect(rendered.ok(), await rendered.text()).toBeTruthy();
  const { id: jobId } = await rendered.json();
  await expect
    .poll(async () => (await (await request.get(`/api/jobs/${jobId}`)).json()).status)
    .toBe('succeeded');
  const job: { id: string; artifact: { url: string; mime: string } } = await (
    await request.get(`/api/jobs/${jobId}`)
  ).json();
  return { project, job };
}
async function open(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible();
}
function pdf() {
  const content = '0.5 g 20 20 360 360 re f\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 5 0 R >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 5 0 R >>',
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}endstream`,
  ];
  let value = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(value));
    value += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = Buffer.byteLength(value);
  value += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`)
    .join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(value);
}
function glb() {
  const data = Buffer.alloc(36);
  [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((value, index) => data.writeFloatLE(value, index * 4));
  const json = Buffer.from(
    JSON.stringify({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ mesh: 0 }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
      buffers: [{ byteLength: 36 }],
      bufferViews: [{ buffer: 0, byteLength: 36 }],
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
    }),
  );
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 32)]);
  const result = Buffer.alloc(28 + padded.length + data.length);
  result.write('glTF');
  result.writeUInt32LE(2, 4);
  result.writeUInt32LE(result.length, 8);
  result.writeUInt32LE(padded.length, 12);
  result.write('JSON', 16);
  padded.copy(result, 20);
  result.writeUInt32LE(data.length, 20 + padded.length);
  result.writeUInt32LE(0x004e4942, 24 + padded.length);
  data.copy(result, 28 + padded.length);
  return result;
}

test('a model identified by content loads even when its extension is generic', async ({
  page,
  request,
}) => {
  const { project, job } = await fixture(request, 'reg-model-mime', '.dat', glb());
  expect(job.artifact.mime).toBe('model/gltf-binary');
  await open(page, project.name);
  await expect(page.getByRole('button', { name: 'Wireframe', exact: true })).toBeEnabled({
    timeout: 5000,
  });
});

test('PDF fit width fills the padded viewport and follows a resize', async ({ page, request }) => {
  const { project } = await fixture(request, 'reg-pdf-fit', '.pdf', pdf());
  await open(page, project.name);
  const canvas = page.locator('.pdf-viewport canvas');
  await expect(canvas).toBeVisible();
  const checkFit = async () =>
    expect
      .poll(() =>
        page.locator('.pdf-viewport').evaluate((element) => {
          const style = getComputedStyle(element);
          const available =
            element.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          const canvas = element.querySelector('canvas')!;
          return Math.abs(available - canvas.getBoundingClientRect().width);
        }),
      )
      .toBeLessThan(2);
  await checkFit();
  await page.setViewportSize({ width: 1120, height: 900 });
  await checkFit();
});

test('a transient PDF canvas error does not trap page navigation in the error state', async ({
  page,
  request,
}) => {
  const { project } = await fixture(request, 'reg-pdf-recovery', '.pdf', pdf());
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    let failOnce = true;
    Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
      value: function (this: HTMLCanvasElement, kind: string, ...args: unknown[]) {
        if (failOnce && kind === '2d' && this.getAttribute('aria-label') === 'PDF page 1') {
          failOnce = false;
          return null;
        }
        return Reflect.apply(getContext, this, [kind, ...args]);
      },
    });
  });
  await open(page, project.name);
  await expect(page.locator('.pdf-viewport [role="alert"]')).toContainText(
    'This PDF page could not be rendered',
  );
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(page.locator('.pdf-viewport canvas')).toBeVisible({ timeout: 5000 });
  await expect(page.locator('.pdf-viewport canvas')).not.toHaveClass('is-rendering');
  await expect(page.locator('.pdf-viewport [role="alert"]')).toHaveCount(0);
});

for (const kind of ['plugin', 'model'] as const) {
  test(`hiding a ${kind} preview cancels its in-flight artifact request`, async ({
    page,
    request,
  }) => {
    const { project, job } = await fixture(
      request,
      `reg-${kind}-cancel`,
      kind === 'model' ? '.glb' : '.c2mnote',
      kind === 'model' ? glb() : Buffer.from('Temporary viewer request'),
    );
    let release!: () => void, entered!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const pattern = `**${job.artifact.url}`;
    await page.route(pattern, async (route) => {
      entered();
      await held;
      try {
        await route.continue();
      } catch {
        /* An aborted request may no longer be routable. */
      }
    });
    try {
      await open(page, project.name);
      await started;
      const [failed] = await Promise.all([
        page.waitForEvent('requestfailed', {
          predicate: (value) => value.url().endsWith(job.artifact.url),
          timeout: 30000,
        }),
        (async () => {
          await page.getByRole('button', { name: 'Toggle preview', exact: true }).click();
          await expect(page.locator('.preview-pane')).toHaveCount(0);
          release();
        })(),
      ]);
      expect(failed.failure()?.errorText).toMatch(/aborted|cancelled/i);
    } finally {
      release();
      await page.unroute(pattern);
    }
  });
}
