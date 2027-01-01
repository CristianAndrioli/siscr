import { beforeAll, describe, expect, it } from 'vitest'
import { buildNfeXmlUnsigned, type BuildNfeXmlInput, type ItemXml } from '../../../src/lib/nfe/buildNfeXml'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import {
  errosTributosItem,
  mesclarPadroesNoItem,
  montarTributosItem,
  textoSimplesNacional,
  tributosDaLinha,
} from '../../../src/lib/nfe/tributosItem'
import { validateNfeBeforeXml } from '../../../src/lib/nfe/validateNfeBeforeXml'
import { validateNfeXmlDocumento } from '../../../src/lib/nfe/validateNfeXmlDocumento'
import { CHAVE_NFE_TESTE, nfeInput } from '../../helpers/nfeInput'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

let pfx: TestPfx
beforeAll(() => {
  pfx = makeTestPfx()
})

const item0 = (): ItemXml => nfeInput().itens[0]! // vProd 100,00

/** NF-e assinada com um item e CRT dados, validada no XSD oficial (PL 010i). */
async function xsdComItem(over: Partial<ItemXml>, crt = '1', extra: Partial<BuildNfeXmlInput> = {}) {
  const base = nfeInput()
  const xml = buildNfeXmlUnsigned({
    ...base,
    emit: { ...base.emit, crt },
    itens: [{ ...item0(), ...over }],
    valorTotalNota: 100,
    ...extra,
  })
  const assinado = await signNfeXmlWithA1(xml, CHAVE_NFE_TESTE, pfx.pfxBytes, pfx.password)
  return { xml, erros: await validarXsd(assinado, 'nfe', 'nfe_v4.00.xsd'), local: validateNfeXmlDocumento(xml) }
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

describe('Simples Nacional (CSOSN) × XSD oficial', () => {
  it.each(['102', '103', '300', '400'])('CSOSN %s usa o grupo ICMSSN102', async (csosn) => {
    const r = await xsdComItem({ icmsCsosn: csosn })
    expect(r.xml).toContain(`<ICMSSN102><orig>0</orig><CSOSN>${csosn}</CSOSN></ICMSSN102>`)
    expect(r.erros).toEqual([])
    expect(r.local.errors).toEqual([])
  })

  it('CSOSN 101: crédito de ICMS no item e no infCpl', async () => {
    const r = await xsdComItem({ icmsCsosn: '101', icmsCreditoAliquota: 2.56 })
    expect(r.xml).toContain('<ICMSSN101><orig>0</orig><CSOSN>101</CSOSN><pCredSN>2.56</pCredSN><vCredICMSSN>2.56</vCredICMSSN></ICMSSN101>')
    expect(r.xml).toContain('CREDITO DE ICMS NO VALOR DE R$ 2,56; CORRESPONDENTE A ALIQUOTA DE 2,56%')
    expect(r.erros).toEqual([])
  })

  it('CSOSN 500 e 900 (com e sem operação própria)', async () => {
    expect((await xsdComItem({ icmsCsosn: '500' })).erros).toEqual([])
    expect((await xsdComItem({ icmsCsosn: '900' })).erros).toEqual([])
    const r = await xsdComItem({ icmsCsosn: '900', icmsAliquota: 12, icmsCreditoAliquota: 1.5 })
    expect(r.xml).toContain('<vBC>100.00</vBC><pICMS>12.00</pICMS><vICMS>12.00</vICMS><pCredSN>1.50</pCredSN><vCredICMSSN>1.50</vCredICMSSN>')
    expect(tag(r.xml.match(/<ICMSTot>.*<\/ICMSTot>/)![0], 'vICMS')).toBe('12.00')
    expect(r.erros).toEqual([])
  })

  it('texto do Simples sempre no infCpl, junto das observações da nota', async () => {
    const r = await xsdComItem({}, '1', { informacoesComplementares: 'Pedido 123 & entrega <rápida>' })
    expect(r.xml).toContain('<infAdic><infCpl>DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL.')
    expect(r.xml).toContain('Pedido 123 &amp; entrega &lt;rápida&gt;</infCpl></infAdic>')
    expect(r.erros).toEqual([])
  })

  it('CSOSN com ST sem o cálculo, fora da tabela e 101 sem crédito são recusados com mensagem', () => {
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '201' }, '1')[0]).toMatch(/substituição tributária/)
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '999' }, '1')[0]).toMatch(/inválido/)
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '101' }, '1')[0]).toMatch(/pCredSN/)
    expect(() => montarTributosItem({ valorTotal: 100, icmsCsosn: '202' }, '0', '4')).toThrow(/202/)
  })
})

