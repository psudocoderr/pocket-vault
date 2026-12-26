import { defineConfig } from '@playwright/test'

const port = 4173
const host = '127.0.0.1'
// PW_CHROMIUM points at a system Chromium when Playwright's own browser build isn't installed.
const executablePath = process.env.PW_CHROMIUM

export default defineConfig({
  testDir: 'e2e',
  testMatch: '**/*.e2e.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: `http://${host}:${port}`, 
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    launchOptions: executablePath ? { executablePath } : {},
  },
  webServer: {
    command: `npm run build && npm run preview -- --host ${host} --port ${port} --strictPort`, 
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
