// @ts-check
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        headless: true,
        // Use a preinstalled browser when its version doesn't match @playwright/test
        // (e.g. PW_CHROMIUM_PATH=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome)
        launchOptions: process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
      },
    },
  ],
  webServer: {
    command: 'node server.cjs',
    port: 3000,
    reuseExistingServer: !process.env.CI,
  },
});