describe('regime normal (CST) × XSD oficial', () => {
  it('CST 00 com alíquota: base = valor do item, ICMS calculado e somado no total', async () => {
    const r = await xsdComItem({ icmsCst: '00', icmsAliquota: 18 }, '3')
    expect(r.xml).toContain('<ICMS00><orig>0</orig><CST>00</CST><modBC>3</modBC><vBC>100.00</vBC><pICMS>18.00</pICMS><vICMS>18.00</vICMS></ICMS00>')
    const tot = r.xml.match(/<ICMSTot>.*<\/ICMSTot>/)![0]
    expect([tag(tot, 'vBC'), tag(tot, 'vICMS')]).toEqual(['100.00', '18.00'])
    expect(r.xml).not.toContain('SIMPLES NACIONAL')
    expect(r.erros).toEqual([])
  })

  it('base e valor informados no item prevalecem sobre o cálculo', async () => {
    const r = await xsdComItem({ icmsCst: '00', icmsAliquota: 12, icmsBaseCalculo: 80, icmsValor: 9.6 }, '3')
    expect(r.xml).toContain('<vBC>80.00</vBC><pICMS>12.00</pICMS><vICMS>9.60</vICMS>')
    expect(r.erros).toEqual([])
  })

  it.each(['40', '41', '50', '51', '60', '90'])('CST %s', async (cst) => {
    const r = await xsdComItem({ icmsCst: cst }, '3')
    expect(r.xml).toContain(`<CST>${cst}</CST>`)
    expect(r.erros).toEqual([])
  })

  it('CST 90 com alíquota informa a operação própria', async () => {
    const r = await xsdComItem({ icmsCst: '90', icmsAliquota: 7 }, '3')
    expect(r.xml).toContain('<ICMS90><orig>0</orig><CST>90</CST><modBC>3</modBC><vBC>100.00</vBC><pICMS>7.00</pICMS><vICMS>7.00</vICMS></ICMS90>')
    expect(r.erros).toEqual([])
  })

  it('ST, redução de base e CST 00 sem alíquota são recusados', () => {
    expect(errosTributosItem({ valorTotal: 1, icmsCst: '10' }, '3')[0]).toMatch(/substituição/)
    expect(errosTributosItem({ valorTotal: 1, icmsCst: '20' }, '3')[0]).toMatch(/redução/)
    expect(errosTributosItem({ valorTotal: 1, icmsCst: '00' }, '3')[0]).toMatch(/alíquota/)
    expect(errosTributosItem({ valorTotal: 1, icmsCst: '0' + '00' }, '3')[0]).toMatch(/alíquota/) // "000" = origem + CST
  })
})

