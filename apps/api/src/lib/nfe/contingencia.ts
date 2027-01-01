/**
 * Contingência da NF-e pelo SVC — Sefaz Virtual de Contingência (NT 2013.007; URLs do Portal da NF-e).
 *
 * Quando a Sefaz da UF fica fora do ar e ela própria ativa o SVC, a NF-e é emitida com tpEmis 6 (SVC-AN)
 * ou 7 (SVC-RS), dhCont e xJust, e autorizada pelo SVC — que depois repassa a nota à Sefaz da UF. O
 * DANFE é o comum e nada precisa ser reenviado. Se o SVC não estiver ativo para a UF, a Sefaz devolve
 * 114 ("SVC desabilitada pela SEFAZ Origem").
 *
 * No SVC há autorização, consulta de protocolo, status do serviço e cancelamento. Carta de correção e
 * inutilização vão para a Sefaz da UF, depois do retorno.
 */

import type { Env } from '../../index'
import { postSoapViaSefazBridge, type SefazBridgeCert } from './sefazBridgeTransport'
import { cUfFromSigla } from './ufIbge'

export type TpEmis = 1 | 6 | 7

/** UFs atendidas pelo SVC-RS; as demais usam o SVC-AN. */
const UFS_SVC_RS = new Set(['AM', 'BA', 'GO', 'MA', 'MS', 'MT', 'PE', 'PR'])

export function tpEmisSvc(uf: string): 6 | 7 {
  return UFS_SVC_RS.has(uf.trim().toUpperCase()) ? 7 : 6
}

export function nomeServidor(tpEmis: number): string {
  return tpEmis === 6 ? 'SVC-AN' : tpEmis === 7 ? 'SVC-RS' : 'Sefaz da UF'
}

export const ehSvc = (tpEmis: number | null | undefined): tpEmis is 6 | 7 => tpEmis === 6 || tpEmis === 7

/** tpEmis da chave de acesso (posição 35). */
export function tpEmisDaChave(chave: string | null | undefined): number {
  const d = String(chave ?? '').replace(/\D/g, '')
  return d.length === 44 ? Number(d[34]) : 1
}

export type ServicoNfe = 'autorizacao' | 'consulta' | 'evento' | 'status'

const SVC_AN = {
  prod: 'https://www.sefazvirtual.fazenda.gov.br',
  hom: 'https://hom.sefazvirtual.fazenda.gov.br',
}
const SVC_RS = {
  prod: 'https://nfe.svrs.rs.gov.br/ws',
  hom: 'https://nfe-homologacao.svrs.rs.gov.br/ws',
}
const CAMINHO_SVC: Record<6 | 7, Record<ServicoNfe, string>> = {
  6: {
    autorizacao: '/NFeAutorizacao4/NFeAutorizacao4.asmx',
    consulta: '/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
    evento: '/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    status: '/NFeStatusServico4/NFeStatusServico4.asmx',
  },
  7: {
    autorizacao: '/NfeAutorizacao/NFeAutorizacao4.asmx',
    consulta: '/NfeConsulta/NfeConsulta4.asmx',
    evento: '/recepcaoevento/recepcaoevento4.asmx',
    status: '/NfeStatusServico/NfeStatusServico4.asmx',
  },
}

export function urlSvc(tpEmis: 6 | 7, servico: ServicoNfe, tpAmb: 1 | 2): string {
  const host = tpEmis === 6 ? SVC_AN : SVC_RS
  return (tpAmb === 1 ? host.prod : host.hom) + CAMINHO_SVC[tpEmis][servico]
}

/** Status do serviço na Sefaz da UF (expandir junto com os demais mapas por UF). */
const URLS_STATUS_UF: Record<string, { prod: string; hom: string }> = {
  SP: {
    prod: 'https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
    hom: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
  },
}

// ─── Justificativa (xJust) ───────────────────────────────────────────────────

export const JUST_CONTINGENCIA_MIN = 15
export const JUST_CONTINGENCIA_MAX = 256

