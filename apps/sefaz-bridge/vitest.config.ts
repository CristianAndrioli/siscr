import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: { name: 'sefaz-bridge', environment: 'node', include: ['test/**/*.test.ts'] },
})
