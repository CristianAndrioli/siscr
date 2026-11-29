import { defineConfig } from 'vitest/config'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'

/**
 * Testes de integração: rodam dentro do workerd (mesmo runtime de produção) com
 * D1, KV, R2 e fila locais (Miniflare). Cada arquivo de teste tem storage isolado
 * e recebe o schema completo de packages/db/migrations/shared (ver test/integration/setup.ts).
 *
 * Não lê o wrangler.toml de propósito: ele tem bindings que só existem na conta
 * (Workers AI, send_email). Os testes chamam o Worker com um `env` montado por eles,
 * injetando fakes de e-mail e da ponte mTLS.
 */
export default defineConfig(async () => {
  const migrations = await readD1Migrations('../../packages/db/migrations/shared')

  return {
    plugins: [
      cloudflareTest({
        config: false,
        miniflare: {
          compatibilityDate: '2025-09-01',
          compatibilityFlags: ['nodejs_compat'],
          d1Databases: ['DB_SHARED'],
          kvNamespaces: ['KV_SESSIONS', 'KV_TENANT_CACHE'],
          r2Buckets: ['R2_STORAGE'],
          queueProducers: { QUEUE_TASKS: { queueName: 'siscr-tasks-test' } },
          bindings: {
            ENVIRONMENT: 'test',
            APP_URL: 'http://localhost:8787',
            FRONTEND_URL: 'http://localhost:5173',
            ALLOWED_ORIGINS: 'http://localhost:5173',
            NFE_DEV_MODE: '0',
            NFE_QUOTA_MENSAL: '50',
            EMAIL_FROM: 'SISCR <noreply@siscr.com.br>',
            SEFAZ_BRIDGE_URL: 'https://ponte.test',
            SEFAZ_BRIDGE_TOKEN: 'token-de-teste',
            CERT_BLOB_SECRET: 'segredo-de-teste-para-cifrar-o-a1-0123456789',
            TEST_MIGRATIONS: migrations,
          },
        },
      }),
    ],
    test: {
      name: 'api-integration',
      include: ['test/integration/**/*.test.ts'],
      setupFiles: ['./test/integration/setup.ts'],
    },
  }
})