describe('PIS/COFINS no grupo certo pelo CST × XSD oficial', () => {
  it('CST 01 → PISAliq/COFINSAliq no regime normal, valores somados no total', async () => {
    const r = await xsdComItem({ icmsCst: '40', pisCst: '01', pisAliquota: 0.65, cofinsCst: '01', cofinsAliquota: 3 }, '3')
    expect(r.xml).toContain('<PIS><PISAliq><CST>01</CST><vBC>100.00</vBC><pPIS>0.65</pPIS><vPIS>0.65</vPIS></PISAliq></PIS>')
    expect(r.xml).toContain('<COFINS><COFINSAliq><CST>01</CST><vBC>100.00</vBC><pCOFINS>3.00</pCOFINS><vCOFINS>3.00</vCOFINS></COFINSAliq></COFINS>')
    const tot = r.xml.match(/<ICMSTot>.*<\/ICMSTot>/)![0]
    expect([tag(tot, 'vPIS'), tag(tot, 'vCOFINS'), tag(tot, 'vNF')]).toEqual(['0.65', '3.00', '100.00'])
    expect(r.erros).toEqual([])
  })

  it('CST 49/99 → PISOutr zerado (o comum no Simples); com alíquota, calcula', async () => {
    const r = await xsdComItem({ pisCst: '49', cofinsCst: '99' })
    expect(r.xml).toContain('<PISOutr><CST>49</CST><vBC>0.00</vBC><pPIS>0.00</pPIS><vPIS>0.00</vPIS></PISOutr>')
    expect(r.erros).toEqual([])
    const c = await xsdComItem({ pisCst: '99', pisAliquota: 1.65, cofinsCst: '99', cofinsAliquota: 7.6 }, '3', {
      itens: [{ ...item0(), icmsCst: '41', pisCst: '99', pisAliquota: 1.65, cofinsCst: '99', cofinsAliquota: 7.6 }],
    })
    expect(c.xml).toContain('<vPIS>1.65</vPIS>')
    expect(c.xml).toContain('<vCOFINS>7.60</vCOFINS>')
    expect(c.erros).toEqual([])
  })

  it('Simples/MEI não destacam PIS/COFINS: CST 01, 02 e 03 são recusados com orientação', () => {
    for (const crt of ['1', '2', '4']) {
      const e = errosTributosItem({ valorTotal: 100, pisCst: '01', pisAliquota: 0.65, cofinsCst: '02', cofinsAliquota: 3 }, crt)
      expect(e).toHaveLength(2)
      expect(e[0]).toMatch(/PIS CST 01: empresa do Simples Nacional não destaca PIS na nota — use 49 ou 99/)
      expect(e[1]).toMatch(/COFINS CST 02/)
    }
    expect(errosTributosItem({ valorTotal: 1, pisCst: '03', cofinsCst: '04' }, '1')[0]).toMatch(/PIS CST 03: empresa do Simples/)
    expect(errosTributosItem({ valorTotal: 1, pisCst: '04', cofinsCst: '06' }, '1')).toEqual([])
  })

  it('CST 04 a 09 → PISNT; CST 03 e inválidos são recusados', async () => {
    expect((await xsdComItem({ pisCst: '06', cofinsCst: '08' })).xml).toContain('<PISNT><CST>06</CST></PISNT>')
    expect(errosTributosItem({ valorTotal: 1, icmsCst: '40', pisCst: '03', cofinsCst: '49' }, '3')[0]).toMatch(/quantidade/)
    expect(errosTributosItem({ valorTotal: 1, cofinsCst: '33' }, '1')[0]).toMatch(/COFINS CST 33/)
  })
})

describe('CEST e leitura do item gravado', () => {
  it('CEST do produto vai logo após o NCM; inválido é omitido', async () => {
    const r = await xsdComItem({ cest: '28.038.00' })
    expect(r.xml).toContain('<NCM>84713012</NCM><CEST>2803800</CEST><CFOP>')
    expect(r.erros).toEqual([])
    expect((await xsdComItem({ cest: '123' })).xml).not.toContain('<CEST>')
  })

  it('tributosDaLinha lê as colunas de nota_fiscal_itens (vazio = não informado)', () => {
    const t = tributosDaLinha({ icms_csosn: '101', icms_credito_aliquota: '3.1', pis_cst: '', pis_aliquota: null, cofins_valor: 'x' }, 50)
    expect(t).toMatchObject({ valorTotal: 50, icmsCsosn: '101', icmsCreditoAliquota: 3.1, pisCst: null, pisAliquota: null, cofinsValor: null })
  })

  it('validateNfeBeforeXml aponta o item com tributação não suportada', () => {
    const empresa = { cnpj: '14605209000193', crt: '3', logradouro: 'R', numero: '1', bairro: 'B', cidade: 'C', uf: 'SP', cep: '01310100', codigo_municipio: '3550308' }
    const pessoa = { cpf_cnpj: '11222333000181', logradouro: 'R', numero: '1', bairro: 'B', cidade: 'C', uf: 'SP', cep: '01310100', codigo_municipio: '3550308' }
    const itens = [{ cfop: '5102', ncm: '84713012', quantidade: 1, valor_total: 10, icms_cst: '10' }]
    const r = validateNfeBeforeXml({ empresa, filial: null, pessoa, itens })
    expect(r.errors).toEqual(['Item 1: CST ICMS 10 (com substituição tributária) ainda não é suportado na emissão.'])
  })

  it('texto do Simples só para CRT 1, 2 e 4', () => {
    expect(textoSimplesNacional('3', [])).toBe('')
    expect(textoSimplesNacional('4', [])).toMatch(/^DOCUMENTO EMITIDO/)
    expect(textoSimplesNacional('1', [{ vCredSN: 1, pCredSN: 2 }, { vCredSN: 1, pCredSN: 3 }])).toMatch(/R\$ 2,00; CORRESPONDENTE A ALIQUOTA DE indicada em cada item/)
  })
})

