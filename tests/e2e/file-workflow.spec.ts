import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';

const headers = { 'X-Studio-Request': '1' };
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
);
const control = process.platform === 'darwin' ? 'Meta' : 'Control';
async function create(
  request: APIRequestContext,
  name: string,
  files: Record<string, string> = {},
) {
  const response = await request.post('/api/projects', { headers, data: { name, engine: 'p5' } });
  expect(response.ok()).toBeTruthy();
  const p = (await response.json()) as { id: string; name: string; entrypoint: string };
  for (const [path, content] of Object.entries(files))
    expect(
      (await request.put(`/api/projects/${p.id}/file`, { headers, data: { path, content } })).ok(),
    ).toBeTruthy();
  return p;
}
async function open(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
}
async function actions(page: Page, path: string) {
  await page.getByRole('button', { name: `Actions for ${path}`, exact: true }).click();
  return page.getByRole('group', { name: `File actions ${path}`, exact: true });
}
async function source(request: APIRequestContext, id: string, path: string) {
  return (await (await request.get(`/api/projects/${id}/file`, { params: { path } })).json())
    .content as string;
}

test('folder import preserves nested paths and source language while assets open in a safe viewer', async ({
  page,
  request,
}, info) => {
  const p = await create(request, 'Nested import workflow');
  await open(page, p.name);
  const folder = info.outputPath('package');
  await mkdir(join(folder, 'assets'), { recursive: true });
  await writeFile(join(folder, 'helper.ts'), 'export const label: string = "Nested source";\n');
  await writeFile(join(folder, 'assets', 'pixel.png'), png);
  await page.locator('input[webkitdirectory]').setInputFiles(folder);
  const review = page.getByRole('dialog', { name: 'Import project files', exact: true });
  await expect(review).toBeVisible();
  await review.getByLabel('Import destination folder').fill('bundle');
  await review.getByRole('button', { name: 'Import 2 files', exact: true }).click();
  await expect(review).toHaveCount(0);
  const image = 'bundle/package/assets/pixel.png',
    helper = 'bundle/package/helper.ts';
  await page.locator('aside').getByRole('button', { name: image, exact: true }).click();
  await expect(page.locator('.asset-viewer img')).toBeVisible();
  await expect
    .poll(() =>
      page.locator('.asset-viewer img').evaluate((node) => (node as HTMLImageElement).naturalWidth),
    )
    .toBe(1);
  await expect(page.locator('.monaco-editor')).toHaveCount(0);
  await page.locator('aside').getByRole('button', { name: helper, exact: true }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Nested source');
  await expect(page.getByLabel('Source language', { exact: true })).toHaveText('typescript');
  expect(await source(request, p.id, helper)).toContain('Nested source');
  const tree = (await (await request.get(`/api/projects/${p.id}/file-tree`)).json()) as {
    files: { path: string }[];
  };
  expect(tree.files.map((item) => item.path)).toEqual(
    expect.arrayContaining([image, helper, 'main.js']),
  );
  await info.attach('nested-file-workflow', {
    body: await page.screenshot(),
    contentType: 'image/png',
  });
});

test('entrypoint and folder moves preserve source, and dirty drafts block moves and keep undo', async ({
  page,
  request,
}) => {
  const p = await create(request, 'Entrypoint move workflow');
  await open(page, p.name);
  await page.getByRole('button', { name: 'New file', exact: true }).click();
  await page.getByLabel('Project-relative file path', { exact: true }).fill('scenes/alternate.js');
  await page.getByRole('button', { name: 'Create file', exact: true }).click();
  await expect(page.locator('.active-tab')).toContainText('scenes/alternate.js');
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.insertText('function setup() { createCanvas(40, 40); background(0); }\n');
  await page.keyboard.press(`${control}+s`);
  await expect.poll(() => source(request, p.id, 'scenes/alternate.js')).toContain('createCanvas');
  await (
    await actions(page, 'scenes/alternate.js')
  )
    .getByRole('button', { name: 'Set as entrypoint', exact: true })
    .click();
  await expect
    .poll(async () => (await (await request.get(`/api/projects/${p.id}`)).json()).entrypoint)
    .toBe('scenes/alternate.js');
  await (
    await actions(page, 'scenes')
  )
    .getByRole('button', { name: 'Rename or move', exact: true })
    .click();
  await page.getByLabel('New project-relative path', { exact: true }).fill('animation');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.locator('.active-tab')).toContainText('animation/alternate.js');
  await expect
    .poll(async () => (await (await request.get(`/api/projects/${p.id}`)).json()).entrypoint)
    .toBe('animation/alternate.js');
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.press(`${control}+End`);
  await page.keyboard.insertText('// UNSAVED_DRAFT');
  await (
    await actions(page, 'animation/alternate.js')
  )
    .getByRole('button', { name: 'Rename or move', exact: true })
    .click();
  await page.getByLabel('New project-relative path', { exact: true }).fill('animation/final.js');
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Save unsaved changes');
  await page.keyboard.press('Escape');
  await page.locator('aside').getByRole('button', { name: 'main.js', exact: true }).click();
  await page
    .locator('aside')
    .getByRole('button', { name: 'animation/alternate.js', exact: true })
    .click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('UNSAVED_DRAFT');
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.press(`${control}+z`);
  await expect(page.locator('.monaco-editor .view-lines')).not.toContainText('UNSAVED_DRAFT');
  expect(await source(request, p.id, 'animation/alternate.js')).not.toContain('UNSAVED_DRAFT');
  expect(await (await request.get(`/api/projects/${p.id}/jobs`)).json()).toHaveLength(0);
});

