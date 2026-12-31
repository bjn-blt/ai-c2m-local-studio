import { test, expect } from '@playwright/test';

test('browser refresh protects unsaved source and stops warning once all drafts are saved', async ({
  page,
  request,
}) => {
  const response = await request.post('/api/projects', {
    headers: { 'X-Studio-Request': '1' },
    data: { name: 'Unsaved browser navigation', engine: 'p5' },
  });
  expect(response.ok()).toBeTruthy();
  const project = (await response.json()) as { id: string; name: string; entrypoint: string };
  const readSource = async () =>
    (
      await (
        await request.get(`/api/projects/${project.id}/file`, {
          params: { path: project.entrypoint },
        })
      ).json()
    ).content as string;

  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(project.name) }).click();
  await expect(page.locator('.monaco-editor')).toBeVisible();
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  await page.locator('.monaco-editor textarea').focus();
  await page.keyboard.press(`${process.platform === 'darwin' ? 'Meta' : 'Control'}+End`);
  await page.keyboard.insertText('// DRAFT_RETAINED_AFTER_CANCELLED_RELOAD');
  await expect(page.locator('.project-title')).toContainText('●');
  expect(await readSource()).not.toContain('DRAFT_RETAINED_AFTER_CANCELLED_RELOAD');

  const warningEvent = page.waitForEvent('dialog');
  const cancelledReload = page.reload({ timeout: 3000 }).catch(() => null);
  const warning = await warningEvent;
  expect(warning.type()).toBe('beforeunload');
  await warning.dismiss();
  await cancelledReload;
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(
    'DRAFT_RETAINED_AFTER_CANCELLED_RELOAD',
  );
  expect(await readSource()).not.toContain('DRAFT_RETAINED_AFTER_CANCELLED_RELOAD');

  await page.getByRole('button', { name: 'Save all files', exact: true }).click();
  await expect.poll(readSource).toContain('DRAFT_RETAINED_AFTER_CANCELLED_RELOAD');
  await expect(page.locator('.project-title')).not.toContainText('●');
  const unexpectedDialogs: string[] = [];
  page.on('dialog', async (dialog) => {
    unexpectedDialogs.push(dialog.type());
    await dialog.accept();
  });
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open project', exact: true })).toBeVisible();
  expect(unexpectedDialogs).toEqual([]);
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(project.name) }).click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText(
    'DRAFT_RETAINED_AFTER_CANCELLED_RELOAD',
  );
});
