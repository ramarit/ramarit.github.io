import { defineConfig, devices } from '@playwright/test'

// End-to-end checks of the scroll scenes. They drive real scrolling in Chromium against the
// dev server (or BASE_URL, e.g. a running one), and read the scenes' state off the DOM.
const port = 4331
const baseURL = process.env.BASE_URL ?? `http://localhost:${port}`

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
  webServer: process.env.BASE_URL
    ? undefined
    : {
        // The dev server needs Node ≥22; `npx -p node@24` gets one where the system Node is older.
        command: `npx -y -p node@24 node node_modules/astro/bin/astro.mjs dev --port ${port}`,
        url: baseURL,
        reuseExistingServer: true,
        timeout: 120_000,
      },
})
