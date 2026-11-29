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
          setupFiles: ['./test/unit/setup.ts'],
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
      // Pisos medidos (Fase 2). Só podem subir: ao aumentar a cobertura, suba estes números.
      thresholds: {
        lines: 49,
        statements: 47,
        branches: 40,
        functions: 46,
        // Fluxos de dinheiro (Fase 2): meta de 60% de linhas nas rotas, via integração.
        'src/routes/financeiro.ts': { lines: 85, branches: 75 },
        'src/routes/bancario.ts': { lines: 95, branches: 80 },
        'src/routes/contabilidade.ts': { lines: 80, branches: 55 },
        'src/routes/entrada.ts': { lines: 75, branches: 52 },
        'src/routes/faturamento.ts': { lines: 75, branches: 54 },
        'src/lib/contabilidade/**': { lines: 90, branches: 60 },
        'src/lib/notaFiscal/**': { lines: 75, branches: 55 },
        // Módulos fiscais (agregado por diretório): meta da Fase 1 = 90% de linhas.
        'src/lib/nfe/**': { lines: 93, branches: 80 },
        'src/lib/nfse/**': { lines: 95, branches: 82 },
        'src/lib/dfe/**': { lines: 95, branches: 72 },
        'src/lib/fiscal-import/**': { lines: 95, branches: 90 },
        'src/lib/ncm/**': { lines: 90, branches: 90 },
        'src/lib/sped/**': { lines: 95, branches: 75 },
        'src/lib/cobranca/**': { lines: 90, branches: 65 },
        'src/middleware/moduleGuard.ts': { lines: 90, branches: 85 },
      },
    },
  },
})