describe('dados do produto no XML (Fase B) × XSD oficial', () => {
  it('GTIN válido vai em cEAN e cEANTrib; inválido vira "SEM GTIN"', async () => {
    const r = await xsdComItem({ gtin: '7891000315507' })
    expect(r.xml).toContain('<cEAN>7891000315507</cEAN>')
    expect(r.xml).toContain('<cEANTrib>7891000315507</cEANTrib>')
    expect(r.erros).toEqual([])
    expect((await xsdComItem({ gtin: '7891000315508' })).xml).toContain('<cEAN>SEM GTIN</cEAN>')
  })

  it('unidade tributável com fator: qTrib = qCom × fator e vUnTrib = vProd / qTrib', async () => {
    // item: 2 CX × 50,00; 1 CX = 12 UN
    const r = await xsdComItem({ unidade: 'CX', unidadeTributavel: 'un', fatorTributavel: 12, gtin: '7891000315507', gtinTributavel: '17891000315504' })
    expect(r.xml).toContain('<uCom>CX</uCom><qCom>2.0000</qCom><vUnCom>50.00</vUnCom><vProd>100.00</vProd>')
    expect(r.xml).toContain('<cEANTrib>17891000315504</cEANTrib><uTrib>un</uTrib><qTrib>24.0000</qTrib><vUnTrib>4.1666666667</vUnTrib>')
    expect(r.erros).toEqual([])
  })

  it('cBenef após o CEST e pesos somados em transp/vol', async () => {
    const r = await xsdComItem({ cest: '2803800', cBenef: 'PR800001', pesoLiquido: 1.25, pesoBruto: 1.4 })
    expect(r.xml).toContain('<CEST>2803800</CEST><cBenef>PR800001</cBenef><CFOP>')
    expect(r.xml).toContain('<transp><modFrete>9</modFrete><vol><pesoL>2.500</pesoL><pesoB>2.800</pesoB></vol></transp>')
    expect(r.erros).toEqual([])
    expect((await xsdComItem({ cBenef: 'X1' })).xml).not.toContain('<cBenef>')
  })

  it('desconto no item: base do ICMS é o líquido', async () => {
    const r = await xsdComItem({ icmsCst: '00', icmsAliquota: 10, quantidade: 1, valorUnitario: 30, desconto: 5, valorTotal: 25 }, '3')
    expect(r.xml).toContain('<vProd>30.00</vProd>')
    expect(r.xml).toContain('<vDesc>5.00</vDesc>')
    expect(r.xml).toContain('<vBC>25.00</vBC><pICMS>10.00</pICMS><vICMS>2.50</vICMS>')
    expect(r.erros).toEqual([])
  })
})

describe('padrões do produto e da empresa no item', () => {
  it('item vazio herda CST/CSOSN e alíquotas do produto; o que o item trouxe prevalece', () => {
    const m = mesclarPadroesNoItem(
      { icms_csosn: null, pis_cst: '01', pis_aliquota: null, produto_icms_csosn: '101', produto_pis_cst: '49', produto_pis_aliquota: 0.65 },
      { icms_credito_sn_aliquota: 2.5 },
    )
    expect(m).toMatchObject({ icms_csosn: '101', pis_cst: '01', pis_aliquota: 0.65, icms_credito_aliquota: 2.5 })
  })

  it('crédito da empresa só no CSOSN 101 e só quando o item não informou', () => {
    expect(mesclarPadroesNoItem({ icms_csosn: '102' }, { icms_credito_sn_aliquota: 2.5 }).icms_credito_aliquota).toBeUndefined()
    expect(mesclarPadroesNoItem({ icms_csosn: '101', icms_credito_aliquota: 1 }, { icms_credito_sn_aliquota: 2.5 }).icms_credito_aliquota).toBe(1)
  })
})
