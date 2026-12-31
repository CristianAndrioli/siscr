import { beforeAll, describe, expect, it } from 'vitest'
import { signXmlEnvelopedWithA1 } from '../../../src/lib/nfse/signNfseXml'
import { buildEventoCartaCorrecaoNfe, parseRetEnvEvento, XCONDUSO_CCE } from '../../../src/lib/nfe/eventosNfe'
import { buildInutNFe, errosPedidoInutilizacao, faixasLivres, parseRetInutNFe } from '../../../src/lib/nfe/inutilizacaoNfe'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

const CHAVE = '35261214605209000193550010000000151845079117'
let pfx: TestPfx
beforeAll(() => {
  pfx = makeTestPfx()
})

const semDecl = (x: string) => x.replace(/^\uFEFF?<\?xml[^?]*\?>\s*/i, '')

describe('carta de correção (110110)', () => {
  const base = { chave: CHAVE, cnpj: '14.605.209/0001-93', tpAmb: 2 as const, dhEvento: '2026-12-31T10:00:00-03:00', nSeqEvento: 2 }

  it('monta o evento com a condição de uso oficial e valida no XSD da CC-e e no genérico de eventos', async () => {
    const { xml, id } = buildEventoCartaCorrecaoNfe({ ...base, xCorrecao: '  Endereço de entrega:\n Rua B, 50 & fundos  ' })
    expect(id).toBe(`ID110110${CHAVE}02`)
    expect(xml).toContain('<tpEvento>110110</tpEvento><nSeqEvento>2</nSeqEvento>')
    expect(xml).toContain('<descEvento>Carta de Correcao</descEvento><xCorrecao>Endereço de entrega: Rua B, 50 &amp; fundos</xCorrecao>')
    expect(xml).toContain(`<xCondUso>${XCONDUSO_CCE}</xCondUso>`)
    const assinado = semDecl(await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password))
    const env = `<envEvento xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><idLote>1</idLote>${assinado}</envEvento>`
    expect(await validarXsd(env, 'nfe-cce', 'envCCe_v1.00.xsd')).toEqual([])
    expect(await validarXsd(env, 'nfe-evento', 'envEvento_v1.00.xsd')).toEqual([])
  })

  it('texto fora de 15 a 1000 caracteres e sequência acima de 20 são recusados', () => {
    expect(() => buildEventoCartaCorrecaoNfe({ ...base, xCorrecao: 'curto' })).toThrow(/15 a 1000/)
    expect(() => buildEventoCartaCorrecaoNfe({ ...base, xCorrecao: 'x'.repeat(1001) })).toThrow(/15 a 1000/)
    expect(() => buildEventoCartaCorrecaoNfe({ ...base, xCorrecao: 'Correção válida do texto', nSeqEvento: 21 })).toThrow(/máximo de 20/)
  })

  it('retorno 135 vira procEventoNFe; rejeição não', () => {
    const ret = (cStat: string) =>
      `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>${cStat}</cStat><xMotivo>M</xMotivo><nProt>135260000000999</nProt><dhRegEvento>2026-12-31T10:00:05-03:00</dhRegEvento></infEvento></retEvento></retEnvEvento>`
    const ok = parseRetEnvEvento(ret('135'), '<evento/>')
    expect(ok).toMatchObject({ cancelada: true, cStat: '135', nProt: '135260000000999' })
    expect(ok.procEventoXml).toContain('<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.00"><evento/><retEvento')
    expect(parseRetEnvEvento(ret('594'), '<evento/>').procEventoXml).toBeNull()
  })
})

describe('inutilização (inutNFe 4.00)', () => {
  const pedido = { tpAmb: 2 as const, ufEmitente: 'SP', cnpj: '14605209000193', ano: '26', mod: 55 as const, serie: 1, nIni: 10, nFin: 12, xJust: 'Números pulados por rascunhos excluídos no sistema' }

  it('monta o pedido com o Id oficial e valida no XSD (leiaute com CNPJ alfanumérico)', async () => {
    const { xml, id } = buildInutNFe(pedido)
    expect(id).toBe('ID35261460520900019355001000000010000000012')
    expect(id).toHaveLength(43)
    expect(xml).toContain('<xServ>INUTILIZAR</xServ><cUF>35</cUF><ano>26</ano><CNPJ>14605209000193</CNPJ><mod>55</mod><serie>1</serie><nNFIni>10</nNFIni><nNFFin>12</nNFFin>')
    const assinado = semDecl(await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password))
    expect(await validarXsd(assinado, 'nfe-inut', 'inutNFe_v4.00.xsd')).toEqual([])
  })

  it('CNPJ alfanumérico entra no Id e passa no XSD', async () => {
    const { xml, id } = buildInutNFe({ ...pedido, cnpj: '12ABC345000135' })
    expect(id.slice(0, 20)).toBe('ID352612ABC345000135')
    const assinado = semDecl(await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password))
    expect(await validarXsd(assinado, 'nfe-inut', 'inutNFe_v4.00.xsd')).toEqual([])
  })

  it('validações: justificativa, ordem e tamanho da faixa', () => {
    expect(errosPedidoInutilizacao({ ...pedido, xJust: 'curta' })[0]).toMatch(/15 a 255/)
    expect(errosPedidoInutilizacao({ ...pedido, nIni: 12, nFin: 10 })[0]).toMatch(/menor que o inicial/)
    expect(errosPedidoInutilizacao({ ...pedido, nIni: 1, nFin: 20_001 })[0]).toMatch(/no máximo 10\.000/)
    expect(errosPedidoInutilizacao(pedido)).toEqual([])
  })

  it('retorno 102 vira procInutNFe; 256 (já inutilizada) e rejeição', () => {
    const ret = (cStat: string) =>
      `<soap:Envelope><soap:Body><nfeResultMsg><retInutNFe versao="4.00"><infInut><tpAmb>2</tpAmb><verAplic>SP</verAplic><cStat>${cStat}</cStat><xMotivo>M</xMotivo><cUF>35</cUF><dhRecbto>2026-12-31T10:00:00-03:00</dhRecbto><nProt>135260000001234</nProt></infInut></retInutNFe></nfeResultMsg></soap:Body></soap:Envelope>`
    const ok = parseRetInutNFe(ret('102'), '<inutNFe/>')
    expect(ok).toMatchObject({ homologada: true, jaInutilizada: false, nProt: '135260000001234' })
    expect(ok.procInutXml).toContain('<procInutNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><inutNFe/><retInutNFe')
    expect(parseRetInutNFe(ret('256'), '<inutNFe/>')).toMatchObject({ homologada: false, jaInutilizada: true, procInutXml: null })
    expect(parseRetInutNFe(ret('241'), '<inutNFe/>')).toMatchObject({ homologada: false, jaInutilizada: false })
  })
})

describe('faixas a inutilizar', () => {
  it('agrupa os números livres em faixas contínuas, descontando notas e inutilizações', () => {
    expect(faixasLivres(12, [1, 2, 5, 9, 12], [{ inicio: 6, fim: 7 }])).toEqual([
      { inicio: 3, fim: 4 },
      { inicio: 8, fim: 8 },
      { inicio: 10, fim: 11 },
    ])
    expect(faixasLivres(3, [1, 2, 3], [])).toEqual([])
    expect(faixasLivres(0, [], [])).toEqual([])
    expect(faixasLivres(5, [], [])).toEqual([{ inicio: 1, fim: 5 }])
  })
})
