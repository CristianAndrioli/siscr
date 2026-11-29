/**
 * Regras do preparo da DPS (antes de qualquer chamada à Sefin): bloqueios de estado,
 * cadastro mínimo e numeração. Nenhum teste aqui fala com a ponte.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
})

async function criarNfse(over: Record<string, unknown> = {}): Promise<string> {
  const tomador = await t.criarPessoa()
  const r = await t.api('POST', '/api/tenant/faturamento/notas', {
    tipo: 'nfse',
    destinatarioId: tomador,
    descricaoServico: 'Consultoria',
    itens: [{ descricao: 'Consultoria', quantidade: 1, valorUnitario: 500 }],
    ...over,
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

const preparar = (id: string, force = false) =>
  t.api('POST', `/api/tenant/faturamento/notas/${id}/preparar-nfse${force ? '?force=1' : ''}`)

describe('preparo da DPS', () => {
  it('reserva o próximo número da empresa e não reaproveita em nova nota', async () => {
    const a = await criarNfse()
    const b = await criarNfse()
    const ra = await preparar(a)
    const rb = await preparar(b)
    expect([ra.body.numero, rb.body.numero]).toEqual([1, 2])
  })

  it('já tem DPS: só regera com force (e mantém o número)', async () => {
    const id = await criarNfse()
    const primeira = await preparar(id)
    expect((await preparar(id)).body.error).toMatch(/Use force/)
    const regerada = await preparar(id, true)
    expect(regerada.status).toBe(200)
    expect(regerada.body.numero).toBe(primeira.body.numero)
  })

  it.each([
    ['cancelada', null, /Nota cancelada/],
    ['emitida', null, /já faturada/],
    ['autorizada', null, /já autorizada/],
    ['rascunho', 'CHAVE-QUALQUER', /já autorizada/],
  ])('status %s / protocolo %s bloqueia o preparo', async (status, protocolo, erro) => {
    const id = await criarNfse()
    await t.env.DB_SHARED.prepare('UPDATE notas_fiscais SET status = ?, protocolo_autorizacao = ? WHERE id = ?').bind(status, protocolo, id).run()
    const r = await preparar(id)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(erro)
  })

  it('sem código de tributação nacional válido', async () => {
    await t.env.DB_SHARED.prepare(`UPDATE empresas SET nfse_codigo_servico_padrao = NULL WHERE id = ?`).bind(t.empresaId).run()
    const id = await criarNfse({ codigoServico: '2800' })
    const r = await preparar(id)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/[Cc]ódigo|cTribNac/)
  })

  it('valor zero', async () => {
    const id = await criarNfse({ itens: [] })
    expect((await preparar(id)).body.error).toMatch(/maior que zero/)
  })

  it('município da empresa inválido para o Emissor Nacional', async () => {
    await t.env.DB_SHARED.prepare(`UPDATE empresas SET codigo_municipio = '35' WHERE id = ?`).bind(t.empresaId).run()
    const id = await criarNfse()
    expect((await preparar(id)).body.error).toMatch(/[Mm]unic/)
  })

  it('sem certificado A1 fora do modo dev', async () => {
    const semA1 = await seedTenant()
    const tomador = await semA1.criarPessoa()
    const n = await semA1.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfse', destinatarioId: tomador, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 10 }],
    })
    const r = await semA1.api('POST', `/api/tenant/faturamento/notas/${n.body.id}/preparar-nfse`)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/certificado|A1/i)
  })
})
