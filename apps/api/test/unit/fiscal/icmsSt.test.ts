import { beforeAll, describe, expect, it } from 'vitest'
import {
  aliquotaInterestadual,
  calcularIcmsSt,
  escolherRegraSt,
  resolverIcmsSt,
  type RegraIcmsSt,
} from '../../../src/lib/fiscal/motor/icmsSt'
import { montarNfeXml, type ItemXml } from '../../../src/lib/nfe/buildNfeXml'
import { errosTributosItem, exigeCest, mesclarPadroesNoItem } from '../../../src/lib/nfe/tributosItem'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import { validateNfeXmlDocumento } from '../../../src/lib/nfe/validateNfeXmlDocumento'
import { CHAVE_NFE_TESTE, nfeInput } from '../../helpers/nfeInput'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

const regra = (over: Partial<RegraIcmsSt> = {}): RegraIcmsSt => ({
  id: 'r1', ufDestino: 'SP', ncm: '3305', cest: null, mva: 40, aliquotaInterna: 18,
  reducaoBase: null, fcp: null, aliquotaPropria: null, ...over,
})

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

describe('cálculo da ST do Simples substituto', () => {
  it('venda interna: base com MVA, ST menos o ICMS próprio pela alíquota interna', () => {
    // 1.000 × 1,40 = 1.400; 1.400 × 18% = 252; próprio 1.000 × 18% = 180 → ST 72
    expect(calcularIcmsSt({ valorOperacao: 1000, regra: regra(), aliquotaInterestadual: null })).toMatchObject({
      modBCST: 4, pMVAST: 40, vBCST: 1400, pICMSST: 18, vICMSST: 72, pPropria: 18, vPropria: 180, vFCPST: 0,
    })
  })

  it('redução de base, FCP sobre a ST e alíquota própria informada', () => {
    const c = calcularIcmsSt({ valorOperacao: 1000, regra: regra({ reducaoBase: 10, fcp: 2, aliquotaPropria: 12 }), aliquotaInterestadual: null })
    // 1.400 × 0,90 = 1.260; 1.260 × 18% = 226,80 − 120 = 106,80; FCP 1.260 × 2% = 25,20
    expect(c).toMatchObject({ vBCST: 1260, pRedBCST: 10, vICMSST: 106.8, pFCPST: 2, vFCPST: 25.2, vPropria: 120 })
  })

  it('venda interestadual: MVA original (sem ajuste) e dedução pela alíquota interestadual', () => {
    // SP → RJ: 12%; RJ 20%, MVA 50: 1.500 × 20% = 300 − 120 = 180
    const c = calcularIcmsSt({ valorOperacao: 1000, regra: regra({ ufDestino: 'RJ', mva: 50, aliquotaInterna: 20 }), aliquotaInterestadual: 12 })
    expect(c).toMatchObject({ pMVAST: 50, vBCST: 1500, vICMSST: 180, pPropria: 12 })
  })

  it('ST nunca fica negativa', () => {
    expect(calcularIcmsSt({ valorOperacao: 100, regra: regra({ mva: 0, aliquotaPropria: 25 }), aliquotaInterestadual: null }).vICMSST).toBe(0)
  })

  it('alíquota interestadual: 4% importado, 7% do S/SE para N/NE/CO/ES, 12% nos demais', () => {
    expect(aliquotaInterestadual('SP', 'MG', 0)).toBe(12)
    expect(aliquotaInterestadual('SP', 'ES', 0)).toBe(7)
    expect(aliquotaInterestadual('RS', 'BA', 5)).toBe(7)
    expect(aliquotaInterestadual('BA', 'SP', 0)).toBe(12)
    expect(aliquotaInterestadual('ES', 'SP', 0)).toBe(12)
    expect(aliquotaInterestadual('SP', 'RJ', 2)).toBe(4)
    expect(aliquotaInterestadual('SP', 'BA', 8)).toBe(4)
    expect(aliquotaInterestadual('SP', 'RJ', 6)).toBe(12) // sem similar nacional (lista Camex): fora dos 4%
  })
})

