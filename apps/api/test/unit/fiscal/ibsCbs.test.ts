import { beforeAll, describe, expect, it } from 'vitest'
import {
  aliquotasVigentes,
  baseIbsCbs,
  calcularIbsCbsItem,
  errosIbsCbs,
  ibsCbsCompoeTotal,
  somarIbsCbs,
} from '../../../src/lib/fiscal/motor/ibsCbs'
import { buildNfeXmlUnsigned, type ItemXml } from '../../../src/lib/nfe/buildNfeXml'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import { CHAVE_NFE_TESTE, nfeInput } from '../../helpers/nfeInput'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

const EMISSAO = '2026-12-31T10:00:00-03:00'

describe('alíquotas e período de teste (NT 2025.002 v1.62)', () => {
  it('2026 até 28/02/2027; 2027 a partir da implantação', () => {
    expect(aliquotasVigentes(EMISSAO)).toMatchObject({ ibsUf: 0.1, ibsMun: 0, cbs: 0.9 })
    expect(aliquotasVigentes('2027-02-28')).toMatchObject({ ibsUf: 0.1, cbs: 0.9 })
    expect(aliquotasVigentes('2027-03-01')).toMatchObject({ ibsUf: 0.05, ibsMun: 0.05, cbs: 10.4 })
    expect([ibsCbsCompoeTotal(EMISSAO), ibsCbsCompoeTotal('2027-03-01')]).toEqual([false, true])
  })

  it('base: valor da operação sem ICMS, PIS e COFINS', () => {
    expect(baseIbsCbs({ vProd: 100, vDesc: 10, vICMS: 16.2, vPIS: 0.59, vCOFINS: 2.7 })).toBe(70.51)
    expect(baseIbsCbs({ vProd: 10, vDesc: 20, vICMS: 0, vPIS: 0, vCOFINS: 0 })).toBe(0)
  })
})

describe('cálculo por item', () => {
  it('000/000001 (padrão): alíquotas cheias, sem redução', () => {
    const r = calcularIbsCbsItem({ vBC: 1000, dataEmissao: EMISSAO })
    expect(r).toMatchObject({ cst: '000', cClassTrib: '000001' })
    expect(r.grupo).toMatchObject({ vBC: 1000, uf: { p: 0.1, red: null, v: 1 }, mun: { p: 0, v: 0 }, vIBS: 1, cbs: { p: 0.9, v: 9 } })
  })

  it('200/200034 (alimentos, Anexo VII, 60%): alíquota efetiva = p × 0,4', () => {
    const r = calcularIbsCbsItem({ cst: '200', cClassTrib: '200034', vBC: 1000, dataEmissao: EMISSAO })
    expect(r.grupo!.uf).toEqual({ p: 0.1, red: { pRedAliq: 60, pAliqEfet: 0.04 }, v: 0.4 })
    expect(r.grupo!.cbs).toEqual({ p: 0.9, red: { pRedAliq: 60, pAliqEfet: 0.36 }, v: 3.6 })
  })

  it('200/200003 (cesta básica, 100%): valores zerados; 410 sem grupo de valores', () => {
    expect(calcularIbsCbsItem({ cst: '200', cClassTrib: '200003', vBC: 500, dataEmissao: EMISSAO }).grupo!.vIBS).toBe(0)
    expect(calcularIbsCbsItem({ cst: '410', cClassTrib: '410001', vBC: 500, dataEmissao: EMISSAO }).grupo).toBeNull()
  })

  it('recusa com mensagem: CST/código errados, fora da NF-e, diferimento e grupos não gerados', () => {
    expect(errosIbsCbs('000', '200034', EMISSAO)[0]).toMatch(/é do CST 200/)
    expect(errosIbsCbs('000', '000002', EMISSAO)[0]).toMatch(/não é aceito na NF-e/)
    expect(errosIbsCbs('510', '510001', EMISSAO)[0]).toMatch(/diferimento/)
    expect(errosIbsCbs('000', '000003', EMISSAO)[0]).toMatch(/gCredPresOper/)
    expect(errosIbsCbs('999', null, EMISSAO)[0]).toMatch(/não existe/)
    expect(() => calcularIbsCbsItem({ cst: '510', cClassTrib: '510001', vBC: 1, dataEmissao: EMISSAO })).toThrow(/diferimento/)
  })

  it('totais somam os itens com grupo', () => {
    const itens = [
      calcularIbsCbsItem({ vBC: 100, dataEmissao: EMISSAO }),
      calcularIbsCbsItem({ cst: '200', cClassTrib: '200034', vBC: 50, dataEmissao: EMISSAO }),
      calcularIbsCbsItem({ cst: '410', cClassTrib: '410001', vBC: 70, dataEmissao: EMISSAO }),
    ]
    expect(somarIbsCbs(itens)).toEqual({ vBC: 150, vIBSUF: 0.12, vIBSMun: 0, vIBS: 0.12, vCBS: 1.08 })
  })
})

