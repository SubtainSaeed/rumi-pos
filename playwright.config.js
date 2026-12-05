// @ts-check
const { defineConfig } = require('@playwright/test');

module.exports = defineConfig({
  testDir: 'tests',
  timeout: 60_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:4173/',
    viewport: { width: 1280, height: 800 }, // 10–11" tablet, landscape
    serviceWorkers: 'block',
    actionTimeout: 10_000,
  },
  webServer: { command: 'node tests/server.js', url: 'http://localhost:4173/', reuseExistingServer: true },
});
