import { test, expect, type Page, type APIRequestContext } from '@playwright/test';

const headers = { 'X-Studio-Request': '1' };
test.beforeEach(async ({ request }) => {
  const response = await request.put('/api/ai/provider', {
    headers,
    data: { mode: 'local', kind: 'ollama', base_url: 'http://127.0.0.1:11434' },
  });
  expect(response.ok()).toBeTruthy();
});
async function mockModels(page: Page, available = true) {
  await page.route('**/api/ai/models', (route) =>
    route.fulfill({ json: { available, models: available ? ['diagnostic-model'] : [] } }),
  );
}
async function openAI(
  page: Page,
  request: APIRequestContext,
  name: string,
  files: Record<string, string> = {},
) {
  const response = await request.post('/api/projects', { headers, data: { name, engine: 'p5' } });
  expect(response.ok()).toBeTruthy();
  const project = (await response.json()) as { id: string; entrypoint: string };
  for (const [path, content] of Object.entries(files)) {
    const saved = await request.put(`/api/projects/${project.id}/file`, {
      headers,
      data: { path, content },
    });
    expect(saved.ok()).toBeTruthy();
  }
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  await expect(page.locator('.monaco-editor').first()).toBeVisible();
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  await page.getByTitle('AI assistant', { exact: true }).click();
  return project;
}

test('AI chat can retry after a service error without resending an empty assistant message', async ({
  page,
  request,
}) => {
  await mockModels(page);
  let calls = 0;
  await page.route('**/api/ai/chat', async (route) => {
    calls++;
    if (calls === 1)
      return route.fulfill({
        status: 503,
        json: { detail: 'Temporarily unavailable; retry the request.' },
      });
    const payload = route.request().postDataJSON() as { messages: { content: string }[] };
    if (payload.messages.some((message) => !message.content.trim()))
      return route.fulfill({ status: 422, json: { detail: 'Empty assistant message rejected.' } });
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        JSON.stringify({ content: 'Retry succeeded without executing code.' }) +
        '\n' +
        JSON.stringify({ done: true }) +
        '\n',
    });
  });
  await openAI(page, request, 'AI retry regression');
  await page.getByRole('textbox', { name: 'AI prompt', exact: true }).fill('Explain this sketch.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ai-error')).toHaveText('Temporarily unavailable; retry the request.');
  await expect(page.getByRole('textbox', { name: 'AI prompt', exact: true })).toHaveValue(
    'Explain this sketch.',
  );
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Retry the explanation.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('Retry succeeded without executing code.', { exact: true }),
  ).toBeVisible({ timeout: 5000 });
  expect(calls).toBe(2);
});

test('AI chat works with a project open after the last source tab is closed', async ({
  page,
  request,
}) => {
  await mockModels(page);
  let sent = false;
  await page.route('**/api/ai/chat', (route) => {
    sent = true;
    const payload = route.request().postDataJSON() as { context: { file: string; source: string } };
    expect(payload.context.file).toBe('');
    expect(payload.context.source).toBe('');
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        JSON.stringify({ content: 'General engine help is available without an active file.' }) +
        '\n' +
        JSON.stringify({ done: true }) +
        '\n',
    });
  });
  const project = await openAI(page, request, 'AI no tab regression');
  await page.getByRole('button', { name: `Close ${project.entrypoint}`, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Generate', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Starter project', exact: true })).toBeEnabled();
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Explain the selected engine.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(
    page.getByText('General engine help is available without an active file.', { exact: true }),
  ).toBeVisible({ timeout: 5000 });
  expect(sent).toBeTruthy();
});

test('AI provider validation explains rejected remote endpoints and offline refresh recovers', async ({
  page,
}) => {
  await mockModels(page, false);
  await page.goto('/');
  await page.getByTitle('AI assistant', { exact: true }).click();
  await expect(page.getByText(/Local AI is unavailable/)).toBeVisible();
  await page.getByText('Connection settings', { exact: true }).click();
  await page
    .getByRole('textbox', { name: 'AI endpoint', exact: true })
    .fill('http://external.invalid');
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await expect(page.locator('.ai-error')).toContainText('127.0.0.1', { timeout: 5000 });
  await page.unroute('**/api/ai/models');
  await mockModels(page);
  await page.getByRole('button', { name: 'Reload connection', exact: true }).click();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('combobox', { name: 'Model', exact: true })).toHaveValue(
    'diagnostic-model',
  );
  await expect(page.getByText(/Local AI is unavailable/)).toHaveCount(0);
});

