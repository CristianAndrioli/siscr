import { beforeAll, describe, expect, it } from 'vitest'
import { buildDistDfeInt, extractDocMeta } from '../../../src/lib/dfe/distribuicaoDfe'
import {
  avaliarManifestacao,
  buildEventoManifestacao,
  parseRetLoteManifestacao,
  prazoManifestacao,
  type HistoricoManifestacao,
} from '../../../src/lib/dfe/manifestacao'
import { signXmlEnvelopedWithA1 } from '../../../src/lib/nfse/signNfseXml'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

const CHAVE = '35261211222333000181550010000045671000045675'
const CHAVE2 = '35261211222333000181550010000045681000045681'
let pfx: TestPfx
beforeAll(() => {
  pfx = makeTestPfx()
})

const semDecl = (x: string) => x.replace(/^\uFEFF?<\?xml[^?]*\?>\s*/i, '')
const base = { chave: CHAVE, cnpj: '14.605.209/0001-93', tpAmb: 2 as const, dhEvento: '2026-12-31T10:00:00-03:00' }

describe('eventos de manifestação do destinatário', () => {
  it('os quatro eventos, assinados num lote, valem no XSD oficial da manifestação', async () => {
    const eventos = [
      buildEventoManifestacao({ ...base, tipo: '210210', nSeqEvento: 1 }),
      buildEventoManifestacao({ ...base, chave: CHAVE2, tipo: '210200', nSeqEvento: 2 }),
      buildEventoManifestacao({ ...base, tipo: '210220', nSeqEvento: 1 }),
      buildEventoManifestacao({ ...base, tipo: '210240', nSeqEvento: 1, justificativa: '  Mercadoria recusada na\n entrega & devolvida  ' }),
    ]
    expect(eventos.map((e) => e.id)).toEqual([`ID210210${CHAVE}01`, `ID210200${CHAVE2}02`, `ID210220${CHAVE}01`, `ID210240${CHAVE}01`])
    expect(eventos[0]!.xml).toContain('<cOrgao>91</cOrgao><tpAmb>2</tpAmb><CNPJ>14605209000193</CNPJ>')
    expect(eventos[0]!.xml).toContain('<descEvento>Ciencia da Operacao</descEvento></detEvento>')
    expect(eventos[3]!.xml).toContain('<descEvento>Operacao nao Realizada</descEvento><xJust>Mercadoria recusada na entrega &amp; devolvida</xJust>')
    const assinados = await Promise.all(eventos.map(async (e) => semDecl(await signXmlEnvelopedWithA1(e.xml, e.id, pfx.pfxBytes, pfx.password))))
    const env = `<envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote>${assinados.join('')}</envEvento>`
    expect(await validarXsd(env, 'nfe-manif', 'envConfRecebto_v1.00.xsd')).toEqual([])
  })

  it('ciência e desconhecimento sem justificativa não levam xJust; sequência fora do permitido é recusada', () => {
    expect(buildEventoManifestacao({ ...base, tipo: '210210', nSeqEvento: 1, justificativa: 'texto que não cabe na ciência' }).xml).not.toContain('xJust')
    expect(buildEventoManifestacao({ ...base, tipo: '210220', nSeqEvento: 1 }).xml).not.toContain('xJust')
    expect(() => buildEventoManifestacao({ ...base, tipo: '210210', nSeqEvento: 2 })).toThrow(/Sequência/)
    expect(() => buildEventoManifestacao({ ...base, tipo: '210200', nSeqEvento: 3 })).toThrow(/Sequência/)
    expect(() => buildEventoManifestacao({ ...base, chave: '123', tipo: '210200', nSeqEvento: 1 })).toThrow(/Chave/)
  })

  it('retorno do lote: um resultado por chave, 573 conta como registrada e lote rejeitado vale para todos', () => {
    const ret = (ch: string, cStat: string) =>
      `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cOrgao>91</cOrgao><cStat>${cStat}</cStat><xMotivo>M${cStat}</xMotivo><chNFe>${ch}</chNFe><tpEvento>210210</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-12-31T10:00:05-03:00</dhRegEvento><nProt>891260000000001</nProt></infEvento></retEvento>`
    const soap = `<retEnvEvento><idLote>1</idLote><cStat>128</cStat><xMotivo>Lote processado</xMotivo>${ret(CHAVE, '135')}${ret(CHAVE2, '573')}</retEnvEvento>`
    const r = parseRetLoteManifestacao(soap, new Map([[CHAVE, '<evento>A</evento>'], [CHAVE2, '<evento>B</evento>']]))
    expect(r.map((x) => [x.chave, x.cStat, x.registrada, x.duplicada])).toEqual([[CHAVE, '135', true, false], [CHAVE2, '573', true, true]])
    expect(r[0]!.procEventoXml).toContain('<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><evento>A</evento><retEvento')
    expect(r[1]!.procEventoXml).toBeNull()

    const lote = parseRetLoteManifestacao('<retEnvEvento><cStat>215</cStat><xMotivo>Rejeicao: Falha no schema XML</xMotivo></retEnvEvento>', new Map([[CHAVE, 'x']]))
    expect(lote).toMatchObject([{ registrada: false, cStat: '215', xMotivo: 'Rejeicao: Falha no schema XML' }])
    expect(() => parseRetLoteManifestacao('<html/>', new Map())).toThrow(/sem cStat/)
  })
})

