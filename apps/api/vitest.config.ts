import { defineConfig } from 'vitest/config'

/**
 * Dois projetos, um relatório de cobertura combinado:
 *  - api-unit (Node): funções puras — XML fiscal, assinatura, cálculos, templates. Rápido.
 *  - api-integration (workerd + D1/KV/R2/fila locais): rotas reais, ver vitest.integration.config.ts.
 *
 *   pnpm test                      → os dois
 *   pnpm test:unit                 → só unitários
 *   pnpm test:integration          → só integração
 *   pnpm test:coverage             → os dois + cobertura e metas mínimas
 */
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'api-unit',
          environment: 'node',
          include: ['test/unit/**/*.test.ts'],
        },
      },
      './vitest.integration.config.ts',
    ],
    coverage: {
      provider: 'istanbul',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary', 'html'],
      reportsDirectory: 'coverage',
      // Piso medido na Fase 0. Só pode subir: ao aumentar a cobertura, suba estes números.
      thresholds: {
        lines: 19,
        statements: 18,
        branches: 11,
        functions: 15,
        // Módulos fiscais já cobertos não podem regredir.
        'src/lib/nfse/buildPedRegEvento.ts': { lines: 95, branches: 90 },
        'src/lib/nfse/buildDpsXml.ts': { lines: 95, branches: 85 },
        'src/lib/nfe/chaveAcesso.ts': { lines: 90, branches: 75 },
        'src/lib/nfe/eventosNfe.ts': { lines: 70, branches: 70 },
        'src/lib/nfse/adapters/nacional.ts': { lines: 85, branches: 50 },
        'src/lib/cobranca/reguaCobranca.ts': { lines: 85, branches: 60 },
        'src/middleware/moduleGuard.ts': { lines: 90, branches: 85 },
      },
    },
  },
})