export function normalizarJustificativaContingencia(t: string | null | undefined): string {
  return String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function errosJustificativaContingencia(t: string | null | undefined): string[] {
  const j = normalizarJustificativaContingencia(t)
  if (j.length < JUST_CONTINGENCIA_MIN) return [`Explique o motivo da contingência com ao menos ${JUST_CONTINGENCIA_MIN} caracteres (ex.: "Sefaz SP fora do ar desde as 10h").`]
  if (j.length > JUST_CONTINGENCIA_MAX) return [`O motivo da contingência tem no máximo ${JUST_CONTINGENCIA_MAX} caracteres.`]
  return []
}

// ─── Status do serviço (NFeStatusServico4) ───────────────────────────────────

export type StatusServicoNfe = {
  cStat: string
  xMotivo: string
  /** 107: serviço em operação. */
  emOperacao: boolean
  /** Tempo médio de resposta (s), quando informado. */
  tMed: string | null
  /** Previsão de retorno (108/109), quando informada. */
  dhRetorno: string | null
  xObs: string | null
  servidor: string
}

const NS = 'http://www.portalfiscal.inf.br/nfe'

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, 'i'))
  return m ? m[1]!.trim() : null
}

export function buildConsStatServ(p: { tpAmb: 1 | 2; uf: string }): string {
  return `<consStatServ xmlns="${NS}" versao="4.00"><tpAmb>${p.tpAmb}</tpAmb><cUF>${cUfFromSigla(p.uf)}</cUF><xServ>STATUS</xServ></consStatServ>`
}

export function parseRetConsStatServ(soap: string, servidor: string): StatusServicoNfe {
  const cStat = tag(soap, 'cStat') ?? ''
  if (!cStat) throw new Error('Resposta do status do serviço sem cStat — envelope inesperado.')
  return {
    cStat,
    xMotivo: tag(soap, 'xMotivo') ?? '',
    emOperacao: cStat === '107',
    tMed: tag(soap, 'tMed'),
    dhRetorno: tag(soap, 'dhRetorno'),
    xObs: tag(soap, 'xObs'),
    servidor,
  }
}

export function urlStatusServico(uf: string, tpAmb: 1 | 2, tpEmis: TpEmis): string {
  if (ehSvc(tpEmis)) return urlSvc(tpEmis, 'status', tpAmb)
  const u = uf.trim().toUpperCase()
  const e = URLS_STATUS_UF[u]
  if (!e) throw new Error(`UF ${u} ainda não tem URL de status do serviço NF-e mapeada neste sistema.`)
  return tpAmb === 1 ? e.prod : e.hom
}

/** Consulta o status do serviço de autorização da Sefaz da UF (tpEmis 1) ou do SVC (6/7). */
export async function consultarStatusServicoNfe(
  env: Env,
  tenantId: string,
  p: { tpAmb: 1 | 2; uf: string; tpEmis: TpEmis; cert: SefazBridgeCert },
): Promise<StatusServicoNfe> {
  const inner = buildConsStatServ(p)
  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: urlStatusServico(p.uf, p.tpAmb, p.tpEmis),
    soapBody:
      `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>` +
      `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4">${inner}</nfeDadosMsg>` +
      `</soap12:Body></soap12:Envelope>`,
    cert: p.cert,
    contentType:
      'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF"',
  })
  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(`Falha na consulta do status do serviço: HTTP ${res.status}. ${res.text.slice(0, 240)}`)
  }
  return parseRetConsStatServ(res.text, nomeServidor(p.tpEmis))
}

/** Mensagem para rejeições típicas do SVC. */
export function explicarRejeicaoSvc(cStat: string): string | null {
  if (cStat === '114') return 'O SVC não está ativo para a sua UF: a Sefaz ainda não liberou a contingência. Tente a emissão normal ou aguarde.'
  if (cStat === '113') return 'O SVC está sendo desativado para a sua UF: a Sefaz voltou. Desative a contingência e emita normalmente.'
  return null
}
