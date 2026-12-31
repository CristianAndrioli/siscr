import { xmlEscape } from '../nfe/xmlEscape'
import { LEIAUTE_NFSE } from './buildDpsXml'
import { chaveNfseFormatoValido, normalizarChave, normalizarCnpj, normalizarDocumento } from '../documento'

/**
 * Pedido de Registro de Evento (pedRegEvento) do Sistema Nacional NFS-e, leiaute 1.02.
 *
 * O emitente envia o PEDIDO (pedRegEvento/infPedReg), não o `evento` — esse é o
 * documento que a Sefin devolve. Desde o 1.01 o `nPedRegEvento` saiu do leiaute e do Id:
 *   Id = "PRE" + chNFSe(50) + tpEvento(6)  → 59 caracteres. Desde a NT 009 a chave pode ter letras.
 * A assinatura (XML-DSig enveloped) referencia `#Id` do infPedReg.
 */

export const TP_EVENTO_CANCELAMENTO = '101101'

/** cMotivo do e101101: 1 = erro na emissão, 2 = serviço não prestado, 9 = outros. */
export type CodigoMotivoCancelamentoNfse = 1 | 2 | 9

export function buildPedRegEventoId(chNFSe: string, tpEvento: string): string {
  return `PRE${normalizarChave(chNFSe)}${tpEvento}`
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
  const chave = normalizarChave(input.chNFSe)
  if (!chaveNfseFormatoValido(chave)) {
    throw new Error(`Chave de acesso da NFS-e inválida (${chave.length} posições; esperado 50).`)
  }
  const autor = normalizarDocumento(input.cnpjAutor)
  const doc = /^\d{11}$/.test(autor) ? `<CPFAutor>${autor}</CPFAutor>` : `<CNPJAutor>${normalizarCnpj(autor)}</CNPJAutor>`
  const id = buildPedRegEventoId(chave, TP_EVENTO_CANCELAMENTO)
  const xMotivo = input.xMotivo.trim().replace(/\s+/g, ' ').slice(0, 255)

  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${LEIAUTE_NFSE}">` +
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
  // TSIdDPS 1.02: CNPJ (tpInsc 2) pode ser alfanumérico.
  return xml.match(/<(?:[\w.-]+:)?infDPS\b[^>]*\bId="(DPS[0-9]{7}(?:1[0-9]{14}|2[0-9A-Z]{14})[0-9]{20})"/)?.[1] ?? null
}
