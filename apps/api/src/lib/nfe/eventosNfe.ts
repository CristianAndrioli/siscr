/**
 * NF-e 4.00 — evento de cancelamento (NFeRecepcaoEvento4, tpEvento 110111) e
 * consulta de situação (NFeConsultaProtocolo4 / consSitNFe).
 *
 * Transporte: mesma ponte mTLS da autorização (headers X-Pfx-*).
 */

import type { Env } from '../../index'
import { signXmlEnvelopedWithA1 } from '../nfse/signNfseXml'
import { formatDhEmiSp } from './formatDhEmi'
import { buildProcNfeXml } from './autorizacaoNfe'
import { postSoapViaSefazBridge, type SefazBridgeCert } from './sefazBridgeTransport'
import { onlyDigits, xmlEscape } from './xmlEscape'
import { chaveDfeFormatoValido, normalizarChave, normalizarCnpj, normalizarDocumento } from '../documento'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

/** URLs por UF (expandir junto com URLS_AUTORIZACAO em autorizacaoNfe.ts). */
const URLS_EVENTO: Record<string, { prod: string; hom: string }> = {
  SP: {
    prod: 'https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
    hom: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
  },
}

const URLS_CONSULTA: Record<string, { prod: string; hom: string }> = {
  SP: {
    prod: 'https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
    hom: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
  },
}

function resolveUrl(map: Record<string, { prod: string; hom: string }>, uf: string, tpAmb: 1 | 2, servico: string): string {
  const u = (uf || 'SP').trim().toUpperCase()
  const entry = map[u]
  if (!entry) {
    throw new Error(`UF ${u} ainda não tem URL de ${servico} NF-e mapeada neste sistema.`)
  }
  return tpAmb === 1 ? entry.prod : entry.hom
}

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, 'i'))
  return m ? m[1]!.trim() : null
}

function block(xml: string, name: string): string | null {
  return xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[\\s\\S]*?</(?:[\\w.-]+:)?${name}>`, 'i'))?.[0] ?? null
}

function soap12(wsdl: string, inner: string): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/${wsdl}">${inner}</nfeDadosMsg>` +
    `</soap12:Body>` +
    `</soap12:Envelope>`
  )
}

function stripXmlDecl(xml: string): string {
  return xml.replace(/^﻿?<\?xml[^?]*\?>\s*/i, '').trim()
}

// ─── Cancelamento ────────────────────────────────────────────────────────────

export type CancelamentoNfeResult = {
  /** Evento registrado (135/155) ou já existente (573). */
  cancelada: boolean
  jaCancelada: boolean
  cStat: string
  xMotivo: string
  nProt: string | null
  dhRegEvento: string | null
  /** procEventoNFe (evento assinado + retEvento) quando registrado agora. */
  procEventoXml: string | null
  rawSoap: string
}

export function buildEventoCancelamentoNfe(input: {
  chave: string
  cnpj: string
  tpAmb: 1 | 2
  nProt: string
  xJust: string
  dhEvento: string
  nSeqEvento?: number
}): { xml: string; id: string } {
  const chave = normalizarChave(input.chave)
  if (!chaveDfeFormatoValido(chave)) throw new Error('Chave de acesso NF-e inválida (44 posições).')
  const seq = Math.max(1, Math.min(20, Math.floor(input.nSeqEvento ?? 1)))
  const id = `ID110111${chave}${String(seq).padStart(2, '0')}`
  const doc = normalizarDocumento(input.cnpj)
  const autor = /^\d{11}$/.test(doc) ? `<CPF>${doc}</CPF>` : `<CNPJ>${normalizarCnpj(doc)}</CNPJ>`
  const xJust = input.xJust.trim().replace(/\s+/g, ' ').slice(0, 255)
  const xml =
    `<evento xmlns="${NFE_NS}" versao="1.00">` +
    `<infEvento Id="${id}">` +
    `<cOrgao>${chave.slice(0, 2)}</cOrgao>` +
    `<tpAmb>${input.tpAmb}</tpAmb>` +
    autor +
    `<chNFe>${chave}</chNFe>` +
    `<dhEvento>${xmlEscape(input.dhEvento)}</dhEvento>` +
    `<tpEvento>110111</tpEvento>` +
    `<nSeqEvento>${seq}</nSeqEvento>` +
    `<verEvento>1.00</verEvento>` +
    `<detEvento versao="1.00">` +
    `<descEvento>Cancelamento</descEvento>` +
    `<nProt>${onlyDigits(input.nProt)}</nProt>` +
    `<xJust>${xmlEscape(xJust)}</xJust>` +
    `</detEvento>` +
    `</infEvento>` +
    `</evento>`
  return { xml, id }
}