describe('escolha da regra', () => {
  const regras = [
    regra({ id: 'cap', ncm: '33' }),
    regra({ id: 'pos', ncm: '3305' }),
    regra({ id: 'cest', ncm: '3305', cest: '2002100' }),
    regra({ id: 'exato', ncm: '33059000' }),
  ]
  it('prefixo mais longo vence; CEST da regra filtra e desempata', () => {
    expect(escolherRegraSt(regras, { ncm: '3305.90.00', cest: null })?.id).toBe('exato')
    expect(escolherRegraSt(regras, { ncm: '33051000', cest: '2002100' })?.id).toBe('cest')
    expect(escolherRegraSt(regras, { ncm: '33051000', cest: '2002200' })?.id).toBe('pos')
    expect(escolherRegraSt(regras, { ncm: '33011000', cest: null })?.id).toBe('cap')
    expect(escolherRegraSt(regras, { ncm: '84713012', cest: null })).toBeNull()
  })
})

describe('ST item a item na nota', () => {
  const item = (over: Partial<Parameters<typeof resolverIcmsSt>[0][number]> = {}) => ({
    descricao: 'Shampoo', ncm: '33051000', cest: '2002100', csosn: '201', origem: 0, valorOperacao: 100, ...over,
  })
  const ctx = (over: Partial<Parameters<typeof resolverIcmsSt>[1]> = {}) => ({
    aplica: true, ufEmitente: 'SP', ufDestino: 'SP', idDest: '1', indFinal: '0', regras: [regra()], ...over,
  })

  it('com regra: calcula; CSOSN sem ST e nota fora do Simples não são tocados', () => {
    const r = resolverIcmsSt([item(), item({ csosn: '102' })], ctx())
    expect(r.erros).toEqual([])
    expect(r.itens[0]).toMatchObject({ tipo: 'st', regra: { id: 'r1' }, calculo: { vBCST: 140, vICMSST: 7.2 } })
    expect(r.itens[1]).toEqual({ tipo: 'nao_se_aplica' })
    expect(resolverIcmsSt([item()], ctx({ aplica: false })).itens[0]).toEqual({ tipo: 'nao_se_aplica' })
  })

  it('venda interna sem regra: erro que aponta o cadastro', () => {
    const r = resolverIcmsSt([item({ ncm: '84713012' })], ctx())
    expect(r.erros[0]).toMatch(/Item 1 \(Shampoo\): o CSOSN 201 pede ICMS-ST, mas não há regra de ST para o NCM 84713012 em SP/)
  })

  it('interestadual sem regra ou consumidor final: sai sem ST, com o CSOSN equivalente e aviso', () => {
    const inter = resolverIcmsSt([item({ csosn: '202' })], ctx({ ufDestino: 'MG', idDest: '2' }))
    expect(inter.itens[0]).toEqual({ tipo: 'sem_st', csosn: '102' })
    expect(inter.avisos[0]).toMatch(/sem regra de ST para o NCM 33051000 em MG — saiu sem ST, com CSOSN 102/)
    const final = resolverIcmsSt([item({ csosn: '203' })], ctx({ indFinal: '1' }))
    expect(final.itens[0]).toEqual({ tipo: 'sem_st', csosn: '103' })
    expect(final.avisos[0]).toMatch(/consumidor final/)
    expect(resolverIcmsSt([item()], ctx({ idDest: '3', ufDestino: 'EX' })).itens[0]).toEqual({ tipo: 'sem_st', csosn: '101' })
  })

  it('interestadual com regra da UF: alíquota interestadual na dedução', () => {
    const r = resolverIcmsSt([item()], ctx({ ufDestino: 'BA', idDest: '2', regras: [regra(), regra({ id: 'ba', ufDestino: 'BA', aliquotaInterna: 20.5, mva: 50 })] }))
    // 150 × 20,5% = 30,75 − 100 × 7% = 23,75
    expect(r.itens[0]).toMatchObject({ tipo: 'st', regra: { id: 'ba' }, calculo: { vBCST: 150, vICMSST: 23.75, pPropria: 7 } })
  })

  it('sem CEST no produto: erro da rejeição 806', () => {
    expect(resolverIcmsSt([item({ cest: null })], ctx()).erros[0]).toMatch(/exige o CEST.*806/)
  })
})

