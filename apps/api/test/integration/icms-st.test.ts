/**
 * ICMS-ST do Simples substituto (CSOSN 201/202/203): cadastro das regras, cálculo na geração do XML,
 * total da nota com a ST, contas a receber e lançamento contábil.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  expect((await t.api('PUT', `/api/tenant/info/empresas/${t.empresaId}`, { icmsCreditoSnAliquota: 1.25 })).status).toBe(200)
})

const API = '/api/tenant/faturamento/icms-st'
const regraSp = { ufDestino: 'SP', ncm: '3305', mva: 40, aliquotaInterna: 18, descricao: 'Produtos de higiene' }

async function produto(over: Record<string, unknown> = {}) {
  const r = await t.api('POST', '/api/tenant/cadastros/produtos', {
    descricao: 'Shampoo 300 ml', unidade: 'UN', precoVenda: 50, ncm: '3305.10.00', cest: '20.021.00',
    icmsCsosn: '201', pisCst: '49', cofinsCst: '49', ...over,
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id as string
}

/** Cliente revendedor: contribuinte com IE (indFinal 0). */
async function revendedor(uf = 'SP', codigoMunicipio = '3550308') {
  const id = await t.criarPessoa({ uf, codigoMunicipio })
  await t.env.DB_SHARED.prepare("UPDATE pessoas SET ind_ie_dest = '1', inscricao_estadual = '110042490114' WHERE id = ?").bind(id).run()
  return id
}

async function notaGerada(produtoId: string, destinatarioId: string, qtd = 2) {
  const n = await t.api('POST', '/api/tenant/faturamento/notas', {
    tipo: 'nfe', destinatarioId,
    itens: [{ produtoId, descricao: 'Shampoo 300 ml', quantidade: qtd, valorUnitario: 50, ncm: '33051000', cfop: '5102', unidade: 'UN' }],
  })
  expect(n.status, JSON.stringify(n.body)).toBe(201)
  const prep = await t.api('POST', `/api/tenant/faturamento/notas/${n.body.id}/preparar-xml`)
  return { id: n.body.id as string, prep }
}

const xmlDa = async (id: string) => (await t.api('GET', `/api/tenant/faturamento/notas/${id}/xml`)).body as string

describe('cadastro das regras de ST', () => {
  it('cria, valida, recusa duplicada, altera e exclui; IE de substituto por UF', async () => {
    const r = await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp, cest: '2002100' })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.regra).toMatchObject({ ufDestino: 'SP', ncm: '3305', cest: '2002100', mva: 40, aliquotaInterna: 18, ativo: true })

    for (const [ruim, msg] of [
      [{ ncm: '3' }, /2 a 8 dígitos/],
      [{ cest: '123' }, /7 dígitos/],
      [{ aliquotaInterna: 0 }, /alíquota interna/],
      [{ ufDestino: 'XX' }, /UF de destino inválida/],
      [{ fcp: 12 }, /FCP deve estar entre 0 e 10/],
    ] as const) {
      const b = await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp, ...ruim })
      expect(b.status, JSON.stringify(ruim)).toBe(400)
      expect(b.body.error).toMatch(msg)
    }
    const dup = await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp, cest: '20.021.00' })
    expect(dup.status).toBe(409)
    // sem CEST é outra regra (vale para os demais produtos do NCM)
    expect((await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })).status).toBe(201)

    const put = await t.api('PUT', `${API}/regras/${r.body.regra.id}`, { empresaId: t.empresaId, ...regraSp, cest: '2002100', mva: 45.5, fcp: 2 })
    expect(put.body.regra).toMatchObject({ mva: 45.5, fcp: 2 })
    expect((await t.api('GET', `${API}?empresaId=${t.empresaId}`)).body.regras).toHaveLength(2)
    expect((await t.api('DELETE', `${API}/regras/${r.body.regra.id}`)).status).toBe(200)
    expect((await t.api('DELETE', `${API}/regras/${r.body.regra.id}`)).status).toBe(404)

    expect((await t.api('PUT', `${API}/ie-st`, { empresaId: t.empresaId, uf: 'SP', inscricaoEstadual: '123' })).status).toBe(400)
    const ie = await t.api('PUT', `${API}/ie-st`, { empresaId: t.empresaId, uf: 'rj', inscricaoEstadual: '77.123.456' })
    expect(ie.body.ies).toEqual([{ uf: 'RJ', inscricaoEstadual: '77123456' }])
    expect((await t.api('PUT', `${API}/ie-st`, { empresaId: t.empresaId, uf: 'RJ', inscricaoEstadual: '' })).body.ies).toEqual([])
  })

  it('outro tenant não vê nem altera as regras', async () => {
    const r = await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })
    const outro = await seedTenant({ cnpj: '11222333000181' })
    expect((await outro.api('GET', `${API}?empresaId=${t.empresaId}`)).body.regras).toEqual([])
    expect((await outro.api('DELETE', `${API}/regras/${r.body.regra.id}`)).status).toBe(404)
    expect((await outro.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })).status).toBe(404)
  })
})