test('AI structured edits require review, reject changed originals, then apply without running', async ({
  page,
  request,
}) => {
  await mockModels(page);
  const updated = 'function setup() { createCanvas(320, 200); background(0); }\n';
  const notes = 'A reviewed helper file.\n';
  await page.route('**/api/ai/chat', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        JSON.stringify({
          content: JSON.stringify({
            edits: [
              { path: 'main.js', content: updated },
              { path: 'notes.txt', content: notes },
            ],
          }),
        }) +
        '\n' +
        JSON.stringify({ done: true }) +
        '\n',
    }),
  );
  const project = await openAI(page, request, 'AI reviewed apply regression');
  const sourceURL = `/api/projects/${project.id}/file?path=main.js`;
  const original = (await (await request.get(sourceURL)).json()).content as string;
  const sendProposal = async () => {
    await page
      .getByRole('textbox', { name: 'AI prompt', exact: true })
      .fill('Propose a sketch and helper file.');
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByText('REVIEW 2 PROPOSED FILES', { exact: true })).toBeVisible();
  };
  await sendProposal();
  expect((await (await request.get(sourceURL)).json()).content).toBe(original);
  expect((await request.get(`/api/projects/${project.id}/file?path=notes.txt`)).status()).toBe(404);
  expect(await (await request.get(`/api/projects/${project.id}/jobs`)).json()).toEqual([]);
  const changed = original + '\n// Saved outside the review.\n';
  expect(
    (
      await request.put(`/api/projects/${project.id}/file`, {
        headers,
        data: { path: 'main.js', content: changed },
      })
    ).ok(),
  ).toBeTruthy();
  await page.getByRole('button', { name: 'Apply approved files', exact: true }).click();
  await expect(page.locator('.ai-error')).toHaveText('File changed since review: main.js');
  expect((await (await request.get(sourceURL)).json()).content).toBe(changed);
  expect((await request.get(`/api/projects/${project.id}/file?path=notes.txt`)).status()).toBe(404);
  await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
  await sendProposal();
  let releaseApply: () => void = () => {};
  const held = new Promise<void>((resolve) => {
    releaseApply = resolve;
  });
  await page.route(`**/api/ai/projects/${project.id}/apply`, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Apply approved files', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Applying…', exact: true })).toBeDisabled();
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Keep this next request until apply completes.');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Starter project', exact: true })).toBeDisabled();
  releaseApply();
  await expect(
    page.getByText('Saved 2 approved files. Render separately when ready.', { exact: true }),
  ).toBeVisible();
  expect((await (await request.get(sourceURL)).json()).content).toBe(updated);
  expect(
    (await (await request.get(`/api/projects/${project.id}/file?path=notes.txt`)).json()).content,
  ).toBe(notes);
  expect(await (await request.get(`/api/projects/${project.id}/jobs`)).json()).toEqual([]);
  const projects = (await (await request.get('/api/projects')).json()) as {
    id: string;
    settings: { trusted_native?: boolean };
  }[];
  expect(projects.find((item) => item.id === project.id)?.settings.trusted_native).toBe(false);
});

test('AI multi-file approval preserves an unsaved draft in an inactive tab', async ({
  page,
  request,
}) => {
  await mockModels(page);
  await page.route('**/api/ai/chat', (route) =>
    route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        JSON.stringify({
          content: JSON.stringify({
            edits: [{ path: 'notes.txt', content: 'Suggested replacement.' }],
          }),
        }) +
        '\n' +
        JSON.stringify({ done: true }) +
        '\n',
    }),
  );
  const project = await openAI(page, request, 'AI inactive draft regression', {
    'notes.txt': 'Saved notes.',
  });
  await page.locator('aside').getByRole('button', { name: 'notes.txt', exact: true }).click();
  await expect(page.locator('.active-tab')).toContainText('notes.txt');
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Saved notes.');
  await page.locator('.monaco-editor textarea').first().focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+End' : 'Control+End');
  await page.keyboard.insertText(' Unsaved personal draft.');
  await page
    .locator('.tabs')
    .getByRole('button', { name: project.entrypoint, exact: true })
    .click();
  await expect(page.locator('.active-tab')).toContainText(project.entrypoint);
  await page.locator('.ai-files summary').click();
  await page.locator('.ai-files').getByRole('checkbox', { name: 'notes.txt', exact: true }).check();
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Suggest changes to my notes.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByText('REVIEW PROPOSED FILE', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Apply approved files', exact: true }).click();
  await expect(page.locator('.ai-error')).toContainText('Save unsaved changes in notes.txt');
  expect(
    (await (await request.get(`/api/projects/${project.id}/file?path=notes.txt`)).json()).content,
  ).toBe('Saved notes.');
  await page
    .locator('.tabs')
    .getByRole('button', { name: /notes\.txt/ })
    .first()
    .click();
  await expect(page.locator('.monaco-editor .view-lines')).toContainText('Unsaved personal draft.');
  expect(await (await request.get(`/api/projects/${project.id}/jobs`)).json()).toEqual([]);
});
