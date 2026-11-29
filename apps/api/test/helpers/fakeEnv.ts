import type { Env } from '../../src/index'

/**
 * `env` mínimo para testes unitários (Node) de funções que só precisam de
 * R2 (certificado), da URL da ponte e de um D1 "vazio" (nenhuma Conexão cadastrada
 * → a ponte global SEFAZ_BRIDGE_URL é usada). Para SQL de verdade, use os testes de integração.
 */
export function fakeEnv(over: Partial<Record<string, unknown>> = {}) {
  const r2 = new Map<string, ArrayBuffer | string>()
  const stmt = {
    bind: () => stmt,
    first: async () => null,
    all: async () => ({ results: [] }),
    run: async () => ({ meta: { changes: 0 } }),
  }
  const env = {
    ENVIRONMENT: 'test',
    SEFAZ_BRIDGE_URL: 'https://ponte.test',
    SEFAZ_BRIDGE_TOKEN: 'token-de-teste',
    CERT_BLOB_SECRET: 'segredo-de-teste-para-cifrar-o-a1-0123456789',
    DB_SHARED: { prepare: () => stmt, batch: async () => [] },
    R2_STORAGE: {
      get: async (key: string) => {
        const v = r2.get(key)
        if (v === undefined) return null
        return {
          text: async () => (typeof v === 'string' ? v : new TextDecoder().decode(v)),
          arrayBuffer: async () => (typeof v === 'string' ? new TextEncoder().encode(v).buffer : v),
        }
      },
      put: async (key: string, value: ArrayBuffer | string) => {
        r2.set(key, value)
      },
    },
    ...over,
  }
  return { env: env as unknown as Env, r2 }
}