describe('regras da manifestação (NT 2020.001 v1.60)', () => {
  const autorizada = '2026-12-20T10:00:00-03:00'
  const agora = new Date('2026-12-31T12:00:00-03:00')
  const h = (...x: Array<[string, number]>): HistoricoManifestacao[] => x.map(([tipo_evento, sequencia]) => ({ tipo_evento, sequencia, registrada: true }))
  const avaliar = (tipo: Parameters<typeof avaliarManifestacao>[0]['tipo'], extra: Partial<Parameters<typeof avaliarManifestacao>[0]> = {}) =>
    avaliarManifestacao({ tipo, situacao: 'autorizada', dhAutorizacao: '2026-12-28T10:00:00-03:00', historico: [], agora, ...extra })

  it('prazos: ciência até 10 dias e conclusivas até 90 dias da autorização', () => {
    expect(prazoManifestacao(autorizada, '210210')!.toISOString()).toBe('2026-12-30T13:00:00.000Z')
    expect(prazoManifestacao(autorizada, '210200')!.toISOString()).toBe('2027-03-20T13:00:00.000Z')
    expect(prazoManifestacao(null, '210200')).toBeNull()
    expect(avaliar('210210', { dhAutorizacao: autorizada }).erros.join()).toMatch(/prazo da ciência .* terminou em 30\/12\/2026. Registre direto/)
    expect(avaliar('210200', { dhAutorizacao: autorizada }).erros).toEqual([])
    expect(avaliar('210200', { dhAutorizacao: '2026-09-01T10:00:00-03:00' }).erros.join()).toMatch(/90 dias .* terminou em 30\/11\/2026/)
  })

  it('sequência: ciência uma vez e antes da conclusiva; cada conclusiva até 2 vezes; não repete a vigente', () => {
    expect(avaliar('210210')).toEqual({ erros: [], sequencia: 1 })
    expect(avaliar('210210', { historico: h(['210210', 1]) }).erros.join()).toMatch(/já foi registrada/)
    expect(avaliar('210210', { historico: h(['210200', 1]) }).erros.join()).toMatch(/depois da manifestação conclusiva/)
    expect(avaliar('210200', { historico: h(['210210', 1]) })).toEqual({ erros: [], sequencia: 1 })
    expect(avaliar('210200', { historico: h(['210200', 1]) }).erros.join()).toMatch(/já está com "Confirmação/)
    // Confirma, desconhece e confirma de novo (exemplo da NT): a segunda confirmação é a sequência 2.
    expect(avaliar('210200', { historico: h(['210200', 1], ['210220', 1]) })).toEqual({ erros: [], sequencia: 2 })
    expect(avaliar('210220', { historico: h(['210200', 1], ['210220', 1], ['210200', 2]) }).sequencia).toBe(2)
    expect(avaliar('210220', { historico: h(['210220', 1], ['210200', 1], ['210220', 2], ['210200', 2]) }).erros.join()).toMatch(/2 vezes/)
    // Tentativas recusadas pela Sefaz não contam.
    expect(avaliar('210210', { historico: [{ tipo_evento: '210210', sequencia: 1, registrada: false }] })).toEqual({ erros: [], sequencia: 1 })
  })

  it('nota cancelada ou denegada não aceita ciência nem desconhecimento; justificativa da não realizada', () => {
    expect(avaliar('210210', { situacao: 'cancelada' }).erros.join()).toMatch(/ciência de NF-e cancelada/)
    expect(avaliar('210220', { situacao: 'denegada' }).erros.join()).toMatch(/desconhecimento de NF-e denegada/)
    expect(avaliar('210200', { situacao: 'cancelada' }).erros).toEqual([])
    expect(avaliar('210240').erros.join()).toMatch(/Informe a justificativa/)
    expect(avaliar('210240', { justificativa: 'curta' }).erros.join()).toMatch(/15 a 255/)
    expect(avaliar('210240', { justificativa: 'Mercadoria recusada na entrega' }).erros).toEqual([])
    expect(avaliar('210220', { justificativa: 'x'.repeat(256) }).erros.join()).toMatch(/15 a 255/)
  })
})

describe('distribuição: consulta por chave e leitura dos documentos', () => {
  it('distNSU e consChNFe valem no XSD oficial da distribuição', async () => {
    const nsu = buildDistDfeInt({ tpAmb: 1, cUfAutor: 35, cnpj: '14605209000193', ultNsu: '7' })
    const chave = buildDistDfeInt({ tpAmb: 2, cUfAutor: 35, cnpj: '14605209000193', chave: `NFe${CHAVE}` })
    expect(chave).toContain(`<consChNFe><chNFe>${CHAVE}</chNFe></consChNFe>`)
    expect(await validarXsd(nsu, 'nfe-distdfe', 'distDFeInt_v1.01.xsd')).toEqual([])
    expect(await validarXsd(chave, 'nfe-distdfe', 'distDFeInt_v1.01.xsd')).toEqual([])
  })

  it('resumo (resNFe) completo, válido no XSD, com situação, IE, autorização e protocolo', async () => {
    const res =
      `<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>${CHAVE}</chNFe><CNPJ>11222333000181</CNPJ>` +
      `<xNome>FORNECEDOR LTDA</xNome><IE>110042490114</IE><dhEmi>2026-12-28T09:15:00-03:00</dhEmi><tpNF>1</tpNF><vNF>140.50</vNF>` +
      `<dhRecbto>2026-12-28T09:15:30-03:00</dhRecbto><nProt>135260000123456</nProt><cSitNFe>3</cSitNFe></resNFe>`
    expect(await validarXsd(res, 'nfe-distdfe', 'resNFe_v1.01.xsd')).toEqual([])
    expect(extractDocMeta('resNFe_v1.01.xsd', res)).toMatchObject({
      tipo: 'resumo', chaveAcesso: CHAVE, emitenteCnpj: '11222333000181', emitenteIe: '110042490114', tipoNf: '1',
      dhAutorizacao: '2026-12-28T09:15:30-03:00', protocolo: '135260000123456', situacao: 'cancelada', valorTotal: 140.5,
    })
  })

  it('evento resumido (resEvento) válido no XSD e procEventoNFe: tipo, sequência e autor', async () => {
    const resEv =
      `<resEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><cOrgao>35</cOrgao><CNPJ>11222333000181</CNPJ><chNFe>${CHAVE}</chNFe>` +
      `<dhEvento>2026-12-29T10:00:00-03:00</dhEvento><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Cancelamento</xEvento>` +
      `<dhRecbto>2026-12-29T10:00:02-03:00</dhRecbto><nProt>135260000999999</nProt></resEvento>`
    expect(await validarXsd(resEv, 'nfe-distdfe', 'resEvento_v1.01.xsd')).toEqual([])
    expect(extractDocMeta('resEvento_v1.01.xsd', resEv)).toMatchObject({ tipo: 'evento', tpEvento: '110111', nSeqEvento: 1, autorCnpj: '11222333000181', chaveAcesso: CHAVE })
    const proc =
      `<procEventoNFe versao="1.00"><evento><infEvento Id="x"><cOrgao>91</cOrgao><CNPJ>14605209000193</CNPJ><chNFe>${CHAVE}</chNFe>` +
      `<dhEvento>2026-12-30T08:00:00-03:00</dhEvento><tpEvento>210200</tpEvento><nSeqEvento>2</nSeqEvento></infEvento></evento>` +
      `<retEvento><infEvento><cStat>135</cStat><CNPJDest>99999999000191</CNPJDest><dhRegEvento>2026-12-30T08:00:03-03:00</dhRegEvento><nProt>891260000000002</nProt></infEvento></retEvento></procEventoNFe>`
    expect(extractDocMeta('procEventoNFe_v1.00.xsd', proc)).toMatchObject({
      tpEvento: '210200', nSeqEvento: 2, autorCnpj: '14605209000193', protocolo: '891260000000002', dhAutorizacao: '2026-12-30T08:00:03-03:00',
    })
  })
})