describe('NF-e de venda com ST', () => {
  it('venda interna: ICMSSN201 calculado, total com ST, itens gravados, financeiro e contabilidade', async () => {
    const regra = (await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })).body.regra
    const { id, prep } = await notaGerada(await produto(), await revendedor())
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    expect(prep.body.message).toContain('ICMS-ST de R$ 7,20 somado ao total da nota (R$ 107,20)')

    // 100 × 1,40 = 140; 140 × 18% = 25,20 − 100 × 18% = 7,20
    const xml = await xmlDa(id)
    expect(xml).toContain(
      '<ICMSSN201><orig>0</orig><CSOSN>201</CSOSN><modBCST>4</modBCST><pMVAST>40.00</pMVAST><vBCST>140.00</vBCST><pICMSST>18.00</pICMSST>' +
        '<vICMSST>7.20</vICMSST><pCredSN>1.25</pCredSN><vCredICMSSN>1.25</vCredICMSSN></ICMSSN201>',
    )
    expect(xml).toContain('<CEST>2002100</CEST>')
    expect(xml).toContain('<vBCST>140.00</vBCST><vST>7.20</vST><vFCPST>0.00</vFCPST>')
    expect(xml).toContain('<vNF>107.20</vNF>')
    expect(xml).not.toContain('<IEST>')

    const nota = await t.env.DB_SHARED.prepare('SELECT valor_total FROM notas_fiscais WHERE id = ?').bind(id).first<{ valor_total: number }>()
    expect(nota!.valor_total).toBe(107.2)
    const item = await t.env.DB_SHARED.prepare('SELECT * FROM nota_fiscal_itens WHERE nota_fiscal_id = ?').bind(id).first<Record<string, unknown>>()
    expect(item).toMatchObject({
      icms_st_modalidade_bc: 4, icms_st_mva: 40, icms_st_base_calculo: 140, icms_st_aliquota: 18,
      icms_st_valor: 7.2, icms_st_propria_valor: 18, icms_st_regra_id: regra.id, icms_st_fcp_valor: null,
    })

    // Autorizada → faturada: o título é o total com ST; a ST vai para o passivo, não para a receita.
    expect((await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', { empresaId: t.empresaId })).status).toBe(201)
    await t.env.DB_SHARED.prepare("UPDATE notas_fiscais SET status = 'autorizada', protocolo_autorizacao = '135260000000001' WHERE id = ?").bind(id).run()
    const fat = await t.api('POST', `/api/tenant/faturamento/notas/${id}/faturar`, {})
    expect(fat.status, JSON.stringify(fat.body)).toBe(200)
    const cr = await t.env.DB_SHARED.prepare('SELECT SUM(valor) AS v FROM contas_receber WHERE nota_fiscal_id = ?').bind(id).first<{ v: number }>()
    expect(cr!.v).toBe(107.2)
    const { results: partidas } = await t.env.DB_SHARED
      .prepare(
        `SELECT pc.codigo, li.debito, li.credito FROM lancamentos_contabeis lc
         JOIN lancamentos_contabeis_itens li ON li.lancamento_id = lc.id JOIN plano_contas pc ON pc.id = li.conta_id
         WHERE lc.origem_tipo = 'nfe_saida' AND lc.origem_id = ? ORDER BY pc.codigo`,
      )
      .bind(id)
      .all<{ codigo: string; debito: number; credito: number }>()
    expect(partidas).toEqual([
      { codigo: '1.1.02.001', debito: 107.2, credito: 0 },
      { codigo: '2.1.02.003', debito: 0, credito: 7.2 },
      { codigo: '4.1.01.001', debito: 0, credito: 100 },
    ])
  })

  it('FCP-ST e redução de base da regra vão para o item e para o total', async () => {
    await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp, reducaoBase: 10, fcp: 2 })
    const { id, prep } = await notaGerada(await produto(), await revendedor())
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    // 140 × 0,9 = 126; 126 × 18% = 22,68 − 18 = 4,68; FCP 126 × 2% = 2,52
    const xml = await xmlDa(id)
    expect(xml).toContain('<pRedBCST>10.00</pRedBCST><vBCST>126.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>4.68</vICMSST><vBCFCPST>126.00</vBCFCPST><pFCPST>2.00</pFCPST><vFCPST>2.52</vFCPST>')
    expect(xml).toContain('<vNF>107.20</vNF>')
  })

  it('venda interna sem regra: erro antes do XML; cadastrada a regra, gera', async () => {
    const { id, prep } = await notaGerada(await produto(), await revendedor())
    expect(prep.status).toBe(400)
    expect(prep.body.error).toMatch(/CSOSN 201 pede ICMS-ST, mas não há regra de ST para o NCM 33051000 em SP/)
    await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })
    expect((await t.api('POST', `/api/tenant/faturamento/notas/${id}/preparar-xml`)).status).toBe(200)
  })

  it('interestadual sem regra e venda a consumidor final: saem sem ST (201 → 101), com aviso', async () => {
    await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })
    const prod = await produto()
    const mg = await notaGerada(prod, await revendedor('MG', '3106200'))
    expect(mg.prep.status, JSON.stringify(mg.prep.body)).toBe(200)
    expect(mg.prep.body.message).toMatch(/sem regra de ST para o NCM 33051000 em MG — saiu sem ST, com CSOSN 101/)
    expect(await xmlDa(mg.id)).toContain('<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN>')

    const final = await notaGerada(prod, await t.criarPessoa())
    expect(final.prep.status, JSON.stringify(final.prep.body)).toBe(200)
    expect(final.prep.body.message).toMatch(/consumidor final/)
    const x = await xmlDa(final.id)
    expect(x).toContain('<CSOSN>101</CSOSN>')
    expect(x).toContain('<vNF>100.00</vNF>')
    // o produto continua 201; só esta operação saiu sem ST (nada de ST gravado no item)
    const item = await t.env.DB_SHARED.prepare('SELECT icms_st_valor, icms_st_regra_id FROM nota_fiscal_itens WHERE nota_fiscal_id = ?').bind(final.id).first()
    expect(item).toEqual({ icms_st_valor: null, icms_st_regra_id: null })
  })

  it('interestadual com regra da UF: dedução pela alíquota interestadual e IE de substituto no emitente', async () => {
    await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp, ufDestino: 'RJ', mva: 50, aliquotaInterna: 20 })
    const prod = await produto()
    const cliente = await revendedor('RJ', '3304557')
    const sem = await notaGerada(prod, cliente)
    expect(sem.prep.status, JSON.stringify(sem.prep.body)).toBe(200)
    expect(sem.prep.body.message).toMatch(/não tem IE de substituto nessa UF — recolha por GNRE/)

    await t.api('PUT', `${API}/ie-st`, { empresaId: t.empresaId, uf: 'RJ', inscricaoEstadual: '77123456' })
    const com = await notaGerada(prod, cliente)
    const xml = await xmlDa(com.id)
    // 100 × 1,50 = 150 × 20% = 30 − 100 × 12% = 18
    expect(xml).toContain('<vBCST>150.00</vBCST><pICMSST>20.00</pICMSST><vICMSST>18.00</vICMSST>')
    expect(xml).toContain('<IEST>77123456</IEST>')
    expect(xml).toContain('<vNF>118.00</vNF>')
    expect(com.prep.body.message).not.toMatch(/GNRE/)
  })

  it('CEST obrigatório com ST (806): produto 201 ou 500 sem CEST é recusado antes do XML', async () => {
    await t.api('POST', `${API}/regras`, { empresaId: t.empresaId, ...regraSp })
    const cliente = await revendedor()
    const p201 = await notaGerada(await produto({ cest: '' }), cliente)
    expect(p201.prep.status).toBe(400)
    expect(p201.prep.body.error).toMatch(/exige o CEST.*806/)
    const p500 = await notaGerada(await produto({ cest: '', icmsCsosn: '500' }), cliente)
    expect(p500.prep.status).toBe(400)
    expect(p500.prep.body.error).toMatch(/exige o CEST de 7 dígitos.*806/)
    const ok500 = await notaGerada(await produto({ icmsCsosn: '500' }), cliente)
    expect(ok500.prep.status, JSON.stringify(ok500.prep.body)).toBe(200)
  })
})
