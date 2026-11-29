import { describe, expect, it } from 'vitest'
import {
  buildEventoCancelamentoNfe,
  parseRetConsSitNFe,
  parseRetEnvEvento,
} from '../../../src/lib/nfe/eventosNfe'

const CHAVE = '35261114605209000193550010000000121000000123'

const retEnvEvento = (cStatEvento: string, nProt = '135260000999') =>
  `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>` +
  `<nfeResultMsg><retEnvEvento versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb>` +
  `<cStat>128</cStat><xMotivo>Lote de Evento Processado</xMotivo>` +
  `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><cStat>${cStatEvento}</cStat>` +
  `<xMotivo>Motivo ${cStatEvento}</xMotivo><nProt>${nProt}</nProt>` +
  `<dhRegEvento>2026-11-29T10:00:01-03:00</dhRegEvento></infEvento></retEvento>` +
  `</retEnvEvento></nfeResultMsg></soap:Body></soap:Envelope>`

describe('buildEventoCancelamentoNfe (110111)', () => {
  const ev = buildEventoCancelamentoNfe({
    chave: CHAVE,
    cnpj: '14605209000193',
    tpAmb: 2,
    nProt: '135260000000001',
    xJust: 'Erro no destinatário <teste>',
    dhEvento: '2026-11-29T10:00:00-03:00',
  })

  it('Id = "ID" + 110111 + chave(44) + nSeqEvento(2) = 54 caracteres', () => {
    expect(ev.id).toBe(`ID110111${CHAVE}01`)
    expect(ev.id).toHaveLength(54)
  })

  it('cOrgao vem da UF da chave e o detEvento leva protocolo e justificativa', () => {
    expect(ev.xml).toContain('<cOrgao>35</cOrgao>')
    expect(ev.xml).toContain('<descEvento>Cancelamento</descEvento>')
    expect(ev.xml).toContain('<nProt>135260000000001</nProt>')
    expect(ev.xml).toContain('<xJust>Erro no destinatário &lt;teste&gt;</xJust>')
  })

  it('rejeita chave inválida', () => {
    expect(() =>
      buildEventoCancelamentoNfe({ chave: '123', cnpj: '1', tpAmb: 2, nProt: '1', xJust: 'x', dhEvento: 'x' }),
    ).toThrow(/44/)
  })
})

describe('parseRetEnvEvento', () => {
  it('135 = evento registrado: cancelada, com protocolo e procEventoNFe', () => {
    const r = parseRetEnvEvento(retEnvEvento('135'), '<evento>assinado</evento>')
    expect(r).toMatchObject({ cancelada: true, jaCancelada: false, cStat: '135', nProt: '135260000999' })
    expect(r.procEventoXml).toContain('<procEventoNFe')
    expect(r.procEventoXml).toContain('<evento>assinado</evento>')
  })

  it('155 = cancelamento homologado fora de prazo também cancela', () => {
    expect(parseRetEnvEvento(retEnvEvento('155'), '<evento/>').cancelada).toBe(true)
  })

  it('573 = duplicidade: já estava cancelada (sem novo procEvento)', () => {
    const r = parseRetEnvEvento(retEnvEvento('573'), '<evento/>')
    expect(r).toMatchObject({ cancelada: true, jaCancelada: true })
    expect(r.procEventoXml).toBeNull()
  })

  it('501 (prazo) e outros: não cancela, usa o cStat do evento e não o do lote (128)', () => {
    const r = parseRetEnvEvento(retEnvEvento('501'), '<evento/>')
    expect(r).toMatchObject({ cancelada: false, cStat: '501', xMotivo: 'Motivo 501' })
  })

  it('envelope sem cStat é erro', () => {
    expect(() => parseRetEnvEvento('<html>erro</html>', '<evento/>')).toThrow(/cStat/)
  })
})

describe('parseRetConsSitNFe', () => {
  const NFE_LOCAL = '<?xml version="1.0"?><NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe1"/></NFe>'
  const prot = `<protNFe versao="4.00"><infProt><cStat>100</cStat><nProt>1352600001</nProt><dhRecbto>2026-11-29T09:00:00-03:00</dhRecbto></infProt></protNFe>`

  it('100 = autorizada: devolve protocolo e monta o nfeProc com o XML local', () => {
    const r = parseRetConsSitNFe(`<retConsSitNFe><cStat>100</cStat><xMotivo>Autorizado</xMotivo>${prot}</retConsSitNFe>`, NFE_LOCAL)
    expect(r).toMatchObject({ situacao: 'autorizada', nProt: '1352600001', dhRecbto: '2026-11-29T09:00:00-03:00' })
    expect(r.procNfeXml).toContain('<nfeProc')
    expect(r.procNfeXml).toContain('<infNFe Id="NFe1"/>')
  })

  it('101 = cancelada, com protocolo do evento 110111', () => {
    const r = parseRetConsSitNFe(
      `<retConsSitNFe><cStat>101</cStat><xMotivo>Cancelamento homologado</xMotivo>${prot}` +
        `<procEventoNFe versao="1.00"><evento><infEvento><tpEvento>110111</tpEvento></infEvento></evento>` +
        `<retEvento><infEvento><cStat>135</cStat><nProt>1352600002</nProt></infEvento></retEvento></procEventoNFe>` +
        `</retConsSitNFe>`,
      null,
    )
    expect(r).toMatchObject({ situacao: 'cancelada', nProtCancelamento: '1352600002' })
    expect(r.procEventoCancelamentoXml).toContain('<procEventoNFe')
  })

  it('ignora eventos que não são de cancelamento (ex.: CC-e 110110)', () => {
    const r = parseRetConsSitNFe(
      `<retConsSitNFe><cStat>100</cStat><xMotivo>Autorizado</xMotivo>${prot}` +
        `<procEventoNFe><evento><infEvento><tpEvento>110110</tpEvento></infEvento></evento>` +
        `<retEvento><infEvento><cStat>135</cStat></infEvento></retEvento></procEventoNFe></retConsSitNFe>`,
      null,
    )
    expect(r.situacao).toBe('autorizada')
    expect(r.procEventoCancelamentoXml).toBeNull()
  })

  it.each([
    ['217', 'nao_consta'],
    ['110', 'denegada'],
    ['302', 'denegada'],
    ['999', 'outra'],
  ])('cStat %s → %s', (cStat, situacao) => {
    expect(parseRetConsSitNFe(`<retConsSitNFe><cStat>${cStat}</cStat><xMotivo>x</xMotivo></retConsSitNFe>`, null).situacao).toBe(situacao)
  })
})
