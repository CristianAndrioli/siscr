/**
 * Contas bancárias, movimentos, saldos e conciliação de extrato (OFX).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let cliente: string
const API = '/api/tenant/bancario'

beforeEach(async () => {
  t = await seedTenant()
  cliente = await t.criarPessoa()
})

async function criarConta(over: Record<string, unknown> = {}): Promise<string> {
  const r = await t.api('POST', `${API}/contas`, { nome: 'Itaú CC', banco_codigo: '341', agencia: '0001', conta: '12345-6', saldo_inicial: 1000, ...over })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

async function titulo(tipo: 'receber' | 'pagar', valor: number, vencimento: string): Promise<string> {
  const r = await t.api('POST', `/api/tenant/financeiro/${tipo}`, { pessoaId: cliente, descricao: `T ${tipo}`, valor, vencimento })
  return r.body.id
}

describe('contas e movimentos', () => {
  it('saldo = inicial + créditos − débitos; conta desativada sai das listas', async () => {
    const id = await criarConta()
    expect((await t.api('POST', `${API}/movimentos`, { conta_bancaria_id: id, tipo: 'credito', valor: 250, data: '2026-11-10', descricao: 'Depósito' })).status).toBe(201)
    await t.api('POST', `${API}/movimentos`, { conta_bancaria_id: id, tipo: 'debito', valor: 100, data: '2026-11-11' })

    expect((await t.api('GET', `${API}/contas/${id}`)).body.saldo_atual).toBe(1150)
    const saldos = await t.api('GET', `${API}/saldos`)
    expect(saldos.body.total_disponivel).toBe(1150)

    const movs = await t.api('GET', `${API}/movimentos?contaId=${id}&tipo=credito&dataInicio=2026-11-01&dataFim=2026-11-30`)
    expect(movs.body.movimentos.map((m: { valor: number }) => m.valor)).toEqual([250])

    expect((await t.api('PUT', `${API}/contas/${id}`, { nome: 'Itaú Conta Corrente' })).status).toBe(200)
    expect((await t.api('PUT', `${API}/contas/${id}`, {})).status).toBe(400)
    await t.api('DELETE', `${API}/contas/${id}`)
    expect((await t.api('GET', `${API}/contas`)).body.contas).toEqual([])
    const r = await t.api('POST', `${API}/movimentos`, { conta_bancaria_id: id, tipo: 'credito', valor: 1, data: '2026-11-12' })
    expect(r.status).toBe(404)
  })

  it('conta de outro tenant não recebe movimento', async () => {
    const outro = await seedTenant()
    const alheia = (await outro.api('POST', `${API}/contas`, { nome: 'Alheia' })).body.id
    expect((await t.api('POST', `${API}/movimentos`, { conta_bancaria_id: alheia, tipo: 'credito', valor: 1, data: '2026-11-12' })).status).toBe(404)
    expect((await t.api('GET', `${API}/contas/${alheia}`)).status).toBe(404)
  })
})

describe('conciliação de extrato', () => {
  it('sugere títulos pelo valor e pela data, com pontuação maior para a mesma data', async () => {
    const conta = await criarConta()
    const cr = await titulo('receber', 500, '2026-11-10')
    await titulo('receber', 500, '2026-11-14')
    await titulo('receber', 777, '2026-11-10')
    const cp = await titulo('pagar', 120, '2026-11-09')

    const r = await t.api('POST', `${API}/conciliacoes/sugestoes`, {
      conta_bancaria_id: conta,
      transacoes: [
        { fitid: 'F1', tipo: 'credito', valor: 500, data: '2026-11-10' },
        { fitid: 'F2', tipo: 'debito', valor: 120, data: '2026-11-10' },
        { fitid: 'F3', tipo: 'credito', valor: 31, data: '2026-11-10' },
      ],
    })
    expect(r.status).toBe(200)
    const f1 = r.body.sugestoes.F1 as Array<{ id: string; score: number }>
    expect(f1).toHaveLength(2)
    expect(f1[0]).toMatchObject({ id: cr, score: 80 })
    expect(f1[1]!.score).toBeLessThan(80)
    expect(r.body.sugestoes.F2).toMatchObject([{ id: cp, tipo: 'contas_pagar', score: 72 }])
    expect(r.body.sugestoes.F3).toEqual([])
  })

  it('título parcialmente pago também é sugerido', async () => {
    const conta = await criarConta()
    const cr = await titulo('receber', 300, '2026-11-10')
    await t.api('PATCH', `/api/tenant/financeiro/receber/${cr}/pagar`, { dataPagamento: '2026-11-05', valorPago: 100 })
    const r = await t.api('POST', `${API}/conciliacoes/sugestoes`, {
      conta_bancaria_id: conta,
      transacoes: [{ fitid: 'P1', tipo: 'credito', valor: 300, data: '2026-11-10' }],
    })
    expect(r.body.sugestoes.P1.map((s: { id: string }) => s.id)).toEqual([cr])
  })

  it('finaliza: conciliados marcam o título, manuais viram movimento; FITID repetido é recusado', async () => {
    const conta = await criarConta()
    const cr = await titulo('receber', 500, '2026-11-10')
    const itens = [
      { ofx_fitid: 'F1', tipo: 'credito', valor: 500, data: '2026-11-10', acao: 'conciliar', origem_tipo: 'contas_receber', origem_id: cr },
      { ofx_fitid: 'F2', tipo: 'debito', valor: 35.9, data: '2026-11-10', descricao: 'Tarifa', acao: 'manual' },
      { ofx_fitid: 'F3', tipo: 'credito', valor: 1, data: '2026-11-10', acao: 'ignorar' },
    ]
    const r = await t.api('POST', `${API}/conciliacoes`, { conta_bancaria_id: conta, arquivo_nome: 'extrato.ofx', itens })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body).toMatchObject({ total_itens: 3, itens_conciliados: 1, itens_manuais: 1, itens_ignorados: 1 })

    expect((await t.api('GET', `${API}/contas/${conta}`)).body.saldo_atual).toBeCloseTo(964.1)
    const lista = await t.api('GET', '/api/tenant/financeiro/receber')
    expect(lista.body.contas[0]).toMatchObject({ id: cr, conciliado: 1 })

    const det = await t.api('GET', `${API}/conciliacoes/${r.body.id}`)
    expect(det.body.itens.map((i: { status: string }) => i.status).sort()).toEqual(['conciliado', 'ignorado', 'manual'])
    expect((await t.api('GET', `${API}/conciliacoes?contaId=${conta}`)).body.conciliacoes).toHaveLength(1)

    // Mesmo extrato de novo: sugestões avisam e a gravação recusa (não duplica o movimento manual).
    const sug = await t.api('POST', `${API}/conciliacoes/sugestoes`, { conta_bancaria_id: conta, transacoes: [{ fitid: 'F2', tipo: 'debito', valor: 35.9, data: '2026-11-10' }] })
    expect(sug.body.fitids_duplicados).toEqual(expect.arrayContaining(['F1', 'F2', 'F3']))
    const dup = await t.api('POST', `${API}/conciliacoes`, { conta_bancaria_id: conta, itens })
    expect(dup.status).toBe(409)
    expect(dup.body.fitids).toEqual(['F1', 'F2', 'F3'])
    expect((await t.api('GET', `${API}/contas/${conta}`)).body.saldo_atual).toBeCloseTo(964.1)
  })

  it('conta inexistente e conciliação de outro tenant', async () => {
    const conta = await criarConta()
    const outro = await seedTenant()
    const contaOutro = (await outro.api('POST', `${API}/contas`, { nome: 'Outra' })).body.id
    expect((await t.api('POST', `${API}/conciliacoes/sugestoes`, { conta_bancaria_id: contaOutro, transacoes: [{ fitid: 'x', tipo: 'credito', valor: 1, data: '2026-11-10' }] })).status).toBe(404)
    expect((await t.api('POST', `${API}/conciliacoes`, { conta_bancaria_id: contaOutro, itens: [{ ofx_fitid: 'x', tipo: 'credito', valor: 1, data: '2026-11-10', acao: 'ignorar' }] })).status).toBe(404)
    const nossa = await t.api('POST', `${API}/conciliacoes`, { conta_bancaria_id: conta, itens: [{ ofx_fitid: 'z', tipo: 'credito', valor: 1, data: '2026-11-10', acao: 'ignorar' }] })
    expect((await outro.api('GET', `${API}/conciliacoes/${nossa.body.id}`)).status).toBe(404)
  })
})
