import { expect, test } from '@playwright/test';

test('p5 loads local image and JSON paths plus a classic helper without external requests', async ({
  page,
  request,
}) => {
  const headers = { 'X-Studio-Request': '1' };
  const created = await request.post('/api/projects', {
    headers,
    data: { name: 'P5 local file package', engine: 'p5' },
  });
  const project = (await created.json()) as { id: string };
  const original = (await (
    await request.get(`/api/projects/${project.id}/file?path=main.js`)
  ).json()) as { revision: string };
  const files = {
    'lib/palette.js': "const ink = 'white';",
    'assets/tile.svg':
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="white"/></svg>',
    'data/config.json': '{"width":32}',
  };
  const imported = await request.post(`/api/projects/${project.id}/files/import`, {
    headers,
    data: {
      files: Object.entries(files).map(([path, content]) => ({
        path,
        content_base64: Buffer.from(content).toString('base64'),
      })),
    },
  });
  expect(imported.ok(), await imported.text()).toBeTruthy();
  const saved = await request.put(`/api/projects/${project.id}/file`, {
    headers,
    data: {
      path: 'main.js',
      revision: original.revision,
      content: `studioInclude('lib/palette.js');
let tile, options;
function preload(){ tile = loadImage('assets/tile.svg'); options = loadJSON('data/config.json'); }
function setup(){ createCanvas(160,100); background(0); image(tile,20,20,32,32); noStroke(); fill(ink); rect(80,20,options.width,32); }
`,
    },
  });
  expect(saved.ok()).toBeTruthy();
  const started = await request.post(`/api/projects/${project.id}/render`, {
    headers,
    data: { approved_native_execution: true },
  });
  const { id } = (await started.json()) as { id: string };
  await expect
    .poll(async () => (await (await request.get(`/api/jobs/${id}`)).json()).status)
    .toBe('succeeded');
  const external: string[] = [];
  page.on('request', (req) => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).hostname !== '127.0.0.1')
      external.push(req.url());
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: /P5 local file package/ }).click();
  const frame = page.frameLocator('iframe[title="Interactive preview"]');
  await expect(frame.locator('canvas')).toBeVisible();
  await expect
    .poll(() =>
      frame.locator('canvas').evaluate((canvas) => {
        const context = (canvas as HTMLCanvasElement).getContext('2d')!;
        return [
          Array.from(context.getImageData(25, 25, 1, 1).data),
          Array.from(context.getImageData(85, 25, 1, 1).data),
        ];
      }),
    )
    .toEqual([
      [255, 255, 255, 255],
      [255, 255, 255, 255],
    ]);
  await expect(frame.locator('#error')).toBeEmpty();
  expect(external).toEqual([]);
});
