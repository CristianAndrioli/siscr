/**
 * "Hoje" é o dia de Brasília, não o de UTC. Relógio fixo em 30/11/2026 às 22h de Brasília
 * (01/12 às 01h em UTC), última noite do mês: em UTC já seria amanhã e também o mês seguinte.
 *
 * A data fixa fica no passado de propósito: um `date('now')` que sobrar no SQL usa o relógio
 * real do SQLite, que não é simulado, e derruba estes testes.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

const AGORA = new Date('2026-12-01T01:00:00Z')
const HOJE = '2026-11-30'
const API = '/api/tenant/financeiro'

let t: TenantTest
let cliente: string

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: AGORA })
  t = await seedTenant()
  cliente = await t.criarPessoa()
})

afterEach(() => {
  vi.useRealTimers()
})

async function criarTitulo(tipo: 'receber' | 'pagar', vencimento: string, valor = 100): Promise<string> {
  const r = await t.api('POST', `${API}/${tipo}`, { pessoaId: cliente, descricao: `Vence ${vencimento}`, valor, vencimento, empresaId: t.empresaId })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

async function inserirNota(valor: number, createdAt: string, over: { status?: string; protocolo?: string } = {}): Promise<string> {
  const id = crypto.randomUUID()
  await t.env.DB_SHARED
    .prepare(
      `INSERT INTO notas_fiscais (id, tenant_id, empresa_id, destinatario_id, tipo, numero, status, valor_total, protocolo_autorizacao, created_at)
       VALUES (?, ?, ?, ?, 'nfse', 1, ?, ?, ?, ?)`,
    )
    .bind(id, t.tenantId, t.empresaId, cliente, over.status ?? 'emitida', valor, over.protocolo ?? null, createdAt)
    .run()
  return id
}

describe('às 22h de Brasília ainda é hoje — contas', () => {
  it.each([
    ['receber', 'proximosVencimentosCR'],
    ['pagar', 'proximosVencimentosCP'],
  ] as const)('%s: o que vence hoje não está vencido, no filtro e no dashboard', async (tipo, proximos) => {
    const ontem = await criarTitulo(tipo, '2026-11-29', 30)
    const hoje = await criarTitulo(tipo, HOJE, 70)
    const em7 = await criarTitulo(tipo, '2026-12-07')
    await criarTitulo(tipo, '2026-12-08')

    const vencidas = await t.api('GET', `${API}/${tipo}?vencidas=1`)
    expect(vencidas.body.contas.map((c: { id: string }) => c.id)).toEqual([ontem])

    const dash = await t.api('GET', `${API}/dashboard`)
    expect(dash.body[tipo]).toMatchObject({ qtd_vencido: 1, vencido: 30 })
    expect(dash.body[proximos].map((c: { id: string }) => c.id)).toEqual([hoje, em7])
  })

  it('data de lançamento padrão é a de hoje', async () => {
    for (const tipo of ['receber', 'pagar'] as const) {
      const id = await criarTitulo(tipo, '2026-12-10')
      expect((await t.api('GET', `${API}/${tipo}/${id}`)).body.data_lancamento).toBe(HOJE)
    }
  })

  it('fluxo de caixa: vencidos contam hoje e o período termina N dias depois de hoje', async () => {
    await criarTitulo('receber', '2026-11-20', 50)
    await criarTitulo('pagar', HOJE, 20)
    await criarTitulo('receber', '2026-12-07', 10)
    await criarTitulo('receber', '2026-12-08', 999)
    const r = await t.api('GET', `${API}/fluxo-caixa?dias=7`)
    expect(r.body.serie).toEqual([
      { dia: HOJE, entradas: 50, saidas: 20, saldo_acumulado: 30 },
      { dia: '2026-12-07', entradas: 10, saidas: 0, saldo_acumulado: 40 },
    ])
  })
})

describe('às 22h do último dia o mês ainda não virou', () => {
  it('faturamento do mês e do mês anterior, com a nota contada no dia de Brasília', async () => {
    await inserirNota(1000, '2026-11-10T15:00:00.000Z')
    await inserirNota(200, '2026-12-01T00:30:00.000Z') // 30/11 às 21h30 em Brasília
    await inserirNota(40, '2026-11-01T01:00:00.000Z') // 31/10 às 22h em Brasília
    await inserirNota(5, '2026-10-01T02:00:00.000Z') // 30/09 às 23h em Brasília

    const dash = await t.api('GET', `${API}/dashboard`)
    expect(dash.body.faturamento_mes).toEqual({ mes_atual: 1200, mes_anterior: 40 })
    expect(dash.body.faturamento_diario).toEqual([
      { dia: '2026-11-10', total: 1000 },
      { dia: HOJE, total: 200 },
    ])
  })

  it('metas de vendas: mês padrão e pedido faturado à noite', async () => {
    const vendedor = await t.criarPessoa({ nome: 'Vendedora' })
    const db = t.env.DB_SHARED
    await db.prepare("UPDATE pessoas SET tipo_cadastro = 'vendedor' WHERE id = ?").bind(vendedor).run()
    for (const [numero, total, criado] of [[1, 300, '2026-12-01T00:30:00.000Z'], [2, 7, '2026-11-01T01:00:00.000Z']] as const) {
      await db
        .prepare(
          `INSERT INTO pedidos_venda (id, tenant_id, empresa_id, filial_id, cliente_id, vendedor_id, numero, status, total, created_at)
           VALUES (?, ?, ?, '', ?, ?, ?, 'faturado', ?, ?)`,
        )
        .bind(crypto.randomUUID(), t.tenantId, t.empresaId, cliente, vendedor, numero, total, criado)
        .run()
    }
    const r = await t.api('GET', '/api/tenant/vendas/metas')
    expect(r.body).toMatchObject({ ano: 2026, mes: 11, vendedores: [{ id: vendedor, valor_realizado: 300 }] })
    const outubro = await t.api('GET', '/api/tenant/vendas/metas?ano=2026&mes=10')
    expect(outubro.body.vendedores[0].valor_realizado).toBe(7)
  })

  it('relatório dos últimos 7 dias começa 7 dias antes de hoje', async () => {
    await inserirNota(10, '2026-11-24T01:00:00.000Z') // 23/11 às 22h em Brasília: 7 dias atrás
    await inserirNota(99, '2026-11-23T02:00:00.000Z') // 22/11 às 23h em Brasília: fora
    const vendas = await t.api('POST', '/api/tenant/relatorios/query', { fonte: 'vendas', colunas: ['valor_total'], periodo: '7d' })
    expect(vendas.body).toMatchObject({ total: 10, linhas: [{ valor_total: 10 }] })

    await criarTitulo('receber', '2026-11-23', 1)
    await criarTitulo('receber', '2026-11-22', 2)
    const fin = await t.api('POST', '/api/tenant/relatorios/query', { fonte: 'financeiro', colunas: ['tipo'], periodo: '7d', agrupamento: 'tipo' })
    expect(fin.body.linhas).toEqual([{ grupo: 'receber', registros: 1, total: 1 }])
  })
})

describe('pacote do contador: a emissão conta no dia de Brasília', () => {
  const pacote = async (de: string, ate: string) => {
    const r = await t.api('GET', `/api/tenant/contabilidade/exportar/contador?de=${de}&ate=${ate}`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    return r.body as string // o ZIP não é comprimido: nomes e CSVs aparecem como texto
  }

  it('XML emitido às 22h do último dia sai no mês certo', async () => {
    const db = t.env.DB_SHARED
    await t.env.R2_STORAGE!.put('teste/nota.xml', '<xml/>')
    for (const [chave, emissao] of [['SAIDA-NOV', '2026-12-01T01:00:00.000Z'], ['SAIDA-OUT', '2026-11-01T02:00:00.000Z']] as const) {
      const id = await inserirNota(10, emissao)
      await db.prepare("UPDATE notas_fiscais SET chave_acesso = ?, data_emissao = ?, xml_path = 'teste/nota.xml' WHERE id = ?").bind(chave, emissao, id).run()
    }
    // Entrada guarda data pura: não pode recuar um dia.
    for (const [chave, emissao] of [['ENTRADA-NOV', '2026-11-01'], ['ENTRADA-DEZ', '2026-12-01']] as const) {
      await db
        .prepare(
          `INSERT INTO nf_entradas (id, tenant_id, empresa_id, chave_acesso, xml_path, emitente_cnpj, emitente_nome, destinatario_cnpj, data_emissao, valor_total, status, created_at)
           VALUES (?, ?, ?, ?, 'teste/nota.xml', '11222333000181', 'Fornecedor', '14605209000193', ?, 10, 'pendente', ?)`,
        )
        .bind(crypto.randomUUID(), t.tenantId, t.empresaId, chave, emissao, AGORA.toISOString())
        .run()
    }

    const novembro = await pacote('2026-11-01', HOJE)
    expect([...new Set(novembro.match(/(SAIDA|ENTRADA)-[A-Z]{3}/g))].sort()).toEqual(['ENTRADA-NOV', 'SAIDA-NOV'])
    const outubro = await pacote('2026-10-01', '2026-10-31')
    expect([...new Set(outubro.match(/(SAIDA|ENTRADA)-[A-Z]{3}/g))]).toEqual(['SAIDA-OUT'])
  })

  it('título sem data de emissão usa o dia em que foi criado em Brasília', async () => {
    await criarTitulo('receber', '2026-12-10', 77)
    await t.api('POST', `${API}/receber`, { pessoaId: cliente, descricao: 'Emitido em dezembro', valor: 5, vencimento: '2026-12-10', data_emissao: '2026-12-01' })
    const novembro = await pacote('2026-11-01', HOJE)
    expect(novembro).toContain(`${HOJE};"Vence 2026-12-10"`)
    expect(novembro).not.toContain('Emitido em dezembro')
  })
})

describe('vencimento e data contábil padrão às 22h', () => {
  it('faturar sem condição: vence em 30 dias contados de hoje e lança na data de hoje', async () => {
    const plano = await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', {})
    expect(plano.status, JSON.stringify(plano.body)).toBeLessThan(300)
    const nota = await inserirNota(500, AGORA.toISOString(), { status: 'pendente_emissao', protocolo: '135' })
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${nota}/faturar`, {})
    expect(r.status, JSON.stringify(r.body)).toBe(200)

    const titulo = await t.env.DB_SHARED
      .prepare('SELECT vencimento FROM contas_receber WHERE nota_fiscal_id = ?').bind(nota).first()
    expect(titulo).toEqual({ vencimento: '2026-12-30' })
    const lancamento = await t.env.DB_SHARED
      .prepare('SELECT data_lancamento FROM lancamentos_contabeis WHERE origem_id = ?').bind(nota).first()
    expect(lancamento).toEqual({ data_lancamento: HOJE })
  })

  it('ECD: data e hora de geração no mesmo fuso', async () => {
    await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', {})
    const r = await t.api('GET', `/api/tenant/contabilidade/exportar/ecd?ano=2026&empresaId=${t.empresaId}`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const abertura = (r.body as string).split('\n')[0]!
    expect(abertura).toContain('|30112026|220000|')
  })

  it('manutenção concluída sem data realizada fica com a de hoje', async () => {
    const maquina = await t.api('POST', '/api/tenant/frota/maquinas', { nome: 'Escavadeira' })
    expect(maquina.status, JSON.stringify(maquina.body)).toBe(201)
    const base = { maquinaId: maquina.body.id, tipo: 'preventiva', descricao: 'Troca de óleo' }
    const criada = await t.api('POST', '/api/tenant/frota/manutencoes', { ...base, status: 'concluida' })
    const concluida = await t.api('POST', '/api/tenant/frota/manutencoes', { ...base, status: 'pendente' })
    await t.api('PUT', `/api/tenant/frota/manutencoes/${concluida.body.id}`, { status: 'concluida' })
    const { results } = await t.env.DB_SHARED
      .prepare('SELECT data_realizada FROM manutencoes_frota WHERE id IN (?, ?)').bind(criada.body.id, concluida.body.id).all()
    expect(results).toEqual([{ data_realizada: HOJE }, { data_realizada: HOJE }])
  })
})
