import { test, expect, type Page } from '@playwright/test';

const headers = { 'X-Studio-Request': '1' };
const key = 'synthetic-browser-test-key';
const local = { mode: 'local', kind: 'ollama', base_url: 'http://127.0.0.1:11434' };

test.beforeEach(async ({ request }) => {
  expect((await request.put('/api/ai/provider', { headers, data: local })).ok()).toBeTruthy();
});
test.afterEach(async ({ request }) => {
  await request.put('/api/ai/provider', { headers, data: local });
});

async function openExternal(page: Page) {
  await page.goto('/');
  await page.getByTitle('AI assistant', { exact: true }).click();
  await page.getByRole('button', { name: 'External', exact: true }).click();
  await expect(page.getByLabel('AI API key', { exact: true })).toBeVisible();
}
async function saveExternal(page: Page) {
  await page.getByLabel('Model', { exact: true }).fill('account-chat-model');
  await page.getByLabel('AI API key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Save connection', exact: true })).toBeEnabled();
  await expect(page.getByText('Key saved · this server session', { exact: true })).toBeVisible();
}

test('external connection keeps secrets private, forgets keys, and preserves the local profile', async ({
  page,
  request,
}) => {
  await openExternal(page);
  await expect(page.getByRole('button', { name: 'Local', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh', exact: true })).toHaveCount(0);
  await expect(page.getByRole('note')).toContainText('api.openai.com');
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('A prompt kept while connecting.');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  await saveExternal(page);
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveValue('');
  await expect(page.getByRole('textbox', { name: 'AI prompt', exact: true })).toHaveValue(
    'A prompt kept while connecting.',
  );
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeEnabled();
  const safe = await request.get('/api/ai/provider');
  expect(await safe.text()).not.toContain(key);
  expect(
    await page.evaluate(() =>
      JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }),
    ),
  ).not.toContain(key);
  await page.getByRole('button', { name: 'Local', exact: true }).click();
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'AI endpoint', exact: true })).toHaveValue(
    local.base_url,
  );
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await expect(page.getByText('Saved connection', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'External', exact: true }).click();
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('account-chat-model');
  await expect(page.getByText('Key saved · this server session', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await page.getByRole('button', { name: 'Forget key', exact: true }).click();
  await expect(
    page.getByText('API key forgotten for this connection.', { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
  expect((await (await request.get('/api/ai/provider')).json()).has_api_key).toBe(false);
});

test('provider presets select the correct protocol and custom endpoint errors never reveal keys', async ({
  page,
}) => {
  await openExternal(page);
  const preset = page.getByRole('combobox', { name: 'External provider preset', exact: true });
  const protocol = page.getByRole('combobox', { name: 'AI provider API', exact: true });
  const endpoint = page.getByRole('textbox', { name: 'AI endpoint', exact: true });
  await expect(protocol).toHaveValue('openai-responses');
  await page.getByLabel('AI API key', { exact: true }).fill(key);
  await preset.selectOption('anthropic');
  await expect(protocol).toHaveValue('anthropic');
  await expect(endpoint).toHaveValue('https://api.anthropic.com/v1');
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveValue('');
  await preset.selectOption('gemini');
  await expect(protocol).toHaveValue('openai-compatible');
  await expect(endpoint).toHaveValue('https://generativelanguage.googleapis.com/v1beta/openai');
  await preset.selectOption('custom');
  await endpoint.fill('http://provider.example.com/v1');
  await page.getByLabel('AI API key', { exact: true }).fill(key);
  await page.getByRole('button', { name: 'Save connection', exact: true }).click();
  await expect(page.locator('.ai-panel').getByRole('alert')).toContainText('HTTPS');
  await expect(page.locator('.ai-panel').getByRole('alert')).not.toContainText(key);
  await expect(page.getByLabel('AI API key', { exact: true })).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
});

test('external chat sends only chosen context and still requires review before file application', async ({
  page,
  request,
}) => {
  const created = await request.post('/api/projects', {
    headers,
    data: { name: 'External AI review', engine: 'p5' },
  });
  const project = (await created.json()) as { id: string };
  const before = (await (
    await request.get(`/api/projects/${project.id}/file?path=main.js`)
  ).json()) as { content: string };
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: /External AI review/ }).click();
  await page.getByRole('checkbox', { name: 'Autosave', exact: true }).uncheck();
  await page.getByTitle('AI assistant', { exact: true }).click();
  await page.getByRole('button', { name: 'External', exact: true }).click();
  await saveExternal(page);
  await page.getByRole('checkbox', { name: 'Active file', exact: true }).uncheck();
  let calls = 0;
  const replacement = 'function setup() { createCanvas(320, 200); background(0); }\n';
  await page.route('**/api/ai/chat', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown> & {
      context: { source: string; files: unknown[]; error: string };
      provider_id: string;
    };
    expect(body.api_key).toBeUndefined();
    expect(body.provider_id).toMatch(/^[a-f0-9]{64}$/);
    expect(body.context.source).toBe('');
    expect(body.context.files).toEqual([]);
    expect(body.context.error).toBe('');
    calls++;
    return route.fulfill({
      contentType: 'application/x-ndjson',
      body:
        calls === 1
          ? JSON.stringify({
              error: 'The AI provider rejected the API key. Check the saved key.',
            }) + '\n'
          : JSON.stringify({ content: '```js\n' + replacement + '```' }) +
            '\n' +
            JSON.stringify({ done: true }) +
            '\n',
    });
  });
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Suggest a minimal sketch.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ai-panel').getByRole('alert')).toContainText('rejected the API key');
  await expect(page.getByRole('textbox', { name: 'AI prompt', exact: true })).toHaveValue(
    'Suggest a minimal sketch.',
  );
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Apply to editor', exact: true })).toBeVisible();
  expect(
    (await (await request.get(`/api/projects/${project.id}/file?path=main.js`)).json()).content,
  ).toBe(before.content);
  await page.getByRole('button', { name: 'Apply to editor', exact: true }).click();
  await expect(
    page.getByText('Applied to editor. Save and render when ready.', { exact: true }),
  ).toBeVisible();
  expect(
    (await (await request.get(`/api/projects/${project.id}/file?path=main.js`)).json()).content,
  ).toBe(before.content);
  expect(await (await request.get(`/api/projects/${project.id}/jobs`)).json()).toEqual([]);
});

