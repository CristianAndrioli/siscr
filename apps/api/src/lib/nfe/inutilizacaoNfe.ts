/**
 * NF-e 4.00 — inutilização de numeração (NFeInutilizacao4 / inutNFe).
 *
 * Número da NF-e reservado e não usado (rascunho excluído, nota rejeitada e abandonada, salto de
 * numeração) precisa ser inutilizado na Sefaz até o dia 10 do mês seguinte (Ajuste SINIEF 07/05,
 * cláusula décima quarta). Transporte: a mesma ponte mTLS da autorização.
 */
import type { Env } from '../../index'
import { normalizarCnpj } from '../documento'
import { signXmlEnvelopedWithA1 } from '../nfse/signNfseXml'
import { postSoapViaSefazBridge, type SefazBridgeCert } from './sefazBridgeTransport'
import { cUfFromSigla } from './ufIbge'
import { xmlEscape } from './xmlEscape'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

const URLS_INUTILIZACAO: Record<string, { prod: string; hom: string }> = {
  SP: {
    prod: 'https://nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx',
    hom: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeinutilizacao4.asmx',
  },
}

export const JUSTIFICATIVA_MIN = 15
export const JUSTIFICATIVA_MAX = 255
/** Faixa máxima aceita pela Sefaz num pedido (rejeição 261: faixa > 10.000 números). */
export const FAIXA_MAX = 10_000

export type PedidoInutilizacao = {
  tpAmb: 1 | 2
  ufEmitente: string
  cnpj: string
  /** Ano (2 dígitos) do pedido. */
  ano: string
  mod: 55 | 65
  serie: number
  nIni: number
  nFin: number
  xJust: string
}

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`, 'i'))
  return m ? m[1]!.trim() : null
}

function block(xml: string, name: string): string | null {
  return xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}\\b[\\s\\S]*?</(?:[\\w.-]+:)?${name}>`, 'i'))?.[0] ?? null
}

export function normalizarJustificativa(t: string): string {
  return String(t ?? '').replace(/\s+/g, ' ').trim()
}

/** Erros do pedido antes de ir à Sefaz (vazio = ok). */
export function errosPedidoInutilizacao(p: Pick<PedidoInutilizacao, 'serie' | 'nIni' | 'nFin' | 'xJust' | 'ano'>): string[] {
  const erros: string[] = []
  const j = normalizarJustificativa(p.xJust)
  if (j.length < JUSTIFICATIVA_MIN || j.length > JUSTIFICATIVA_MAX) {
    erros.push(`A justificativa deve ter de ${JUSTIFICATIVA_MIN} a ${JUSTIFICATIVA_MAX} caracteres.`)
  }
  if (!Number.isInteger(p.serie) || p.serie < 0 || p.serie > 999) erros.push('Série inválida (0 a 999).')
  if (!Number.isInteger(p.nIni) || !Number.isInteger(p.nFin) || p.nIni < 1 || p.nFin > 999_999_999) {
    erros.push('Números inválidos (1 a 999.999.999).')
  } else if (p.nFin < p.nIni) {
    erros.push('O número final não pode ser menor que o inicial.')
  } else if (p.nFin - p.nIni + 1 > FAIXA_MAX) {
    erros.push(`Faixa grande demais: no máximo ${FAIXA_MAX.toLocaleString('pt-BR')} números por pedido.`)
  }
  if (!/^\d{2}$/.test(p.ano)) erros.push('Ano inválido (2 dígitos).')
  return erros
}

/** inutNFe sem assinatura. Id = "ID" + cUF + ano + CNPJ + mod + série(3) + nNFIni(9) + nNFFin(9). */
export function buildInutNFe(p: PedidoInutilizacao): { xml: string; id: string } {
  const erros = errosPedidoInutilizacao(p)
  if (erros.length) throw new Error(erros.join(' '))
  const cUF = cUfFromSigla(p.ufEmitente)
  const cnpj = normalizarCnpj(p.cnpj)
  if (cnpj.length !== 14) throw new Error('CNPJ do emitente inválido para a inutilização.')
  const serie3 = String(p.serie).padStart(3, '0')
  const id = `ID${cUF}${p.ano}${cnpj}${p.mod}${serie3}${String(p.nIni).padStart(9, '0')}${String(p.nFin).padStart(9, '0')}`
  const xml =
    `<inutNFe xmlns="${NFE_NS}" versao="4.00">` +
    `<infInut Id="${id}">` +
    `<tpAmb>${p.tpAmb}</tpAmb>` +
    `<xServ>INUTILIZAR</xServ>` +
    `<cUF>${cUF}</cUF>` +
    `<ano>${p.ano}</ano>` +
    `<CNPJ>${cnpj}</CNPJ>` +
    `<mod>${p.mod}</mod>` +
    `<serie>${p.serie}</serie>` +
    `<nNFIni>${p.nIni}</nNFIni>` +
    `<nNFFin>${p.nFin}</nNFFin>` +
    `<xJust>${xmlEscape(normalizarJustificativa(p.xJust))}</xJust>` +
    `</infInut>` +
    `</inutNFe>`
  return { xml, id }
}

