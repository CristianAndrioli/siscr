import { onlyDigits, xmlEscape } from '../nfe/xmlEscape'

/**
 * Pedido de Registro de Evento (pedRegEvento) do Sistema Nacional NFS-e, leiaute 1.01.
 *
 * O emitente envia o PEDIDO (pedRegEvento/infPedReg), não o `evento` — esse é o
 * documento que a Sefin devolve. No 1.01 o `nPedRegEvento` saiu do leiaute e do Id:
 *   Id = "PRE" + chNFSe(50) + tpEvento(6)  → 59 caracteres (pattern PRE[0-9]{56}).
 * A assinatura (XML-DSig enveloped) referencia `#Id` do infPedReg.
 */

export const TP_EVENTO_CANCELAMENTO = '101101'

/** cMotivo do e101101: 1 = erro na emissão, 2 = serviço não prestado, 9 = outros. */
export type CodigoMotivoCancelamentoNfse = 1 | 2 | 9

export function buildPedRegEventoId(chNFSe: string, tpEvento: string): string {
  return `PRE${onlyDigits(chNFSe)}${tpEvento}`
}

export function buildPedRegEventoCancelamento(input: {
  tpAmb: 1 | 2
  /** dhEvento no formato AAAA-MM-DDThh:mm:ss-03:00 */
  dhEvento: string
  cnpjAutor: string
  chNFSe: string
  cMotivo: CodigoMotivoCancelamentoNfse
  xMotivo: string
}): { xml: string; id: string } {
  const chave = onlyDigits(input.chNFSe)
  if (chave.length !== 50) {
    throw new Error(`Chave de acesso da NFS-e inválida (${chave.length} dígitos; esperado 50).`)
  }
  const cnpj = onlyDigits(input.cnpjAutor)
  const doc = cnpj.length === 11 ? `<CPFAutor>${cnpj}</CPFAutor>` : `<CNPJAutor>${cnpj.padStart(14, '0')}</CNPJAutor>`
  const id = buildPedRegEventoId(chave, TP_EVENTO_CANCELAMENTO)
  const xMotivo = input.xMotivo.trim().replace(/\s+/g, ' ').slice(0, 255)

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">` +
    `<infPedReg Id="${id}">` +
    `<tpAmb>${input.tpAmb}</tpAmb>` +
    `<verAplic>SISCR1.0</verAplic>` +
    `<dhEvento>${xmlEscape(input.dhEvento)}</dhEvento>` +
    doc +
    `<chNFSe>${chave}</chNFSe>` +
    `<e${TP_EVENTO_CANCELAMENTO}>` +
    `<xDesc>Cancelamento de NFS-e</xDesc>` +
    `<cMotivo>${input.cMotivo}</cMotivo>` +
    `<xMotivo>${xmlEscape(xMotivo)}</xMotivo>` +
    `</e${TP_EVENTO_CANCELAMENTO}>` +
    `</infPedReg>` +
    `</pedRegEvento>`

  return { xml, id }
}

/** Extrai o Id do infDPS (DPS + cMun + tpInsc + inscrição + série + nDPS) do XML da DPS. */
export function extractDpsId(xml: string): string | null {
  return xml.match(/<(?:[\w.-]+:)?infDPS\b[^>]*\bId="(DPS\d{42})"/)?.[1] ?? null
}
