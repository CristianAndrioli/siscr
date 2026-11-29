import { describe, expect, it } from 'vitest'
import { seedTenant } from './helpers'

describe('pipeline /api/tenant/*: autenticação, tenant e onboarding', () => {
  it('sem token → 401', async () => {
    const t = await seedTenant()
    const r = await t.api('GET', '/api/tenant/faturamento/notas', undefined, { token: null })
    expect(r.status).toBe(401)
  })

  it('token inválido → 401', async () => {
    const t = await seedTenant()
    const r = await t.api('GET', '/api/tenant/faturamento/notas', undefined, { token: 'nao-existe' })
    expect(r.status).toBe(401)
  })

  it('sessão do tenant A com header do tenant B → 403 TENANT_MISMATCH', async () => {
    const a = await seedTenant()
    const b = await seedTenant()
    const r = await a.api('GET', '/api/tenant/faturamento/notas', undefined, { headers: { 'X-Tenant-Slug': b.slug } })
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('TENANT_MISMATCH')
  })

  it('tenant suspenso → 402 TENANT_INACTIVE', async () => {
    const t = await seedTenant({ status: 'suspended' })
    const r = await t.api('GET', '/api/tenant/faturamento/notas')
    expect(r.status).toBe(402)
    expect(r.body.code).toBe('TENANT_INACTIVE')
  })

  it('sem empresa matriz → 403 ONBOARDING_EMPRESA_REQUIRED', async () => {
    const t = await seedTenant({ comEmpresa: false })
    const r = await t.api('GET', '/api/tenant/faturamento/notas')
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('ONBOARDING_EMPRESA_REQUIRED')
  })

  it('viewer lê, mas não altera, sub-rotas do módulo (regressão: guard só no caminho exato)', async () => {
    const t = await seedTenant({ role: 'viewer' })
    expect((await t.api('GET', '/api/tenant/faturamento/notas')).status).toBe(200)
    const post = await t.api('POST', '/api/tenant/faturamento/notas', { tipo: 'nfse', itens: [] })
    expect(post.status).toBe(403)
    expect(post.body.code).toBe('FORBIDDEN_EDIT')
    const fin = await t.api('POST', '/api/tenant/financeiro/receber', {})
    expect(fin.body.code).toBe('FORBIDDEN_EDIT')
  })

  it('perfil sem o módulo não acessa nem para leitura (user × configuracoes)', async () => {
    const t = await seedTenant({ role: 'user' })
    const r = await t.api('GET', '/api/tenant/conexoes')
    expect(r.status).toBe(403)
    expect(r.body.code).toBe('FORBIDDEN_MODULE')
  })
})

describe('isolamento entre tenants', () => {
  it('nota e título do tenant A não aparecem nem são alteráveis pelo tenant B', async () => {
    const a = await seedTenant()
    const b = await seedTenant()
    const tomador = await a.criarPessoa()
    const criada = await a.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfse',
      destinatarioId: tomador,
      descricaoServico: 'Consultoria',
      itens: [{ descricao: 'Consultoria', quantidade: 1, valorUnitario: 900 }],
    })
    expect(criada.status).toBe(201)
    const id = criada.body.id as string

    const listaB = await b.api('GET', '/api/tenant/faturamento/notas')
    expect(listaB.status).toBe(200)
    expect(listaB.body.notas.map((n: { id: string }) => n.id)).not.toContain(id)

    expect((await b.api('GET', `/api/tenant/faturamento/notas/${id}`)).status).toBe(404)
    await b.api('DELETE', `/api/tenant/faturamento/notas/${id}`)
    await b.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'tentativa de outro tenant' })

    const aindaExiste = await a.api('GET', `/api/tenant/faturamento/notas/${id}`)
    expect(aindaExiste.status).toBe(200)
    expect(aindaExiste.body.nota.status).toBe('rascunho')
  })
})
