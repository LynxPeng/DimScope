import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: './e2e', timeout: 45000, workers: 1,
  use: { channel: 'chrome', baseURL: process.env.DIMSCOPE_TEST_URL || 'http://127.0.0.1:8765', viewport: { width: 1600, height: 1000 },
    launchOptions: { args: process.env.SOFTWARE_RENDERING ? ['--enable-webgl', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [] } },
  reporter: 'list', outputDir: 'artifacts/test-results'
});
