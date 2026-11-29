import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * Testes da web (jsdom + Testing Library). Config separada do vite.config.ts:
 * o build segue no Vite 5; os testes rodam no Vite que acompanha o Vitest.
 */
export default defineConfig({
  esbuild: { jsx: 'automatic' },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    name: 'web',
    environment: 'jsdom',
    include: ['test/**/*.test.{ts,tsx}'],
    setupFiles: ['./test/setup.ts'],
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.d.ts', 'src/main.tsx'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // Piso medido na Fase 0 — só sobe.
      thresholds: {
        lines: 2,
        statements: 2,
        branches: 2,
        'src/utils/validators.ts': { lines: 90, branches: 75 },
        'src/utils/formatters.ts': { lines: 80, branches: 60 },
        'src/utils/ofxParser.ts': { lines: 80, branches: 65 },
        'src/components/faturamento/NotaCicloModals.tsx': { lines: 75, branches: 60 },
      },
    },
  },
})
