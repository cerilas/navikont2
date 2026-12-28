import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: '.', testMatch: 'sunum.spec.ts', workers: 1, timeout: 120_000,
  use: { locale: 'tr-TR', timezoneId: 'Europe/Istanbul', launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined } },
  webServer: {
    cwd: import.meta.dirname + '/../..', command: 'npm run sunum', url: 'http://127.0.0.1:4100/health/ready',
    reuseExistingServer: false, timeout: 90_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 },
  },
})
