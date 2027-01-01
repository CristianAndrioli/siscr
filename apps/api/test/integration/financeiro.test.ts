/**
 * Contas a receber e a pagar: criação, parcelamento, baixas parciais/totais,
 * movimento bancário, lançamento contábil por baixa, dashboard e fluxo de caixa.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { hojeBrasilia, somarDias } from '../../src/lib/dataLocal'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let cliente: string
const API = '/api/tenant/financeiro'
const hoje = hojeBrasilia()
const emDias = (n: number) => somarDias(hoje, n)

beforeEach(async () => {
  t = await seedTenant()
  cliente = await t.criarPessoa()
})

async function criarTitulo(tipo: 'receber' | 'pagar', over: Record<string, unknown> = {}): Promise<string> {
  const r = await t.api('POST', `${API}/${tipo}`, {
    pessoaId: cliente, descricao: `Título ${tipo}`, valor: 1000, vencimento: emDias(10), empresaId: t.empresaId, ...over,
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

async function contaBancaria(saldoInicial = 0): Promise<string> {
  const r = await t.api('POST', '/api/tenant/bancario/contas', { nome: 'Banco Teste', tipo: 'corrente', saldo_inicial: saldoInicial })
  expect(r.status).toBe(201)
  return r.body.id
}

async function lancamentosDaOrigem(origemTipo: string) {
  const { results } = await t.env.DB_SHARED
    .prepare(`SELECT origem_id FROM lancamentos_contabeis WHERE tenant_id = ? AND origem_tipo = ? AND status = 'ativo'`)
    .bind(t.tenantId, origemTipo)
    .all()
  return results
}

describe('contas a receber — cadastro', () => {
  it('cria, consulta, lista com filtro, edita e remove', async () => {
    const id = await criarTitulo('receber', { categoria: 'Serviços' })
    const um = await t.api('GET', `${API}/receber/${id}`)
    expect(um.body).toMatchObject({ valor: 1000, status: 'pendente', especie: 'DM', cliente: 'Cliente Teste SA', moeda: 'BRL' })

    expect((await t.api('GET', `${API}/receber?status=pendente`)).body.total).toBe(1)
    expect((await t.api('GET', `${API}/receber?status=pago`)).body.total).toBe(0)

    expect((await t.api('PUT', `${API}/receber/${id}`, { valor: 1200, descricao: 'Ajustado' })).status).toBe(200)
    expect((await t.api('GET', `${API}/receber/${id}`)).body).toMatchObject({ valor: 1200, descricao: 'Ajustado' })
    expect((await t.api('PUT', `${API}/receber/${id}`, {})).status).toBe(400)

    await t.api('DELETE', `${API}/receber/${id}`)
    expect((await t.api('GET', `${API}/receber/${id}`)).status).toBe(404)
  })

  it.each(['receber', 'pagar'] as const)('%s: filtro de vencidas bate com o dashboard e ignora pagos e futuros', async (tipo) => {
    const atrasado = await criarTitulo(tipo, { vencimento: emDias(-5), valor: 300 })
    const parcial = await criarTitulo(tipo, { vencimento: emDias(-2), valor: 200 })
    await t.api('PATCH', `${API}/${tipo}/${parcial}/pagar`, { dataPagamento: hoje, valorPago: 50 })
    const pago = await criarTitulo(tipo, { vencimento: emDias(-3), valor: 100 })
    await t.api('PATCH', `${API}/${tipo}/${pago}/pagar`, { dataPagamento: hoje, valorPago: 100 })
    await criarTitulo(tipo, { vencimento: emDias(4) })

    const r = await t.api('GET', `${API}/${tipo}?vencidas=1`)
    expect(r.body.contas.map((c: { id: string }) => c.id)).toEqual([atrasado, parcial])
    const dash = await t.api('GET', `${API}/dashboard`)
    expect(dash.body[tipo]).toMatchObject({ qtd_vencido: r.body.total, vencido: 450 })
  })

  it('valida payload e régua de outro tenant', async () => {
    expect((await t.api('POST', `${API}/receber`, { pessoaId: cliente, descricao: 'x', valor: -1, vencimento: hoje })).status).toBe(400)
    const outro = await seedTenant()
    const regua = await outro.api('POST', `${API}/reguas-cobranca`, { nome: 'Alheia', perfil: 'geral', etapas: [] })
    const r = await t.api('POST', `${API}/receber`, { pessoaId: cliente, descricao: 'Título', valor: 10, vencimento: hoje, reguaId: regua.body.id })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/Régua/)
  })

  it('parcelamento em lote e exportação CSV', async () => {
    const parcelas = [1, 2, 3].map((p) => ({
      pessoaId: cliente, descricao: `Contrato (${p}/3)`, valor: 100, vencimento: emDias(30 * p), parcela: p, total_parcelas: 3,
    }))
    const r = await t.api('POST', `${API}/receber/lote`, { parcelas })
    expect(r.status).toBe(201)
    expect(r.body.total).toBe(3)
    const csv = (await t.api('GET', `${API}/receber?export=csv`)).body as string
    expect(csv.split('\n')[0]).toContain('codigo')
    expect(csv).toContain('Contrato (3/3)')
  })
})

describe('contas a receber — baixas', () => {
  it('parcial e depois total: status, saldo, histórico e data do 1º recebimento preservada', async () => {
    const id = await criarTitulo('receber')
    const p1 = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-01', valorPago: 400 })
    expect(p1.body).toMatchObject({ status: 'parcialmente_pago', valor_pago: 400, saldo_restante: 600 })

    const p2 = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-05', valorPago: 300 })
    expect(p2.body).toMatchObject({ status: 'parcialmente_pago', valor_pago: 700, saldo_restante: 300 })
    expect((await t.api('GET', `${API}/receber/${id}`)).body.data_pagamento).toBe('2026-12-01')

    const p3 = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-10', valorPago: 300 })
    expect(p3.body).toMatchObject({ status: 'pago', saldo_restante: 0 })
    expect((await t.api('GET', `${API}/receber/${id}`)).body.data_pagamento).toBe('2026-12-10')

    const hist = await t.api('GET', `${API}/receber/${id}/pagamentos`)
    expect(hist.body.pagamentos.map((p: { valor: number }) => p.valor)).toEqual([400, 300, 300])

    const repetido = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-11', valorPago: 1 })
    expect(repetido.status).toBe(400)
  })

  it('com conta bancária: gera movimento de crédito e atualiza o saldo', async () => {
    const conta = await contaBancaria(500)
    const id = await criarTitulo('receber')
    const r = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: hoje, valorPago: 1000, contaBancariaId: conta })
    expect(r.body.movimento_gerado).toBe(true)
    const saldo = await t.api('GET', `/api/tenant/bancario/contas/${conta}`)
    expect(saldo.body.saldo_atual).toBe(1500)
  })

  it('cada baixa parcial gera seu próprio lançamento contábil', async () => {
    await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', { empresaId: t.empresaId })
    const id = await criarTitulo('receber')
    await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-01', valorPago: 400 })
    await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: '2026-12-05', valorPago: 600 })
    expect(await lancamentosDaOrigem('cr_pagamento')).toHaveLength(2)
  })

  it('valor zero, título inexistente e título cancelado', async () => {
    const id = await criarTitulo('receber')
    expect((await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: hoje, valorPago: 0 })).status).toBe(400)
    expect((await t.api('PATCH', `${API}/receber/nao-existe/pagar`, { dataPagamento: hoje, valorPago: 1 })).status).toBe(404)
    await t.env.DB_SHARED.prepare(`UPDATE contas_receber SET status = 'cancelado' WHERE id = ?`).bind(id).run()
    const r = await t.api('PATCH', `${API}/receber/${id}/pagar`, { dataPagamento: hoje, valorPago: 10 })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/cancelado/)
  })
})

describe('contas a pagar', () => {
  it('cadastro, lote, baixa parcial/total com movimento de débito', async () => {
    const conta = await contaBancaria(2000)
    const id = await criarTitulo('pagar', { descricao: 'Aluguel' })
    expect((await t.api('GET', `${API}/pagar/${id}`)).body).toMatchObject({ fornecedor: 'Cliente Teste SA', status: 'pendente' })
    expect((await t.api('PUT', `${API}/pagar/${id}`, { valor: 1000, categoria: 'Ocupação' })).status).toBe(200)
    expect((await t.api('PUT', `${API}/pagar/${id}`, {})).status).toBe(400)

    const p1 = await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: '2026-12-01', valorPago: 250, contaBancariaId: conta })
    expect(p1.body).toMatchObject({ status: 'parcialmente_pago', saldo_restante: 750, movimento_gerado: true })
    const p2 = await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: '2026-12-05', valorPago: 750, contaBancariaId: conta })
    expect(p2.body.status).toBe('pago')
    expect((await t.api('GET', `${API}/pagar/${id}/pagamentos`)).body.pagamentos).toHaveLength(2)
    expect((await t.api('GET', `/api/tenant/bancario/contas/${conta}`)).body.saldo_atual).toBe(1000)

    expect((await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: hoje, valorPago: 1 })).status).toBe(400)
    expect((await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: hoje, valorPago: 0 })).status).toBe(400)
    expect((await t.api('PATCH', `${API}/pagar/nao-existe/pagar`, { dataPagamento: hoje, valorPago: 1 })).status).toBe(404)

    const lote = await t.api('POST', `${API}/pagar/lote`, {
      parcelas: [1, 2].map((p) => ({ pessoaId: cliente, descricao: `Compra (${p}/2)`, valor: 50, vencimento: emDias(p * 30), parcela: p, total_parcelas: 2 })),
    })
    expect(lote.body.total).toBe(2)
    expect((await t.api('GET', `${API}/pagar?status=pendente`)).body.total).toBe(2)

    await t.api('DELETE', `${API}/pagar/${id}`)
    expect((await t.api('GET', `${API}/pagar/${id}`)).status).toBe(404)
  })

  it('cada baixa parcial gera seu próprio lançamento contábil', async () => {
    await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', { empresaId: t.empresaId })
    const id = await criarTitulo('pagar')
    await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: '2026-12-01', valorPago: 100 })
    await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: '2026-12-02', valorPago: 900 })
    expect(await lancamentosDaOrigem('cp_pagamento')).toHaveLength(2)
  })

  it('não baixa título a pagar cancelado', async () => {
    const id = await criarTitulo('pagar')
    await t.env.DB_SHARED.prepare(`UPDATE contas_pagar SET status = 'cancelado' WHERE id = ?`).bind(id).run()
    expect((await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: hoje, valorPago: 10 })).status).toBe(400)
  })
})

describe('dashboard e fluxo de caixa', () => {
  it('a receber: saldo em aberto considera baixas parciais e ignora cancelados', async () => {
    const a = await criarTitulo('receber', { valor: 1000, vencimento: emDias(-5) })
    await criarTitulo('receber', { valor: 500, vencimento: emDias(3) })
    const c = await criarTitulo('receber', { valor: 999 })
    await t.api('PATCH', `${API}/receber/${a}/pagar`, { dataPagamento: hoje, valorPago: 400 })
    await t.env.DB_SHARED.prepare(`UPDATE contas_receber SET status = 'cancelado' WHERE id = ?`).bind(c).run()

    const d = (await t.api('GET', `${API}/dashboard`)).body
    expect(d.receber).toMatchObject({ pendente: 1100, recebido: 400, vencido: 600, qtd_vencido: 1 })
    expect(d.proximosVencimentosCR).toHaveLength(1)
  })

  it('a pagar: título parcialmente pago continua com o saldo em aberto', async () => {
    const id = await criarTitulo('pagar', { valor: 1000, vencimento: emDias(-2) })
    await t.api('PATCH', `${API}/pagar/${id}/pagar`, { dataPagamento: hoje, valorPago: 300 })
    const d = (await t.api('GET', `${API}/dashboard`)).body
    expect(d.pagar).toMatchObject({ pendente: 700, vencido: 700, qtd_vencido: 1 })
  })

  it('fluxo de caixa parte do saldo bancário e acumula entradas/saídas (vencidos contam hoje)', async () => {
    await contaBancaria(1000)
    await criarTitulo('receber', { valor: 300, vencimento: emDias(-3) })
    await criarTitulo('receber', { valor: 200, vencimento: emDias(5) })
    const pagar = await criarTitulo('pagar', { valor: 800, vencimento: emDias(5) })
    await t.api('PATCH', `${API}/pagar/${pagar}/pagar`, { dataPagamento: hoje, valorPago: 100 })
    await criarTitulo('receber', { valor: 9999, vencimento: emDias(90) })

    const f = (await t.api('GET', `${API}/fluxo-caixa?dias=30`)).body
    expect(f.saldo_inicial).toBe(1000)
    expect(f.serie.map((s: { entradas: number; saidas: number; saldo_acumulado: number }) => [s.entradas, s.saidas, s.saldo_acumulado])).toEqual([
      [300, 0, 1300],
      [200, 700, 800],
    ])
    expect(f.serie[0].dia).toBe(hoje)
  })
})
