import { defineConfig, devices } from '@playwright/test';

// F1 evaluation, apart from the e2e suite: slow, writes reports, never gates CI on its own.
const PORT = 4181;

export default defineConfig({
  testDir: 'eval',
  testMatch: '*.eval.ts',
  timeout: 10 * 60_000,
  reporter: 'list',
  use: { baseURL: `http://localhost:${PORT}/`, locale: 'ar' },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'webkit-iphone', use: { ...devices['iPhone 14'] } },
  ],
  webServer: {
    command: `npx vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/`,
    reuseExistingServer: true,
  },
});
