import { test, expect, type APIRequestContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const headers = { 'X-Studio-Request': '1' };
async function project(request: APIRequestContext, name: string, engine = 'svg-example') {
  const response = await request.post('/api/projects', { headers, data: { name, engine } });
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json() as Promise<{ id: string; name: string }>;
}
async function open(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name, exact: false }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible();
}

test('dialogs isolate keyboard focus, suppress background shortcuts and restore focus', async ({
  page,
  request,
}) => {
  const p = await project(request, 'Dialog keyboard QA');
  await open(page, p.name);
  await page.getByRole('button', { name: 'Engine settings', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Engines & plugins', exact: true });
  await expect(dialog).toBeVisible();
  await expect
    .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press('Shift+Tab');
  await expect
    .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press('Control+Enter');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Approve local execution' })).toHaveCount(0);
  await page.keyboard.press('Tab');
  await expect
    .poll(() => dialog.evaluate((node) => node.contains(document.activeElement)))
    .toBe(true);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Engine settings', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Rename project', exact: true }).click();
  const rename = page.getByRole('dialog', { name: 'Rename project', exact: true });
  await expect(rename.getByLabel('Project name')).toBeFocused();
  await rename.getByLabel('Project name').fill('Renamed keyboard QA');
  await rename.getByLabel('Project name').press('Enter');
  await expect(rename).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Rename project', exact: true })).toBeFocused();
  const jobs = await (await request.get(`/api/projects/${p.id}/jobs`)).json();
  expect(jobs).toHaveLength(0);
});

test('Enter creates one project while repeated submits wait for the same real request', async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let creates = 0;
  await page.route('**/api/projects', async (route) => {
    if (route.request().method() === 'POST') {
      creates++;
      await held;
    }
    await route.continue();
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await expect(dialog.getByLabel('Project name')).toBeFocused();
  await dialog.getByLabel('Project name').fill('Single submit QA');
  await dialog.getByLabel('Rendering engine').selectOption('svg-example');
  try {
    await dialog.getByLabel('Project name').press('Enter');
    await expect.poll(() => creates).toBe(1);
    await dialog.getByLabel('Project name').press('Enter');
    await expect(
      dialog.getByRole('button', { name: 'Create project', exact: true }),
    ).toBeDisabled();
    expect(creates).toBe(1);
  } finally {
    release();
  }
  await expect(page.locator('.project-title')).toHaveText('Single submit QA');
  await expect(dialog).toHaveCount(0);
  expect(creates).toBe(1);
});

test('revisiting an engine selects its existing starter instead of trying to overwrite it', async ({
  page,
  request,
}) => {
  const p = await project(request, 'Round trip engine QA', 'p5');
  await open(page, p.name);
  async function change(id: string, existing: boolean) {
    await page.getByRole('combobox', { name: 'Active engine', exact: true }).selectOption(id);
    const dialog = page.getByRole('dialog', { name: 'Change engine', exact: true });
    const checkbox = dialog.getByRole('checkbox');
    if (existing) await expect(checkbox).not.toBeChecked();
    else await expect(checkbox).toBeChecked();
    await dialog.getByRole('button', { name: 'Change engine', exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Active engine', exact: true })).toHaveValue(
      id,
    );
  }
  await change('svg-example', false);
  const before = await (
    await request.get(`/api/projects/${p.id}/file`, { params: { path: 'main-svg-example.json' } })
  ).json();
  await change('p5', true);
  await change('svg-example', true);
  const after = await (
    await request.get(`/api/projects/${p.id}/file`, { params: { path: 'main-svg-example.json' } })
  ).json();
  expect(after).toEqual(before);
  await expect(page.locator('.console')).not.toContainText('overwrite');
});

test('the most recently clicked file wins when an earlier file response is delayed', async ({
  page,
  request,
}) => {
  const p = await project(request, 'File navigation race QA');
  for (const [path, content] of [
    ['alpha.txt', 'Alpha source'],
    ['beta.txt', 'Beta source'],
  ]) {
    expect(
      (await request.put(`/api/projects/${p.id}/file`, { headers, data: { path, content } })).ok(),
    ).toBeTruthy();
  }
  await open(page, p.name);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let requested = false;
  await page.route(`**/api/projects/${p.id}/file?path=alpha.txt`, async (route) => {
    requested = true;
    await held;
    await route.continue();
  });
  await page.locator('.file').filter({ hasText: 'alpha.txt' }).click();
  await expect.poll(() => requested).toBe(true);
  await page.locator('.file').filter({ hasText: 'beta.txt' }).click();
  await expect(page.locator('.tab.active-tab')).toContainText('beta.txt');
  const response = page.waitForResponse((value) => value.url().includes('path=alpha.txt'));
  release();
  await (await response).finished();
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect(page.locator('.tab.active-tab')).toContainText('beta.txt');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Beta source');
});

test('project ZIP export saves a dirty editor draft even with autosave switched off', async ({
  page,
  request,
}) => {
  const p = await project(request, 'ZIP draft export QA');
  await open(page, p.name);
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  const source = '{"title":"Latest unsaved export draft"}';
  const editor = page.locator('.monaco-editor textarea').first();
  await page.locator('.monaco-editor .view-lines').click();
  await editor.press(process.platform === 'darwin' ? 'Meta+Home' : 'Control+Home');
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
  await page.keyboard.press('Backspace');
  await expect
    .poll(() => page.locator('.monaco-editor .view-lines').textContent())
    .toMatch(/^\s*$/);
  await page.keyboard.insertText(source);
  const result = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Export project ZIP', exact: true }).click();
  const download = await result;
  const path = await download.path();
  expect(path).toBeTruthy();
  expect((await readFile(path!)).subarray(0, 2).toString()).toBe('PK');
  const saved = await (
    await request.get(`/api/projects/${p.id}/file`, { params: { path: 'main.json' } })
  ).json();
  expect(saved.content).toBe(source);
  await expect(page.locator('.project-title')).not.toContainText('●');
});

test('source plugins have no unusable remove action and unavailable engines cannot run from commands', async ({
  page,
  request,
}) => {
  const p = await project(request, 'Unavailable engine QA', 'blender');
  await open(page, p.name);
  const run = page.getByRole('button', { name: 'Run', exact: true });
  test.skip(
    await run.isEnabled(),
    'This machine has Blender; missing-dependency case does not apply.',
  );
  await page.getByRole('button', { name: 'Commands', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Run project', exact: false })).toBeDisabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: 'Engine settings', exact: true }).click();
  const row = page.locator('.engine-row').filter({ hasText: 'Example SVG generator' });
  await expect(row).toBeVisible();
  await expect(row.getByRole('button', { name: 'Remove registration' })).toHaveCount(0);
});
