// Browser tests: `npm run test:browser` (the app) and `npm run test:voices`
// (natural voices, which download the real voice models once).
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.cjs',
  timeout: 3 * 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: process.env.CI ? 2 : undefined,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  // A step that cannot happen fails here rather than at the test's timeout.
  use: { actionTimeout: 30_000, navigationTimeout: 30_000 },
  projects: [
    { name: 'app', testIgnore: /voices\.spec/ },
    { name: 'voices', testMatch: /voices\.spec/, timeout: 10 * 60_000 },
  ],
});
