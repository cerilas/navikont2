import { defineConfig } from '@playwright/test'

const off = Number(process.env.E2E_PORT_OFFSET ?? 0), env = { API_URL: `http://127.0.0.1:${3000 + off}` }
export default defineConfig({
  testDir: './e2e', workers: 1, timeout: 120_000, retries: 0, reporter: [['list'], ['json', { outputFile: 'docs/evidence/e2e-run.json' }]],
  use: { locale: 'tr-TR', timezoneId: 'Europe/Istanbul', viewport: { width: 1440, height: 1000 }, screenshot: 'only-on-failure', launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined } },
  webServer: [
    { command: 'npx tsx scripts/e2e-stack.ts', env: { CERILAS_BASE_URL: '', CERILAS_EMAIL: '', CERILAS_PASSWORD: '', DEMO_DATA_DIR: '' }, // never a real message or kept data
      url: `http://127.0.0.1:${3000 + off}/health/ready`, timeout: 90_000, gracefulShutdown: { signal: 'SIGTERM', timeout: 8000 } },
    { command: `npx vite build && npx vite preview --strictPort --host 127.0.0.1 --port ${5173 + off}`, cwd: 'apps/doctor-web', url: `http://127.0.0.1:${5173 + off}`, env },
    { command: `npx vite build && npx vite preview --strictPort --host 127.0.0.1 --port ${5174 + off}`, cwd: 'apps/admin-web', url: `http://127.0.0.1:${5174 + off}`, env },
  ],
})
