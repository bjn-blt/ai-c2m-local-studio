import { test as base } from '@playwright/test';
import { resolve } from 'node:path';
import { startTestServer } from '../../scripts/test-server.mjs';

export { expect, type APIRequestContext, type Page } from '@playwright/test';

// A replacement Playwright worker must not inherit projects or registered
// plugins from a failed attempt. Each server owns a fresh temporary data folder.
export const test = base.extend<object, { studioURL: string }>({
  studioURL: [
    // eslint-disable-next-line no-empty-pattern
    async ({}, use) => {
      const server = await startTestServer(8766, resolve('examples/plugins'));
      try {
        await use(server.url);
      } finally {
        await server.stop();
      }
    },
    { scope: 'worker' },
  ],
  baseURL: async ({ studioURL }, use) => use(studioURL),
});

export const documentEnd = process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End';
