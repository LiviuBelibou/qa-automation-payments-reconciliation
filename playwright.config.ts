import { defineConfig } from '@playwright/test';
const offline = process.env.OFFLINE === '1';
const baseURL = 'http://127.0.0.1:3198';
export default defineConfig({
  testDir: './tests',
  workers: 2,
  forbidOnly: true,
  retries: 0,
  reporter: [
    ['list'],
    [
      'html',
      {
        open: 'never',
        outputFolder: offline
          ? 'playwright-report/offline'
          : 'playwright-report/api',
      },
    ],
  ],
  use: { baseURL },
  webServer: offline
    ? undefined
    : {
        command: 'npm start',
        url: baseURL + '/health',
        reuseExistingServer: false,
      },
});