describe('tributos do item com ST', () => {
  it('CSOSN 201 exige o cálculo e a alíquota de crédito; 202/203 só o cálculo', () => {
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '202' }, '1')[0]).toMatch(/sem o cálculo do ICMS-ST/)
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '201', icmsStBaseCalculo: 140, icmsStValor: 7.2 }, '1')[0]).toMatch(/CSOSN 201 exige a alíquota de crédito/)
    expect(errosTributosItem({ valorTotal: 100, icmsCsosn: '203', icmsStBaseCalculo: 140, icmsStValor: 7.2 }, '1')).toEqual([])
  })

  it('crédito do Simples vem da empresa também no 201', () => {
    expect(mesclarPadroesNoItem({ icms_csosn: '201' }, { icms_credito_sn_aliquota: 1.25 }).icms_credito_aliquota).toBe(1.25)
  })

  it('CEST obrigatório com ST (806): 201/202/203/500, 900 com ST, CST 60', () => {
    expect(exigeCest({ valorTotal: 1, icmsCsosn: '201' }, '1')).toBe(true)
    expect(exigeCest({ valorTotal: 1, icmsCsosn: '500' }, '1')).toBe(true)
    expect(exigeCest({ valorTotal: 1, icmsCsosn: '102' }, '1')).toBe(false)
    expect(exigeCest({ valorTotal: 1, icmsCsosn: '900' }, '1')).toBe(false)
    expect(exigeCest({ valorTotal: 1, icmsCsosn: '900', icmsStValor: 3 }, '1')).toBe(true)
    expect(exigeCest({ valorTotal: 1, icmsCst: '60' }, '3')).toBe(true)
  })
})

describe('XML da NF-e com ST do Simples', () => {
  let pfx: TestPfx
  beforeAll(async () => {
    pfx = await makeTestPfx()
  })

  const base = nfeInput()
  const it201: ItemXml = {
    ...base.itens[0]!, cest: '2002100', icmsCsosn: '201', icmsCreditoAliquota: 1.25,
    icmsStModalidadeBc: 4, icmsStMva: 40, icmsStReducaoBase: 10, icmsStBaseCalculo: 126, icmsStAliquota: 18, icmsStValor: 4.68,
    icmsStFcpAliquota: 2, icmsStFcpValor: 2.52,
  }
  const it203: ItemXml = {
    ...base.itens[1]!, cest: '2002100', icmsCsosn: '203',
    icmsStModalidadeBc: 4, icmsStMva: 40, icmsStBaseCalculo: 35, icmsStAliquota: 18, icmsStValor: 1.8,
  }

  it('ICMSSN201 e ICMSSN202, totais com ST e FCP-ST, IE-ST; passa no XSD 4.00 assinado', async () => {
    const m = montarNfeXml({ ...base, emit: { ...base.emit, iest: '12345678' }, itens: [it201, it203] })
    expect(m.xml).toContain(
      '<ICMSSN201><orig>0</orig><CSOSN>201</CSOSN><modBCST>4</modBCST><pMVAST>40.00</pMVAST><pRedBCST>10.00</pRedBCST>' +
        '<vBCST>126.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>4.68</vICMSST><vBCFCPST>126.00</vBCFCPST><pFCPST>2.00</pFCPST>' +
        '<vFCPST>2.52</vFCPST><pCredSN>1.25</pCredSN><vCredICMSSN>1.25</vCredICMSSN></ICMSSN201>',
    )
    expect(m.xml).toContain(
      '<ICMSSN202><orig>1</orig><CSOSN>203</CSOSN><modBCST>4</modBCST><pMVAST>40.00</pMVAST><vBCST>35.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>1.80</vICMSST></ICMSSN202>',
    )
    expect(m.xml).toContain('<IE>123456789110</IE><IEST>12345678</IEST><CRT>1</CRT>')
    const tot = m.xml.match(/<ICMSTot>.*<\/ICMSTot>/)![0]
    // vNF = 100 + 25 + ST 6,48 + FCP-ST 2,52
    expect([tag(tot, 'vBCST'), tag(tot, 'vST'), tag(tot, 'vFCPST'), tag(tot, 'vNF')]).toEqual(['161.00', '6.48', '2.52', '134.00'])
    expect(m).toMatchObject({ vNF: 134, vST: 6.48, vFCPST: 2.52 })
    expect(tag(m.xml, 'vPag')).toBe('134.00')
    expect(m.xml).toContain('CREDITO DE ICMS NO VALOR DE R$ 1,25')
    expect(validateNfeXmlDocumento(m.xml).errors).toEqual([])
    const assinado = await signNfeXmlWithA1(m.xml, CHAVE_NFE_TESTE, pfx.pfxBytes, pfx.password)
    expect(await validarXsd(assinado, 'nfe', 'nfe_v4.00.xsd')).toEqual([])
  })

  it('sem IE-ST o grupo não aparece', () => {
    expect(montarNfeXml({ ...base, itens: [it203] }).xml).not.toContain('<IEST>')
  })
})