export type InutilizacaoResult = {
  /** 102: inutilização homologada. */
  homologada: boolean
  /** 256/563: a faixa já estava inutilizada na Sefaz (o ERP pode registrar). */
  jaInutilizada: boolean
  cStat: string
  xMotivo: string
  nProt: string | null
  dhRecbto: string | null
  /** procInutNFe (pedido assinado + retorno) quando homologada. */
  procInutXml: string | null
  rawSoap: string
}

export function parseRetInutNFe(soapXml: string, inutAssinado: string): InutilizacaoResult {
  const ret = block(soapXml, 'retInutNFe')
  const inf = ret ? block(ret, 'infInut') ?? ret : soapXml
  const cStat = tag(inf, 'cStat') || tag(soapXml, 'cStat') || ''
  const xMotivo = tag(inf, 'xMotivo') || tag(soapXml, 'xMotivo') || ''
  if (!cStat) throw new Error('Resposta da Sefaz à inutilização sem cStat — envelope inesperado.')
  const homologada = cStat === '102'
  return {
    homologada,
    jaInutilizada: cStat === '256' || cStat === '563',
    cStat,
    xMotivo,
    nProt: tag(inf, 'nProt'),
    dhRecbto: tag(inf, 'dhRecbto'),
    procInutXml:
      homologada && ret
        ? `<?xml version="1.0" encoding="UTF-8"?><procInutNFe xmlns="${NFE_NS}" versao="4.00">${inutAssinado}${ret}</procInutNFe>`
        : null,
    rawSoap: soapXml,
  }
}

export async function enviarInutilizacaoNfe(
  env: Env,
  tenantId: string,
  params: PedidoInutilizacao & { cert: SefazBridgeCert },
): Promise<InutilizacaoResult> {
  const { xml, id } = buildInutNFe(params)
  const assinado = (await signXmlEnvelopedWithA1(xml, id, params.cert.pfxBytes, params.cert.password)).replace(/^\uFEFF?<\?xml[^?]*\?>\s*/i, '').trim()
  const uf = (params.ufEmitente || 'SP').trim().toUpperCase()
  const urls = URLS_INUTILIZACAO[uf]
  if (!urls) throw new Error(`UF ${uf} ainda não tem URL de inutilização NF-e mapeada neste sistema.`)
  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: params.tpAmb === 1 ? urls.prod : urls.hom,
    soapBody:
      `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>` +
      `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4">${assinado}</nfeDadosMsg>` +
      `</soap12:Body></soap12:Envelope>`,
    cert: params.cert,
    contentType:
      'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeInutilizacao4/nfeInutilizacaoNF"',
  })
  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(`Falha na inutilização NF-e: HTTP ${res.status}. ${res.text.slice(0, 240)}`)
  }
  return parseRetInutNFe(res.text, assinado)
}

// ─── Faixas a inutilizar ──────────────────────────────────────────────────────

export type Faixa = { inicio: number; fim: number }

/**
 * Buracos na numeração: números de 1 até `ultimoReservado` que nenhuma nota ocupa e que ainda não
 * foram inutilizados, agrupados em faixas contínuas.
 */
export function faixasLivres(ultimoReservado: number, ocupados: Iterable<number>, inutilizadas: Faixa[]): Faixa[] {
  const usado = new Set<number>()
  for (const n of ocupados) if (n >= 1 && n <= ultimoReservado) usado.add(n)
  for (const f of inutilizadas) for (let n = Math.max(1, f.inicio); n <= Math.min(f.fim, ultimoReservado); n++) usado.add(n)
  const faixas: Faixa[] = []
  let ini = 0
  for (let n = 1; n <= ultimoReservado + 1; n++) {
    const livre = n <= ultimoReservado && !usado.has(n)
    if (livre && !ini) ini = n
    if (!livre && ini) {
      faixas.push({ inicio: ini, fim: n - 1 })
      ini = 0
    }
  }
  return faixas
}
