import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 420_000,
  expect: { timeout: 20_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: process.env.PW_CHANNEL || 'chrome',
    headless: true,
    viewport: { width: 1024, height: 640 },
    actionTimeout: 15_000,
    screenshot: 'only-on-failure',
    launchOptions: {
      args: ['--no-sandbox', '--ignore-gpu-blocklist', '--enable-webgl', '--use-gl=angle', '--use-angle=swiftshader'],
    },
  },
  webServer: {
    command: 'npm run preview -- --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
