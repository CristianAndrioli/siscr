/**
 * Contrato HTTP da ponte (validações antes de qualquer conexão mTLS).
 * O token é lido no carregamento do módulo: definimos o env antes do import dinâmico.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest'

let app: { request: (path: string, init?: RequestInit) => Promise<Response> }

beforeAll(async () => {
  vi.stubEnv('BRIDGE_TOKEN', 'segredo')
  app = (await import('../src/server')).app
})

const PFX = btoa('x'.repeat(200))

function post(headers: Record<string, string>, body = '<soap/>') {
  return app.request('/', {
    method: 'POST',
    headers: { Authorization: 'Bearer segredo', 'X-Pfx-Base64': PFX, 'X-Pfx-Password': 'p', ...headers },
    body,
  })
}

describe('ponte sefaz-bridge', () => {
  it('health e raiz respondem sem autenticação (keep-alive e "Testar conexão")', async () => {
    for (const path of ['/health', '/']) {
      const r = await app.request(path)
      expect(r.status).toBe(200)
      expect(await r.json()).toMatchObject({ ok: true })
    }
  })

  it('sem o Bearer correto → 401', async () => {
    const r = await app.request('/', { method: 'POST', headers: { 'X-Target-Url': 'https://sefin.nfse.gov.br/x' } })
    expect(r.status).toBe(401)
    expect((await post({ Authorization: 'Bearer errado', 'X-Target-Url': 'https://sefin.nfse.gov.br/x' })).status).toBe(401)
  })

  it('exige URL de destino https', async () => {
    expect((await post({})).status).toBe(400)
    const http = await post({ 'X-Target-Url': 'http://sefin.nfse.gov.br/x' })
    expect(http.status).toBe(400)
    expect((await http.json()).error).toMatch(/https/)
  })

  it.each(['https://localhost/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://192.168.1.10/x', 'https://servidor.local/x'])(
    'bloqueia destino interno (SSRF): %s',
    async (url) => {
      const r = await post({ 'X-Target-Url': url })
      expect(r.status).toBe(400)
      expect((await r.json()).error).toMatch(/não permitido/)
    },
  )

  it('aceita X-Sefaz-Url como alias de X-Target-Url', async () => {
    const r = await post({ 'X-Sefaz-Url': 'https://127.0.0.1/x' })
    expect((await r.json()).error).toMatch(/não permitido/)
  })

  it('exige o certificado A1 e rejeita PFX truncado', async () => {
    const semPfx = await app.request('/', {
      method: 'POST',
      headers: { Authorization: 'Bearer segredo', 'X-Target-Url': 'https://sefin.nfse.gov.br/x' },
    })
    expect(semPfx.status).toBe(400)
    expect((await semPfx.json()).error).toMatch(/X-Pfx-Base64/)
    const curto = await post({ 'X-Target-Url': 'https://sefin.nfse.gov.br/x', 'X-Pfx-Base64': btoa('abc') })
    expect((await curto.json()).error).toMatch(/incompleto/)
  })

  it('X-Target-Method só aceita GET, HEAD ou POST', async () => {
    const r = await post({ 'X-Target-Url': 'https://sefin.nfse.gov.br/x', 'X-Target-Method': 'DELETE' })
    expect(r.status).toBe(400)
    expect((await r.json()).error).toMatch(/X-Target-Method/)
  })
})