describe('NF-e do regime normal com IBS/CBS × XSD oficial (PL 010i)', () => {
  let pfx: TestPfx
  beforeAll(() => {
    pfx = makeTestPfx()
  })

  const item = (over: Partial<ItemXml>): ItemXml => ({ ...nfeInput().itens[0]!, icmsCst: '00', icmsAliquota: 18, pisCst: '01', pisAliquota: 0.65, cofinsCst: '01', cofinsAliquota: 3, ...over })

  async function nota(crt: string, itens: ItemXml[]) {
    const base = nfeInput()
    const xml = buildNfeXmlUnsigned({ ...base, emit: { ...base.emit, crt }, itens, ide: { ...base.ide, dhEmi: EMISSAO } })
    return { xml, erros: await validarXsd(await signNfeXmlWithA1(xml, CHAVE_NFE_TESTE, pfx.pfxBytes, pfx.password), 'nfe', 'nfe_v4.00.xsd') }
  }

  it('grupo IBSCBS por item, vItem e IBSCBSTot/vNFTot (sem somar no período de teste)', async () => {
    // 2 × 50 = 100; ICMS 18, PIS 0,65, COFINS 3 → base 78,35
    const r = await nota('3', [item({}), item({ nItem: 2, cProd: 'P2', ibsCbsCst: '200', cClassTrib: '200034' }), item({ nItem: 3, cProd: 'P3', ibsCbsCst: '410', cClassTrib: '410001' })])
    expect(r.erros).toEqual([])
    expect(r.xml).toContain(
      '<IBSCBS><CST>000</CST><cClassTrib>000001</cClassTrib><gIBSCBS><vBC>78.35</vBC><gIBSUF><pIBSUF>0.10</pIBSUF><vIBSUF>0.08</vIBSUF></gIBSUF><gIBSMun><pIBSMun>0.00</pIBSMun><vIBSMun>0.00</vIBSMun></gIBSMun><vIBS>0.08</vIBS><gCBS><pCBS>0.90</pCBS><vCBS>0.71</vCBS></gCBS></gIBSCBS></IBSCBS></imposto><vItem>100.00</vItem>',
    )
    expect(r.xml).toContain('<gIBSUF><pIBSUF>0.10</pIBSUF><gRed><pRedAliq>60.00</pRedAliq><pAliqEfet>0.04</pAliqEfet></gRed><vIBSUF>0.03</vIBSUF></gIBSUF>')
    expect(r.xml).toContain('<IBSCBS><CST>410</CST><cClassTrib>410001</cClassTrib></IBSCBS>')
    const vNF = r.xml.match(/<vNF>([^<]+)<\/vNF>/)![1]
    expect(r.xml).toContain(`<vNFTot>${vNF}</vNFTot>`)
    expect(r.xml).toMatch(/<IBSCBSTot><vBCIBSCBS>\d+\.\d\d<\/vBCIBSCBS>/)
  })

  it('Simples (CRT 1) não leva IBS/CBS', async () => {
    const r = await nota('1', [nfeInput().itens[0]!])
    expect(r.erros).toEqual([])
    expect(r.xml).not.toContain('IBSCBS')
    expect(r.xml).not.toContain('<vItem>')
  })
})