test('changing the active destination in another tab blocks a stale external conversation', async ({
  page,
  request,
}) => {
  await openExternal(page);
  let releaseStatus!: () => void;
  const statusGate = new Promise<void>((resolve) => {
    releaseStatus = resolve;
  });
  await page.route('**/api/ai/models', async (route) => {
    await statusGate;
    await route.continue();
  });
  await saveExternal(page);
  await request.put('/api/ai/provider', {
    headers,
    data: {
      mode: 'external',
      kind: 'openai-compatible',
      base_url: 'https://other.example.com/v1',
      model: 'another-model',
    },
  });
  releaseStatus();
  await expect(page.locator('.ai-panel').getByRole('alert')).toContainText(
    'active AI connection changed',
  );
  await page
    .getByRole('textbox', { name: 'AI prompt', exact: true })
    .fill('Keep this prompt at the displayed destination.');
  await page.getByRole('button', { name: 'Send', exact: true }).click();
  await expect(page.locator('.ai-panel').getByRole('alert')).toContainText(
    'active AI connection changed',
  );
  await expect(page.getByRole('textbox', { name: 'AI prompt', exact: true })).toHaveValue(
    'Keep this prompt at the displayed destination.',
  );
  await page.getByRole('button', { name: 'Reload connection', exact: true }).click();
  await expect(page.getByRole('note')).toContainText('other.example.com');
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeDisabled();
});
