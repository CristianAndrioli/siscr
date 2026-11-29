/**
 * Contabilidade: plano de contas, centros de custo, lançamentos manuais (partida dobrada),
 * estorno e relatórios (razão, balancete, DRE, livro caixa, CSV) com valores conhecidos.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let contas: Record<string, string>
const API = '/api/tenant/contabilidade'

beforeEach(async () => {
  t = await seedTenant()
  expect((await t.api('POST', `${API}/plano-contas/seed`, { empresaId: t.empresaId })).status).toBe(201)
  const rows = (await t.api('GET', `${API}/plano-contas`)).body.contas as Array<{ id: string; codigo: string }>
  contas = Object.fromEntries(rows.map((c) => [c.codigo, c.id]))
})

type Partida = [codigo: string, debito: number, credito: number]
const lancar = (data: string, historico: string, partidas: Partida[]) =>
  t.api('POST', `${API}/lancamentos`, {
    empresaId: t.empresaId,
    dataLancamento: data,
    historico,
    partidas: partidas.map(([codigo, debito, credito]) => ({ contaId: contas[codigo] ?? codigo, debito, credito })),
  })

const BANCO = '1.1.01.002'
const CLIENTES = '1.1.02.001'
const RECEITA_SERV = '4.1.02.001'
const FORNECEDORES = '2.1.01.001'
const CUSTO_SERV = '5.1.02.001'
const DESP = '6.1.07.001'

function linha(balancete: { contas: Array<{ codigo: string; total_debito: number; total_credito: number }> }, codigo: string) {
  const l = balancete.contas.find((c) => c.codigo === codigo)!
  return [l.total_debito, l.total_credito]
}

describe('plano de contas e centros de custo', () => {
  it('seed só uma vez; conta nova acha a conta pai pelo código; edição e desativação', async () => {
    expect((await t.api('POST', `${API}/plano-contas/seed`, {})).status).toBe(409)
    const nova = await t.api('POST', `${API}/plano-contas`, {
      codigo: '6.1.07.099', descricao: 'Despesas com testes', tipo: 'despesa', natureza: 'devedora', nivel: 4, aceitaLancamento: true,
    })
    expect(nova.status, JSON.stringify(nova.body)).toBe(201)
    const lista = (await t.api('GET', `${API}/plano-contas`)).body.contas as Array<{ id: string; conta_pai_descricao: string | null }>
    expect(lista.find((c) => c.id === nova.body.id)!.conta_pai_descricao).toBeTruthy()
    expect((await t.api('PUT', `${API}/plano-contas/${nova.body.id}`, { descricao: 'Renomeada' })).status).toBe(200)
    await t.api('DELETE', `${API}/plano-contas/${nova.body.id}`)
    const depois = (await t.api('GET', `${API}/plano-contas`)).body.contas as Array<{ id: string }>
    expect(depois.some((c) => c.id === nova.body.id)).toBe(false)
  })

  it('centros de custo', async () => {
    const cc = await t.api('POST', `${API}/centros-custo`, { codigo: 'CC01', descricao: 'Comercial' })
    expect(cc.status).toBe(201)
    await t.api('PUT', `${API}/centros-custo/${cc.body.id}`, { descricao: 'Comercial e Vendas' })
    expect((await t.api('GET', `${API}/centros-custo`)).body.centros).toMatchObject([{ codigo: 'CC01', descricao: 'Comercial e Vendas' }])
    await t.api('PUT', `${API}/centros-custo/${cc.body.id}`, { ativo: false })
    expect((await t.api('GET', `${API}/centros-custo`)).body.centros).toEqual([])
  })
})

describe('lançamentos manuais', () => {
  it('numera por ano, grava autor e lista com partidas', async () => {
    const a = await lancar('2026-02-01', 'Venda', [[CLIENTES, 1000, 0], [RECEITA_SERV, 0, 1000]])
    const b = await lancar('2026-02-02', 'Venda 2', [[CLIENTES, 50, 0], [RECEITA_SERV, 0, 50]])
    expect([a.status, a.body.numero, b.body.numero]).toEqual([201, 1, 2])
    const det = (await t.api('GET', `${API}/lancamentos/${a.body.id}`)).body
    expect(det).toMatchObject({ created_by: t.userId, origem_tipo: 'manual', status: 'ativo' })
    expect(det.partidas).toHaveLength(2)
    const lista = (await t.api('GET', `${API}/lancamentos?de=2026-02-02&contaId=${contas[CLIENTES]}`)).body
    expect(lista.total).toBe(1)
    expect(lista.lancamentos[0].partidas.map((p: { conta_codigo: string }) => p.conta_codigo).sort()).toEqual([CLIENTES, RECEITA_SERV])
    expect((await t.api('GET', `${API}/lancamentos/nao-existe`)).status).toBe(404)
  })

  it('exige débitos = créditos e valor maior que zero', async () => {
    expect((await lancar('2026-02-01', 'Torto', [[CLIENTES, 100, 0], [RECEITA_SERV, 0, 90]])).status).toBe(422)
    expect((await lancar('2026-02-01', 'Zerado', [[CLIENTES, 0, 0], [RECEITA_SERV, 0, 0]])).status).toBe(422)
  })

  it('só aceita contas analíticas e ativas do próprio tenant', async () => {
    const outro = await seedTenant()
    await outro.api('POST', `${API}/plano-contas/seed`, {})
    const alheia = ((await outro.api('GET', `${API}/plano-contas`)).body.contas as Array<{ id: string; codigo: string }>).find((c) => c.codigo === CLIENTES)!.id
    expect((await lancar('2026-02-01', 'Alheia', [[alheia, 10, 0], [RECEITA_SERV, 0, 10]])).status).toBe(400)
    // "1.1" é sintética (agrupadora)
    expect((await lancar('2026-02-01', 'Sintética', [['1.1', 10, 0], [RECEITA_SERV, 0, 10]])).status).toBe(400)
    expect((await lancar('2026-02-01', 'Inexistente', [[crypto.randomUUID(), 10, 0], [RECEITA_SERV, 0, 10]])).status).toBe(400)
  })
})

describe('estorno', () => {
  it('cria o inverso, marca o original e o efeito líquido some de todos os relatórios', async () => {
    const r = await lancar('2026-03-01', 'Venda errada', [[CLIENTES, 300, 0], [RECEITA_SERV, 0, 300]])
    const est = await t.api('POST', `${API}/lancamentos/${r.body.id}/estornar`)
    expect(est.status).toBe(200)
    expect((await t.api('GET', `${API}/lancamentos/${r.body.id}`)).body).toMatchObject({ status: 'estornado', estorno_id: est.body.estornoId })
    expect((await t.api('POST', `${API}/lancamentos/${r.body.id}/estornar`)).status).toBe(404)

    const razao = (await t.api('GET', `${API}/relatorios/razao?contaId=${contas[CLIENTES]}`)).body
    expect(razao.movimentos.at(-1).saldo).toBe(0)
    const bal = (await t.api('GET', `${API}/relatorios/balancete`)).body
    const [d, c] = linha(bal, CLIENTES)
    expect(d - c).toBe(0)
    expect((await t.api('GET', `${API}/relatorios/dre`)).body.resumo.receitaBruta).toBe(0)
  })
})

describe('relatórios com valores conhecidos', () => {
  beforeEach(async () => {
    await lancar('2025-12-20', 'Ano anterior', [[CLIENTES, 999, 0], [RECEITA_SERV, 0, 999]])
    await lancar('2026-01-10', 'Serviço prestado', [[CLIENTES, 5000, 0], [RECEITA_SERV, 0, 5000]])
    await lancar('2026-01-15', 'Recebimento', [[BANCO, 5000, 0], [CLIENTES, 0, 5000]])
    await lancar('2026-01-20', 'Subcontratação', [[CUSTO_SERV, 1200, 0], [FORNECEDORES, 0, 1200]])
    await lancar('2026-01-25', 'Tarifas', [[DESP, 300, 0], [BANCO, 0, 300]])
  })

  it('balancete respeita o período e fecha débito = crédito', async () => {
    const bal = (await t.api('GET', `${API}/relatorios/balancete?de=2026-01-01&ate=2026-12-31`)).body
    expect(linha(bal, CLIENTES)).toEqual([5000, 5000])
    expect(linha(bal, RECEITA_SERV)).toEqual([0, 5000])
    expect(linha(bal, BANCO)).toEqual([5000, 300])
    expect(bal.total).toEqual({ debito: 11500, credito: 11500 })

    const tudo = (await t.api('GET', `${API}/relatorios/balancete`)).body
    expect(linha(tudo, CLIENTES)).toEqual([5999, 5000])
  })

  it('DRE do período: receita, custos, lucro bruto, despesas e resultado', async () => {
    const dre = (await t.api('GET', `${API}/relatorios/dre?de=2026-01-01&ate=2026-12-31`)).body
    expect(dre.resumo).toEqual({ receitaBruta: 5000, totalCustos: 1200, lucroBruto: 3800, totalDespesas: 300, resultadoLiq: 3500 })
  })

  it('razão com saldo progressivo e livro caixa', async () => {
    const razao = (await t.api('GET', `${API}/relatorios/razao?contaId=${contas[CLIENTES]}&de=2026-01-01`)).body
    expect(razao.conta.codigo).toBe(CLIENTES)
    expect(razao.movimentos.map((m: { saldo: number }) => m.saldo)).toEqual([5000, 0])
    expect((await t.api('GET', `${API}/relatorios/razao`)).status).toBe(400)

    const caixa = (await t.api('GET', `${API}/relatorios/livro-caixa?de=2026-01-01`)).body
    expect(caixa.saldoFinal).toBe(4700)
  })

  it('exportações CSV', async () => {
    const lanc = (await t.api('GET', `${API}/exportar/csv?tipo=lancamentos&de=2026-01-01`)).body as string
    expect(lanc.split('\n').filter(Boolean)).toHaveLength(1 + 8)
    const bal = (await t.api('GET', `${API}/exportar/csv?tipo=balancete&de=2026-01-01&ate=2026-12-31`)).body as string
    expect(bal).toContain(`${CLIENTES};"Clientes - Vendas a Prazo";ativo;devedora;5000.00;5000.00;0.00`)
    const dre = (await t.api('GET', `${API}/exportar/csv?tipo=dre&de=2026-01-01&ate=2026-12-31`)).body as string
    expect(dre).toContain(`${RECEITA_SERV};"Receita de Serviços";receita;5000.00;0.00;5000.00`)
    expect((await t.api('GET', `${API}/exportar/csv?tipo=outro`)).status).toBe(400)
  })
})