export function parseRetEnvEvento(soapXml: string, eventoAssinado: string): CancelamentoNfeResult {
  const retEvento = block(soapXml, 'retEvento')
  const infEvento = retEvento ? block(retEvento, 'infEvento') ?? retEvento : ''
  const cStat = (infEvento && tag(infEvento, 'cStat')) || tag(soapXml, 'cStat') || ''
  const xMotivo = (infEvento && tag(infEvento, 'xMotivo')) || tag(soapXml, 'xMotivo') || ''
  if (!cStat) throw new Error('Resposta da SEFAZ ao evento sem cStat — envelope inesperado.')

  const registrado = cStat === '135' || cStat === '136' || cStat === '155'
  const duplicado = cStat === '573'
  let procEventoXml: string | null = null
  if (registrado && retEvento) {
    procEventoXml =
      `<?xml version="1.0" encoding="UTF-8"?>` +
      `<procEventoNFe xmlns="${NFE_NS}" versao="1.00">` +
      stripXmlDecl(eventoAssinado) +
      retEvento +
      `</procEventoNFe>`
  }
  return {
    cancelada: registrado || duplicado,
    jaCancelada: duplicado,
    cStat,
    xMotivo,
    nProt: (infEvento && tag(infEvento, 'nProt')) || null,
    dhRegEvento: (infEvento && tag(infEvento, 'dhRegEvento')) || null,
    procEventoXml,
    rawSoap: soapXml,
  }
}

export async function enviarCancelamentoNfe(
  env: Env,
  tenantId: string,
  params: {
    tpAmb: 1 | 2
    ufEmitente: string
    chave: string
    cnpj: string
    nProt: string
    xJust: string
    cert: SefazBridgeCert
  },
): Promise<CancelamentoNfeResult> {
  const { xml, id } = buildEventoCancelamentoNfe({
    chave: params.chave,
    cnpj: params.cnpj,
    tpAmb: params.tpAmb,
    nProt: params.nProt,
    xJust: params.xJust,
    dhEvento: formatDhEmiSp(),
  })
  const eventoAssinado = stripXmlDecl(
    await signXmlEnvelopedWithA1(xml, id, params.cert.pfxBytes, params.cert.password),
  )
  const idLote = String(Date.now()).slice(-15)
  const envEvento =
    `<envEvento xmlns="${NFE_NS}" versao="1.00">` +
    `<idLote>${idLote}</idLote>` +
    eventoAssinado +
    `</envEvento>`

  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: resolveUrl(URLS_EVENTO, params.ufEmitente, params.tpAmb, 'recepção de evento'),
    soapBody: soap12('NFeRecepcaoEvento4', envEvento),
    cert: params.cert,
    contentType:
      'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento"',
  })
  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(`Falha no evento de cancelamento NF-e: HTTP ${res.status}. ${res.text.slice(0, 240)}`)
  }
  return parseRetEnvEvento(res.text, eventoAssinado)
}

// ─── Consulta de situação ────────────────────────────────────────────────────

export type SituacaoNfe = 'autorizada' | 'cancelada' | 'denegada' | 'nao_consta' | 'outra'

export type ConsultaNfeResult = {
  situacao: SituacaoNfe
  cStat: string
  xMotivo: string
  nProt: string | null
  dhRecbto: string | null
  /** nfeProc montado com o NFe local + protNFe devolvido (quando autorizada). */
  procNfeXml: string | null
  /** procEventoNFe de cancelamento, quando a consulta devolve. */
  procEventoCancelamentoXml: string | null
  nProtCancelamento: string | null
  rawSoap: string
}

