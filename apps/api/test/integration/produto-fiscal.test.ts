/**
 * Cadastro fiscal do produto (Fase B): os campos do produto e o crédito do Simples da empresa
 * chegam ao XML da NF-e sem o usuário repetir nada no item.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
beforeEach(async () => {
  t = await seedTenant({ comA1: true })
})

const produtoFiscal = {
  descricao: 'Caixa de parafusos',
  unidade: 'CX',
  precoVenda: 50,
  ncm: '7318.15.00',
  cest: '10.999.00',
  gtin: '789-1000-31550-7',
  gtinTributavel: '17891000315504',
  unidadeTributavel: 'un',
  fatorTributavel: 12,
  pesoLiquido: 1.25,
  pesoBruto: 1.4,
  cBenef: 'sp000207',
  icmsCsosn: '101',
  pisCst: '49',
  cofinsCst: '49',
}

describe('API de produtos', () => {
  it('grava os campos fiscais normalizados e os devolve no GET', async () => {
    const r = await t.api('POST', '/api/tenant/cadastros/produtos', produtoFiscal)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const g = await t.api('GET', `/api/tenant/cadastros/produtos/${r.body.id}`)
    expect(g.body).toMatchObject({
      gtin: '7891000315507', gtin_tributavel: '17891000315504', unidade_tributavel: 'UN', fator_tributavel: 12,
      peso_liquido: 1.25, peso_bruto: 1.4, c_benef: 'SP000207', icms_csosn: '101',
    })
  })

  it('recusa GTIN com dígito errado, NCM/CEST incompletos e cBenef fora do formato', async () => {
    for (const ruim of [{ gtin: '7891000315508' }, { ncm: '7318' }, { cest: '123' }, { cBenef: 'X1' }, { pisAliquota: 120 }]) {
      const r = await t.api('POST', '/api/tenant/cadastros/produtos', { ...produtoFiscal, ...ruim })
      expect(r.status, JSON.stringify(ruim)).toBe(400)
    }
  })

  it('PUT limpa campo opcional com string vazia', async () => {
    const r = await t.api('POST', '/api/tenant/cadastros/produtos', produtoFiscal)
    expect((await t.api('PUT', `/api/tenant/cadastros/produtos/${r.body.id}`, { gtin: '' })).status).toBe(200)
    const g = await t.api('GET', `/api/tenant/cadastros/produtos/${r.body.id}`)
    expect(g.body.gtin).toBeNull()
  })
})

describe('NF-e com produto cadastrado', () => {
  it('item herda GTIN, unidade tributável, cBenef, pesos e o pCredSN da empresa', async () => {
    const emp = await t.env.DB_SHARED.prepare('SELECT id FROM empresas WHERE tenant_id = ?').bind(t.tenantId).first<{ id: string }>()
    expect((await t.api('PUT', `/api/tenant/info/empresas/${emp!.id}`, { icmsCreditoSnAliquota: 2.56 })).status).toBe(200)

    const prod = await t.api('POST', '/api/tenant/cadastros/produtos', produtoFiscal)
    const cliente = await t.criarPessoa()
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, observacoes: 'Pedido 77',
      itens: [{ produtoId: prod.body.id, descricao: 'Caixa de parafusos', quantidade: 2, valorUnitario: 50, ncm: '73181500', cfop: '5102', unidade: 'CX' }],
    })
    expect(nota.status, JSON.stringify(nota.body)).toBe(201)
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/xml`)).body as string

    expect(xml).toContain('<cEAN>7891000315507</cEAN>')
    expect(xml).toContain('<NCM>73181500</NCM><CEST>1099900</CEST><cBenef>SP000207</cBenef><CFOP>')
    expect(xml).toContain('<cEANTrib>17891000315504</cEANTrib><uTrib>UN</uTrib><qTrib>24.0000</qTrib>')
    expect(xml).toContain('<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>2.56</pCredSN><vCredICMSSN>2.56</vCredICMSSN></ICMSSN101>')
    expect(xml).toContain('<PISOutr><CST>49</CST>')
    expect(xml).toContain('<vol><pesoL>2.500</pesoL><pesoB>2.800</pesoB></vol>')
    expect(xml).toMatch(/<infCpl>DOCUMENTO EMITIDO POR ME OU EPP.*R\$ 2,56.*Pedido 77<\/infCpl>/)
  })

  it('CSOSN 101 sem crédito na empresa nem no item: erro claro antes de gerar o XML', async () => {
    const prod = await t.api('POST', '/api/tenant/cadastros/produtos', produtoFiscal)
    const cliente = await t.criarPessoa()
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente,
      itens: [{ produtoId: prod.body.id, descricao: 'Caixa', quantidade: 1, valorUnitario: 50, ncm: '73181500', cfop: '5102' }],
    })
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(prep.status).toBe(400)
    expect(JSON.stringify(prep.body)).toContain('CSOSN 101 exige a alíquota de crédito')
  })
})

describe('regime tributário da empresa', () => {
  const empresaId = async () =>
    (await t.env.DB_SHARED.prepare('SELECT id FROM empresas WHERE tenant_id = ?').bind(t.tenantId).first<{ id: string }>())!.id

  it('regime define o CRT; CRT 3 sozinho mantém Lucro Real; GET devolve o regime', async () => {
    const id = await empresaId()
    expect((await t.api('PUT', `/api/tenant/info/empresas/${id}`, { regimeTributario: 'lucro_real' })).status).toBe(200)
    let e = (await t.api('GET', '/api/tenant/info/empresas')).body.empresas[0]
    expect([e.regime_tributario, e.crt]).toEqual(['lucro_real', '3'])
    await t.api('PUT', `/api/tenant/info/empresas/${id}`, { crt: '3' })
    e = (await t.api('GET', '/api/tenant/info/empresas')).body.empresas[0]
    expect(e.regime_tributario).toBe('lucro_real')
    await t.api('PUT', `/api/tenant/info/empresas/${id}`, { crt: '4' })
    e = (await t.api('GET', '/api/tenant/info/empresas')).body.empresas[0]
    expect([e.regime_tributario, e.crt]).toEqual(['mei', '4'])
    expect((await t.api('PUT', `/api/tenant/info/empresas/${id}`, { regimeTributario: 'lucro_ficticio' })).status).toBe(400)
  })

  it('Lucro Presumido: produto sem PIS/COFINS sai com CST 01 e 0,65% / 3% no XML', async () => {
    await t.api('PUT', `/api/tenant/info/empresas/${await empresaId()}`, { regimeTributario: 'lucro_presumido' })
    const prod = await t.api('POST', '/api/tenant/cadastros/produtos', { descricao: 'Peça', unidade: 'UN', precoVenda: 100, ncm: '84713012', icmsCst: '00', icmsAliquota: 18 })
    const g = await t.api('GET', `/api/tenant/cadastros/produtos/${prod.body.id}`)
    expect([g.body.pis_cst, g.body.cofins_cst]).toEqual([null, null])
    const cliente = await t.criarPessoa()
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, itens: [{ produtoId: prod.body.id, descricao: 'Peça', quantidade: 1, valorUnitario: 100, ncm: '84713012', cfop: '5102' }],
    })
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/xml`)).body as string
    expect(xml).toContain('<CRT>3</CRT>')
    expect(xml).toContain('<ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>100.00</vBC><pICMS>18.00</pICMS><vICMS>18.00</vICMS></ICMS00>')
    expect(xml).toContain('<PISAliq><CST>01</CST><vBC>100.00</vBC><pPIS>0.65</pPIS><vPIS>0.65</vPIS></PISAliq>')
    expect(xml).toContain('<COFINSAliq><CST>01</CST><vBC>100.00</vBC><pCOFINS>3.00</pCOFINS><vCOFINS>3.00</vCOFINS></COFINSAliq>')
    expect(xml).not.toContain('SIMPLES NACIONAL')
  })
})

describe('presença do comprador e consumidor final na NF-e', () => {
  async function xmlDaNota(extra: Record<string, unknown>, pessoa: { uf: string; codigoMunicipio: string }, ieDest?: string) {
    const cliente = await t.criarPessoa({ ...pessoa, cpfCnpj: ieDest ? '11222333000181' : undefined })
    if (ieDest) {
      await t.env.DB_SHARED.prepare("UPDATE pessoas SET ind_ie_dest = '1', inscricao_estadual = ? WHERE id = ?").bind(ieDest, cliente).run()
    }
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, ...extra,
      itens: [{ descricao: 'Item', quantidade: 1, valorUnitario: 10, ncm: '84713012', cfop: '5102' }],
    })
    expect(nota.status, JSON.stringify(nota.body)).toBe(201)
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    return (await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/xml`)).body as string
  }
  const SC = { uf: 'SC', codigoMunicipio: '4204202' }

  it('interestadual sem escolha: não presencial (9), com indIntermed, CFOP 6102', async () => {
    const xml = await xmlDaNota({}, SC)
    expect(xml).toContain('<idDest>2</idDest>')
    expect(xml).toContain('<indFinal>1</indFinal><indPres>9</indPres><indIntermed>0</indIntermed>')
    expect(xml).toContain('<CFOP>6102</CFOP>')
  })

  it('venda presencial a consumidor de SC: operação interna (idDest 1, CFOP 5102)', async () => {
    const xml = await xmlDaNota({ indPres: 1 }, SC)
    expect(xml).toContain('<idDest>1</idDest>')
    expect(xml).toContain('<indPres>1</indPres><procEmi>')
    expect(xml).toContain('<CFOP>5102</CFOP>')
  })

  it('contribuinte com IE: indFinal 0 automático; a escolha na nota prevalece', async () => {
    expect(await xmlDaNota({ indPres: 2 }, SC, '255555555')).toContain('<indFinal>0</indFinal><indPres>2</indPres><indIntermed>0</indIntermed>')
    expect(await xmlDaNota({ indPres: 2, indFinal: 1 }, SC, '255555555')).toContain('<indFinal>1</indFinal>')
  })

  it('responsável técnico com o telefone da empresa (sem configuração no Worker)', async () => {
    const xml = await xmlDaNota({}, SC)
    expect(xml).toMatch(/<infRespTec><CNPJ>\d{14}<\/CNPJ><xContato>Suporte SISCR<\/xContato><email>financeiro@empresa\.test<\/email><fone>1133334444<\/fone><\/infRespTec>/)
    expect(xml).not.toContain('1130000000')
  })
})

describe('IBS/CBS na NF-e do regime normal', () => {
  async function prepararCom(produto: Record<string, unknown>) {
    const emp = await t.env.DB_SHARED.prepare('SELECT id FROM empresas WHERE tenant_id = ?').bind(t.tenantId).first<{ id: string }>()
    await t.api('PUT', `/api/tenant/info/empresas/${emp!.id}`, { regimeTributario: 'lucro_presumido' })
    const prod = await t.api('POST', '/api/tenant/cadastros/produtos', { descricao: 'Farinha', unidade: 'UN', precoVenda: 100, ncm: '11010010', icmsCst: '00', icmsAliquota: 18, ...produto })
    expect(prod.status, JSON.stringify(prod.body)).toBe(201)
    const cliente = await t.criarPessoa()
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, itens: [{ produtoId: prod.body.id, descricao: 'Farinha', quantidade: 1, valorUnitario: 100, ncm: '11010010', cfop: '5102' }],
    })
    return t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`).then(async (r) => ({
      r,
      xml: r.status === 200 ? ((await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/xml`)).body as string) : '',
    }))
  }

  it('produto com 200/200034: redução de 60% no IBS e na CBS', async () => {
    const { r, xml } = await prepararCom({ ibsCbsCst: '200', cClassTrib: '200034' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    // base = 100 − ICMS 18 − PIS 0,65 − COFINS 3 = 78,35
    expect(xml).toContain('<IBSCBS><CST>200</CST><cClassTrib>200034</cClassTrib><gIBSCBS><vBC>78.35</vBC>')
    expect(xml).toContain('<gCBS><pCBS>0.90</pCBS><gRed><pRedAliq>60.00</pRedAliq><pAliqEfet>0.36</pAliqEfet></gRed><vCBS>0.28</vCBS></gCBS>')
    expect(xml).toContain('<vNF>100.00</vNF>')
    expect(xml).toContain('<vNFTot>100.00</vNFTot>')
  })

  it('produto sem classificação: tributação integral 000/000001', async () => {
    const { r, xml } = await prepararCom({})
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(xml).toContain('<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib>')
  })

  it('classificação não suportada (diferimento) é barrada antes do XML', async () => {
    const { r } = await prepararCom({ ibsCbsCst: '510', cClassTrib: '510001' })
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.body)).toContain('diferimento')
  })
})
