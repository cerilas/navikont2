import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], globalSetup: ['./scripts/vitest-pg.ts'], testTimeout: 60_000, hookTimeout: 120_000, fileParallelism: false },
})
