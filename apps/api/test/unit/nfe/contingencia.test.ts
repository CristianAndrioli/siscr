import { beforeAll, describe, expect, it } from 'vitest'
import { resolveAutorizacaoUrl } from '../../../src/lib/nfe/autorizacaoNfe'
import { montarNfeXml } from '../../../src/lib/nfe/buildNfeXml'
import { montarChaveAcesso } from '../../../src/lib/nfe/chaveAcesso'
import {
  buildConsStatServ,
  errosJustificativaContingencia,
  explicarRejeicaoSvc,
  parseRetConsStatServ,
  tpEmisDaChave,
  tpEmisSvc,
  urlStatusServico,
  urlSvc,
} from '../../../src/lib/nfe/contingencia'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import { nfeInput } from '../../helpers/nfeInput'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

describe('servidor de contingência por UF (NT 2013.007)', () => {
  it('SVC-RS para AM, BA, GO, MA, MS, MT, PE, PR; SVC-AN para as demais', () => {
    for (const uf of ['AM', 'BA', 'GO', 'MA', 'MS', 'MT', 'PE', 'PR']) expect(tpEmisSvc(uf), uf).toBe(7)
    for (const uf of ['SP', 'RS', 'MG', 'RJ', 'SC', 'DF', 'ES', 'sp ']) expect(tpEmisSvc(uf), uf).toBe(6)
  })

  it('URLs do SVC-AN e do SVC-RS, produção e homologação', () => {
    expect(urlSvc(6, 'autorizacao', 1)).toBe('https://www.sefazvirtual.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx')
    expect(urlSvc(6, 'consulta', 2)).toBe('https://hom.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx')
    expect(urlSvc(7, 'evento', 1)).toBe('https://nfe.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx')
    expect(urlSvc(7, 'status', 2)).toBe('https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx')
  })

  it('autorização segue o tpEmis: 1 na Sefaz da UF, 6/7 no SVC', () => {
    expect(resolveAutorizacaoUrl('SP', 2)).toBe('https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx')
    expect(resolveAutorizacaoUrl('SP', 2, 6)).toBe('https://hom.sefazvirtual.fazenda.gov.br/NFeAutorizacao4/NFeAutorizacao4.asmx')
    expect(resolveAutorizacaoUrl('SP', 1, 7)).toBe('https://nfe.svrs.rs.gov.br/ws/NfeAutorizacao/NFeAutorizacao4.asmx')
    expect(urlStatusServico('SP', 1, 1)).toBe('https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx')
    expect(() => urlStatusServico('AC', 1, 1)).toThrow(/UF AC/)
  })

  it('tpEmis da chave (posição 35)', () => {
    const chave = montarChaveAcesso({ cUF: '35', aamm: '2701', cnpj14: '14605209000193', mod: '55', serie: '1', nNF: '7', tpEmis: '6', cNF8: '12345678' })
    expect(tpEmisDaChave(chave)).toBe(6)
    expect(tpEmisDaChave(null)).toBe(1)
  })
})

describe('justificativa e status do serviço', () => {
  it('xJust de 15 a 256 caracteres', () => {
    expect(errosJustificativaContingencia('Sefaz fora')).toHaveLength(1)
    expect(errosJustificativaContingencia('  Sefaz SP fora do ar  ')).toEqual([])
    expect(errosJustificativaContingencia('x'.repeat(257))).toHaveLength(1)
  })

  it('consStatServ e retorno (107 em operação; 108/109 paralisado)', () => {
    expect(buildConsStatServ({ tpAmb: 2, uf: 'PR' })).toBe(
      '<consStatServ xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><tpAmb>2</tpAmb><cUF>41</cUF><xServ>STATUS</xServ></consStatServ>',
    )
    const ok = parseRetConsStatServ('<retConsStatServ><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><tMed>1</tMed></retConsStatServ>', 'SVC-RS')
    expect(ok).toMatchObject({ emOperacao: true, tMed: '1', servidor: 'SVC-RS' })
    const fora = parseRetConsStatServ('<retConsStatServ><cStat>108</cStat><xMotivo>Paralisado</xMotivo><dhRetorno>2027-01-01T12:00:00-03:00</dhRetorno></retConsStatServ>', 'Sefaz da UF')
    expect(fora).toMatchObject({ emOperacao: false, dhRetorno: '2027-01-01T12:00:00-03:00' })
    expect(() => parseRetConsStatServ('<html/>', 'x')).toThrow(/sem cStat/)
    expect(explicarRejeicaoSvc('114')).toMatch(/não está ativo/)
    expect(explicarRejeicaoSvc('100')).toBeNull()
  })
})

describe('XML em contingência', () => {
  let pfx: TestPfx
  beforeAll(async () => {
    pfx = await makeTestPfx()
  })
  const chave = montarChaveAcesso({ cUF: '35', aamm: '2701', cnpj14: '14605209000193', mod: '55', serie: '1', nNF: '12', tpEmis: '6', cNF8: '00000012' })
  const base = nfeInput()
  const input = {
    ...base,
    chave44: chave,
    ide: { ...base.ide, tpEmis: '6', cDV: chave.slice(-1), dhCont: '2027-01-01T10:00:00-03:00', xJust: 'Sefaz SP fora do ar (109) & sem previsao' },
  }

  it('dhCont e xJust depois de verProc, e o XML assinado passa no XSD', async () => {
    const { xml } = montarNfeXml(input)
    expect(xml).toContain('<tpEmis>6</tpEmis>')
    expect(xml).toMatch(/<\/verProc><dhCont>2027-01-01T10:00:00-03:00<\/dhCont><xJust>Sefaz SP fora do ar \(109\) &amp; sem previsao<\/xJust>/)
    const assinado = await signNfeXmlWithA1(xml, chave, pfx.pfxBytes, pfx.password)
    expect(await validarXsd(assinado, 'nfe', 'nfe_v4.00.xsd')).toEqual([])
  })

  it('emissão normal não leva dhCont/xJust (rejeição 556)', () => {
    const { xml } = montarNfeXml({ ...base, ide: { ...base.ide, dhCont: '2027-01-01T10:00:00-03:00', xJust: 'nao deve sair no XML' } })
    expect(xml).not.toContain('<dhCont>')
    expect(xml).not.toContain('<xJust>')
  })
})