test('reviewed import skips collisions, checks replacement revisions, downloads bytes and never runs HTML', async ({
  page,
  request,
}) => {
  const p = await create(request, 'Collision and asset workflow', {
    'notes.txt': 'Original notes.',
  });
  await open(page, p.name);
  const binary = Buffer.from([0, 255, 0, 12]);
  const replacement = {
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Reviewed replacement.'),
  };
  await page.getByLabel('Import project files', { exact: true }).setInputFiles([
    replacement,
    { name: 'binary.dat', mimeType: 'application/octet-stream', buffer: binary },
    {
      name: 'unsafe.html',
      mimeType: 'text/html',
      buffer: Buffer.from('<script>window.FILE_ASSET_EXECUTED=true</script>'),
    },
  ]);
  let review = page.getByRole('dialog', { name: 'Import project files', exact: true });
  await expect(review.getByLabel('Action for notes.txt')).toHaveValue('skip');
  await review.getByRole('button', { name: 'Import 2 files', exact: true }).click();
  await expect(review).toHaveCount(0);
  expect(await source(request, p.id, 'notes.txt')).toBe('Original notes.');
  await page.locator('aside').getByRole('button', { name: 'binary.dat', exact: true }).click();
  await expect(
    page.locator('.asset-viewer').getByText('This file is available to download', { exact: true }),
  ).toBeVisible();
  const downloadEvent = page.waitForEvent('download');
  await page
    .locator('.asset-viewer .preview-tools')
    .getByRole('link', { name: /Download file/ })
    .click();
  const download = await downloadEvent;
  expect(await readFile((await download.path())!)).toEqual(binary);
  await page.locator('aside').getByRole('button', { name: 'unsafe.html', exact: true }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('FILE_ASSET_EXECUTED');
  expect(await page.evaluate(() => 'FILE_ASSET_EXECUTED' in window)).toBe(false);
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.getByLabel('Import project files', { exact: true }).setInputFiles(replacement);
  review = page.getByRole('dialog', { name: 'Import project files', exact: true });
  await review.getByLabel('Action for notes.txt').selectOption('replace');
  expect(
    (
      await request.put(`/api/projects/${p.id}/file`, {
        headers,
        data: { path: 'notes.txt', content: 'Newer external notes.' },
      })
    ).ok(),
  ).toBeTruthy();
  await review.getByRole('button', { name: 'Import 1 file', exact: true }).click();
  await expect(review.getByRole('alert')).toContainText('changed');
  expect(await source(request, p.id, 'notes.txt')).toBe('Newer external notes.');
  await review.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByLabel('Import project files', { exact: true }).setInputFiles(replacement);
  review = page.getByRole('dialog', { name: 'Import project files', exact: true });
  await review.getByLabel('Action for notes.txt').selectOption('replace');
  await review.getByRole('button', { name: 'Import 1 file', exact: true }).click();
  await expect(review).toHaveCount(0);
  expect(await source(request, p.id, 'notes.txt')).toBe('Reviewed replacement.');
});

test('filtering finds nested files and deletion is confirmed while protecting the entrypoint', async ({
  page,
  request,
}) => {
  const p = await create(request, 'Filtered deletion workflow', {
    'notes/reference.txt': 'Reference text.',
  });
  await open(page, p.name);
  await expect(
    (await actions(page, 'main.js')).getByRole('button', { name: 'Delete file', exact: true }),
  ).toBeDisabled();
  await page.getByRole('button', { name: 'Actions for main.js', exact: true }).click();
  await page.getByLabel('Filter project files').fill('reference');
  await expect(
    page.locator('aside').getByRole('button', { name: 'main.js', exact: true }),
  ).toHaveCount(0);
  await page
    .locator('aside')
    .getByRole('button', { name: 'notes/reference.txt', exact: true })
    .click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Reference text.');
  await page.getByLabel('Filter project files').fill('');
  await (
    await actions(page, 'notes/reference.txt')
  )
    .getByRole('button', { name: 'Delete file', exact: true })
    .click();
  await expect(page.getByRole('dialog', { name: 'Delete project files' })).toBeVisible();
  await page.keyboard.press('Escape');
  expect(await source(request, p.id, 'notes/reference.txt')).toBe('Reference text.');
  await (
    await actions(page, 'notes/reference.txt')
  )
    .getByRole('button', { name: 'Delete file', exact: true })
    .click();
  await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(
    page.locator('aside').getByRole('button', { name: 'notes/reference.txt', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('.active-tab')).toContainText('main.js');
  expect(
    (
      await request.get(`/api/projects/${p.id}/file`, { params: { path: 'notes/reference.txt' } })
    ).status(),
  ).toBe(404);
  expect(await source(request, p.id, 'main.js')).toContain('function setup');
});

test('dropped SVG assets can switch to source and refresh the saved preview without losing drafts', async ({
  page,
  request,
}) => {
  const p = await create(request, 'SVG source and drop workflow');
  await open(page, p.name);
  const svg = (size: number) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="white"/></svg>`;
  const transfer = await page.evaluateHandle((value) => {
    const data = new DataTransfer();
    data.items.add(new File([value], 'icon.svg', { type: 'image/svg+xml' }));
    return data;
  }, svg(40));
  await page.locator('aside').dispatchEvent('dragover', { dataTransfer: transfer });
  await page.locator('aside').dispatchEvent('drop', { dataTransfer: transfer });
  const review = page.getByRole('dialog', { name: 'Import project files', exact: true });
  await review.getByLabel('Import destination folder').fill('assets');
  await review.getByRole('button', { name: 'Import 1 file', exact: true }).click();
  await expect(review).toHaveCount(0);
  await page.locator('aside').getByRole('button', { name: 'assets/icon.svg', exact: true }).click();
  await expect(page.locator('.asset-viewer img')).toBeVisible();
  await page.getByRole('button', { name: 'Edit source', exact: true }).click();
  await expect(page.getByLabel('Source language', { exact: true })).toHaveText('xml');
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.press(`${control}+a`);
  await page.keyboard.press('Backspace');
  await page.keyboard.insertText(svg(50));
  await page.getByRole('button', { name: 'Preview file', exact: true }).click();
  await expect(
    page.getByText('Preview shows the saved file. Save your source changes to update it.', {
      exact: true,
    }),
  ).toBeVisible();
  await expect
    .poll(() =>
      page.locator('.asset-viewer img').evaluate((node) => (node as HTMLImageElement).naturalWidth),
    )
    .toBe(40);
  await page.keyboard.press(`${control}+s`);
  await expect
    .poll(() =>
      page.locator('.asset-viewer img').evaluate((node) => (node as HTMLImageElement).naturalWidth),
    )
    .toBe(50);
  await expect(page.locator('.asset-draft-note')).toHaveCount(0);
  expect(await source(request, p.id, 'assets/icon.svg')).toBe(svg(50));
});

test('pending navigation and file deletion keep dialogs isolated, and late project deletion cannot clear another project draft', async ({
  page,
  request,
}) => {
  const a = await create(request, 'Pending workflow A');
  const b = await create(request, 'Pending workflow B', { 'notes.txt': 'Deletion reference.' });
  await open(page, a.name);
  let releaseOpen!: () => void;
  const heldOpen = new Promise<void>((resolve) => {
    releaseOpen = resolve;
  });
  let loading = false;
  await page.route(`**/api/projects/${b.id}`, async (route) => {
    if (route.request().method() === 'GET' && !loading) {
      loading = true;
      await heldOpen;
    }
    await route.continue();
  });
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(b.name) }).click();
  await expect.poll(() => loading).toBe(true);
  let dialog = page.getByRole('dialog', { name: 'Open project', exact: true });
  await expect(dialog).toHaveAttribute('aria-busy', 'true');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeDisabled();
  await page.locator('.monaco-editor textarea').evaluate((node) => node.focus());
  expect(
    await page
      .locator('.monaco-editor textarea')
      .evaluate((node) => node === document.activeElement),
  ).toBe(false);
  releaseOpen();
  await expect(page.locator('.project-title')).toHaveText(b.name);
  await expect(dialog).toHaveCount(0);
  await page.unroute(`**/api/projects/${b.id}`);

  await page.locator('aside').getByRole('button', { name: 'notes.txt', exact: true }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Deletion reference.');
  let releaseDelete!: () => void;
  const heldDelete = new Promise<void>((resolve) => {
    releaseDelete = resolve;
  });
  let deleted = false;
  await page.route(`**/api/projects/${b.id}/files/delete`, async (route) => {
    const response = await route.fetch();
    deleted = true;
    await heldDelete;
    await route.fulfill({ response });
  });
  await (
    await actions(page, 'notes.txt')
  )
    .getByRole('button', { name: 'Delete file', exact: true })
    .click();
  await page.getByRole('button', { name: 'Delete permanently', exact: true }).click();
  await expect.poll(() => deleted).toBe(true);
  dialog = page.getByRole('dialog', { name: 'Delete project files', exact: true });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Close dialog', exact: true })).toBeDisabled();
  await page.locator('.monaco-editor textarea').evaluate((node) => node.focus());
  expect(
    await page
      .locator('.monaco-editor textarea')
      .evaluate((node) => node === document.activeElement),
  ).toBe(false);
  releaseDelete();
  await expect(dialog).toHaveCount(0);
  await page.unroute(`**/api/projects/${b.id}/files/delete`);

  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(a.name) }).click();
  await expect(page.locator('.project-title')).toHaveText(a.name);
  let releaseProjectDelete!: () => void;
  const heldProjectDelete = new Promise<void>((resolve) => {
    releaseProjectDelete = resolve;
  });
  let projectDeleted = false;
  await page.route(`**/api/projects/${a.id}`, async (route) => {
    if (route.request().method() !== 'DELETE') return route.continue();
    const response = await route.fetch();
    projectDeleted = true;
    await heldProjectDelete;
    await route.fulfill({ response });
  });
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: 'Delete project', exact: true }).click();
  await expect.poll(() => projectDeleted).toBe(true);
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(b.name) }).click();
  await expect(page.locator('.project-title')).toHaveText(b.name);
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.press(`${control}+End`);
  await page.keyboard.insertText('// B_NEW_DRAFT');
  const completedDelete = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/projects/${a.id}`) && response.request().method() === 'DELETE',
  );
  releaseProjectDelete();
  await (await completedDelete).finished();
  await expect
    .poll(async () =>
      (await (await request.get('/api/projects')).json()).some(
        (item: { id: string }) => item.id === a.id,
      ),
    )
    .toBe(false);
  await expect(page.locator('.project-title')).toContainText(b.name);
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('B_NEW_DRAFT');
  expect(await source(request, b.id, 'main.js')).not.toContain('B_NEW_DRAFT');
});