export function parseRetConsSitNFe(soapXml: string, xmlAssinadoLocal: string | null): ConsultaNfeResult {
  const ret = block(soapXml, 'retConsSitNFe') ?? soapXml
  const protNFe = block(ret, 'protNFe')
  const infProt = protNFe ? block(protNFe, 'infProt') ?? protNFe : ''
  const cStat = tag(ret, 'cStat') || ''
  const xMotivo = tag(ret, 'xMotivo') || ''
  if (!cStat) throw new Error('Resposta da consulta NF-e sem cStat — envelope inesperado.')

  // procEventoNFe de cancelamento (tpEvento 110111) com retEvento 135/155.
  let procCanc: string | null = null
  let nProtCanc: string | null = null
  const procs = ret.match(/<(?:[\w.-]+:)?procEventoNFe\b[\s\S]*?<\/(?:[\w.-]+:)?procEventoNFe>/gi) ?? []
  for (const p of procs) {
    if (tag(p, 'tpEvento') !== '110111') continue
    const rEv = block(p, 'retEvento') ?? ''
    const st = tag(rEv, 'cStat')
    if (st === '135' || st === '155' || st === '136') {
      procCanc = `<?xml version="1.0" encoding="UTF-8"?>${p}`
      nProtCanc = tag(rEv, 'nProt')
    }
  }

  let situacao: SituacaoNfe = 'outra'
  if (cStat === '101' || cStat === '151' || cStat === '155' || procCanc) situacao = 'cancelada'
  else if (cStat === '100' || cStat === '150') situacao = 'autorizada'
  else if (cStat === '110' || cStat === '301' || cStat === '302' || cStat === '303') situacao = 'denegada'
  else if (cStat === '217') situacao = 'nao_consta'

  let procNfeXml: string | null = null
  if (protNFe && xmlAssinadoLocal && (situacao === 'autorizada' || situacao === 'cancelada')) {
    try {
      procNfeXml = buildProcNfeXml(xmlAssinadoLocal, protNFe)
    } catch {
      procNfeXml = null
    }
  }

  return {
    situacao,
    cStat,
    xMotivo,
    nProt: (infProt && tag(infProt, 'nProt')) || null,
    dhRecbto: (infProt && tag(infProt, 'dhRecbto')) || null,
    procNfeXml,
    procEventoCancelamentoXml: procCanc,
    nProtCancelamento: nProtCanc,
    rawSoap: soapXml,
  }
}

export async function consultarSituacaoNfe(
  env: Env,
  tenantId: string,
  params: {
    tpAmb: 1 | 2
    ufEmitente: string
    chave: string
    /** XML assinado local, para montar o nfeProc quando autorizada. */
    xmlAssinadoLocal: string | null
    cert: SefazBridgeCert
  },
): Promise<ConsultaNfeResult> {
  const chave = normalizarChave(params.chave)
  if (!chaveDfeFormatoValido(chave)) throw new Error('Chave de acesso NF-e inválida (44 posições).')
  const cons =
    `<consSitNFe xmlns="${NFE_NS}" versao="4.00">` +
    `<tpAmb>${params.tpAmb}</tpAmb>` +
    `<xServ>CONSULTAR</xServ>` +
    `<chNFe>${chave}</chNFe>` +
    `</consSitNFe>`
  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: resolveUrl(URLS_CONSULTA, params.ufEmitente, params.tpAmb, 'consulta de protocolo'),
    soapBody: soap12('NFeConsultaProtocolo4', cons),
    cert: params.cert,
    contentType:
      'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeConsultaProtocolo4/nfeConsultaNF"',
  })
  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(`Falha na consulta NF-e: HTTP ${res.status}. ${res.text.slice(0, 240)}`)
  }
  return parseRetConsSitNFe(res.text, params.xmlAssinadoLocal)
}
