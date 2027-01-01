/**
 * Cliente do webservice NFeDistribuicaoDFe (Ambiente Nacional da NF-e), NT 2014.002 v1.40.
 *
 * Permite baixar os documentos fiscais emitidos contra o CNPJ da empresa
 * (resumos resNFe, XMLs completos procNFe e eventos), de forma incremental
 * por NSU (distNSU), ou uma NF-e pontual pela chave (consChNFe). Serviço público e gratuito.
 *
 * TRANSPORTE / mTLS: os webservices da SEFAZ exigem TLS mútuo com o
 * certificado A1 do interessado. O fetch do Cloudflare Workers não anexa
 * certificado de cliente por requisição, então o envelope SOAP vai pela ponte mTLS
 * (Conexão "sefaz-dfe" do tenant ou a ponte global). Ver doc/integracoes-contabilidade.md §2.3.
 */

import type { Env } from '../../index'
import { decryptA1Bundle } from '../certBlob'
import { postSoapViaSefazBridge, type SefazBridgeCert } from '../nfe/sefazBridgeTransport'

import { DFE_CONEXAO_NOME } from './constants'
import { normalizarChave, normalizarCnpj } from '../documento'
export { DFE_CONEXAO_NOME }

const URL_PRODUCAO = 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx'
const URL_HOMOLOGACAO = 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx'
const ACTION =
  'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"'

// ─── Tipos ───────────────────────────────────────────────────────────────────

export interface DistDfeParams {
  /** 1 = produção, 2 = homologação */
  tpAmb: 1 | 2
  /** Código IBGE da UF do autor (ex: 41 = PR) */
  cUfAutor: number
  /** CNPJ do interessado (somente dígitos) */
  cnpj: string
  /** Último NSU já processado (o serviço devolve a partir do seguinte). */
  ultNsu?: string
  /** Consulta pontual de uma NF-e pela chave (consChNFe), no lugar do distNSU. */
  chave?: string
}

export interface DfeDocZip {
  nsu: string
  schema: string
  /** XML já descompactado (gunzip do docZip) */
  xml: string
}

export interface DistDfeResult {
  cStat: string
  xMotivo: string
  ultNsu: string
  maxNsu: string
  /** 138 = documentos localizados; 137 = nenhum documento */
  documentos: DfeDocZip[]
}

/** Metadados extraídos de um resNFe, procNFe ou evento para exibição e consolidação por chave. */
export interface DfeDocMeta {
  tipo: 'resumo' | 'nfe_completa' | 'evento'
  chaveAcesso: string | null
  emitenteCnpj: string | null
  emitenteNome: string | null
  valorTotal: number | null
  dhEmissao: string | null
  emitenteIe?: string | null
  /** tpNF: 0 entrada, 1 saída (do emitente). */
  tipoNf?: string | null
  dhAutorizacao?: string | null
  protocolo?: string | null
  /** cSitNFe do resumo: 1 autorizada, 2 denegada, 3 cancelada. */
  situacao?: 'autorizada' | 'denegada' | 'cancelada' | null
  /** Evento: código (110111 cancelamento, 2102xx manifestação…), sequência e autor. */
  tpEvento?: string | null
  nSeqEvento?: number | null
  autorCnpj?: string | null
}

// ─── Montagem do envelope ────────────────────────────────────────────────────

function pad15(nsu: string): string {
  return nsu.replace(/\D/g, '').padStart(15, '0')
}

export function buildDistDfeInt(p: DistDfeParams): string {
  const consulta = p.chave
    ? `<consChNFe><chNFe>${normalizarChave(p.chave)}</chNFe></consChNFe>`
    : `<distNSU><ultNSU>${pad15(p.ultNsu ?? '0')}</ultNSU></distNSU>`
  return (
    `<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01">` +
    `<tpAmb>${p.tpAmb}</tpAmb>` +
    `<cUFAutor>${p.cUfAutor}</cUFAutor>` +
    `<CNPJ>${normalizarCnpj(p.cnpj)}</CNPJ>` +
    consulta +
    `</distDFeInt>`
  )
}

export function buildDistDfeSoapEnvelope(p: DistDfeParams): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope">` +
    `<soap12:Body>` +
    `<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe">` +
    `<nfeDadosMsg>${buildDistDfeInt(p)}</nfeDadosMsg>` +
    `</nfeDistDFeInteresse>` +
    `</soap12:Body>` +
    `</soap12:Envelope>`
  )
}

// ─── Parse da resposta ───────────────────────────────────────────────────────

/** Conteúdo do primeiro elemento `name` (com ou sem prefixo; não confunde CNPJ com CNPJDest). */
function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`))
  return m ? m[1]!.trim() : null
}

function bloco(xml: string, name: string): string {
  return xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>[\\s\\S]*?</(?:[\\w.-]+:)?${name}>`))?.[0] ?? ''
}

async function gunzipBase64(b64: string): Promise<string> {
  const bytes = Uint8Array.from(atob(b64.replace(/\s/g, '')), (ch) => ch.charCodeAt(0))
  const ds = new DecompressionStream('gzip')
  const stream = new Blob([bytes]).stream().pipeThrough(ds)
  return new Response(stream).text()
}

export async function parseRetDistDfe(soapXml: string): Promise<DistDfeResult> {
  const ret = bloco(soapXml, 'retDistDFeInt') || soapXml
  const cStat = tag(ret, 'cStat')
  const xMotivo = tag(ret, 'xMotivo')
  if (!cStat) {
    throw new Error('Resposta da SEFAZ sem cStat — envelope inesperado.')
  }

  const documentos: DfeDocZip[] = []
  const re = /<(?:[\w.-]+:)?docZip\s+([^>]*)>([\s\S]*?)<\/(?:[\w.-]+:)?docZip>/g
  let m: RegExpExecArray | null
  while ((m = re.exec(ret)) !== null) {
    const attrs = m[1]!
    const nsu = attrs.match(/NSU="(\d+)"/)?.[1] ?? ''
    const schema = attrs.match(/schema="([^"]+)"/)?.[1] ?? ''
    const xml = await gunzipBase64(m[2]!)
    documentos.push({ nsu, schema, xml })
  }

  return {
    cStat,
    xMotivo: xMotivo ?? '',
    ultNsu: tag(ret, 'ultNSU') ?? '0',
    maxNsu: tag(ret, 'maxNSU') ?? '0',
    documentos,
  }
}

const SITUACAO: Record<string, DfeDocMeta['situacao']> = { '1': 'autorizada', '2': 'denegada', '3': 'cancelada' }

function numero(v: string | null): number | null {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Extrai metadados de exibição de um documento distribuído. */
export function extractDocMeta(schema: string, xml: string): DfeDocMeta {
  const isEvento = /evento/i.test(schema)
  const isProc = /^procNFe/i.test(schema)

  if (isEvento) {
    // resEvento (resumo) ou procEventoNFe (evento completo + retEvento)
    const inf = bloco(xml, 'infEvento') || xml
    const seq = tag(inf, 'nSeqEvento')
    const ret = bloco(xml, 'retEvento')
    return {
      tipo: 'evento',
      chaveAcesso: tag(inf, 'chNFe'),
      emitenteCnpj: tag(inf, 'CNPJ'),
      emitenteNome: tag(xml, 'xNome'),
      valorTotal: null,
      dhEmissao: tag(inf, 'dhEvento'),
      tpEvento: tag(inf, 'tpEvento'),
      nSeqEvento: seq ? Number(seq) : null,
      autorCnpj: tag(inf, 'CNPJ'),
      protocolo: tag(ret || xml, 'nProt'),
      dhAutorizacao: tag(ret, 'dhRegEvento') ?? tag(xml, 'dhRecbto'),
    }
  }

  if (isProc) {
    // procNFe: XML completo — chave no atributo Id da infNFe, emit dentro de <emit>
    const chave = xml.match(/Id="NFe([0-9A-Z]{44})"/)?.[1] ?? tag(xml, 'chNFe')
    const emit = bloco(xml, 'emit')
    const ide = bloco(xml, 'ide')
    const prot = bloco(xml, 'infProt')
    const cStat = tag(prot, 'cStat')
    return {
      tipo: 'nfe_completa',
      chaveAcesso: chave,
      emitenteCnpj: tag(emit, 'CNPJ'),
      emitenteNome: tag(emit, 'xNome'),
      emitenteIe: tag(emit, 'IE'),
      valorTotal: numero(tag(bloco(xml, 'ICMSTot'), 'vNF') ?? tag(xml, 'vNF')),
      dhEmissao: tag(ide, 'dhEmi'),
      tipoNf: tag(ide, 'tpNF'),
      dhAutorizacao: tag(prot, 'dhRecbto'),
      protocolo: tag(prot, 'nProt'),
      situacao: cStat === '110' || cStat === '301' || cStat === '302' ? 'denegada' : 'autorizada',
    }
  }

  // resNFe: resumo
  return {
    tipo: 'resumo',
    chaveAcesso: tag(xml, 'chNFe'),
    emitenteCnpj: tag(xml, 'CNPJ') ?? tag(xml, 'CPF'),
    emitenteNome: tag(xml, 'xNome'),
    emitenteIe: tag(xml, 'IE'),
    valorTotal: numero(tag(xml, 'vNF')),
    dhEmissao: tag(xml, 'dhEmi'),
    tipoNf: tag(xml, 'tpNF'),
    dhAutorizacao: tag(xml, 'dhRecbto'),
    protocolo: tag(xml, 'nProt'),
    situacao: SITUACAO[tag(xml, 'cSitNFe') ?? ''] ?? null,
  }
}

// ─── Certificado e consulta ──────────────────────────────────────────────────

/** A1 da empresa (escopo do cofre = id da empresa). */
export async function certificadoDaEmpresa(
  env: Env,
  tenantId: string,
  empresaId: string,
  a1ObjectKey: string,
): Promise<SefazBridgeCert> {
  if (!env.CERT_BLOB_SECRET?.trim()) {
    throw new Error('CERT_BLOB_SECRET não configurado — impossível ler o certificado A1.')
  }
  if (!env.R2_STORAGE) {
    throw new Error('R2_STORAGE não configurado — impossível ler o certificado A1.')
  }
  const certObj = await env.R2_STORAGE.get(a1ObjectKey)
  if (!certObj) {
    throw new Error('Arquivo do certificado A1 não encontrado no armazenamento.')
  }
  const bundle = await decryptA1Bundle(env.CERT_BLOB_SECRET, tenantId, empresaId, await certObj.arrayBuffer())
  return { pfxBytes: bundle.pfxBytes, password: bundle.password }
}

export async function consultarDistribuicaoDfe(
  env: Env,
  tenantId: string,
  params: DistDfeParams & ({ cert: SefazBridgeCert } | { certScopeKey: string; a1ObjectKey: string }),
): Promise<DistDfeResult> {
  const cert = 'cert' in params ? params.cert : await certificadoDaEmpresa(env, tenantId, params.certScopeKey, params.a1ObjectKey)
  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: params.tpAmb === 1 ? URL_PRODUCAO : URL_HOMOLOGACAO,
    soapBody: buildDistDfeSoapEnvelope(params),
    cert,
    contentType: ACTION,
  })

  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(
      `Falha na consulta DFe: ponte "${DFE_CONEXAO_NOME}" respondeu HTTP ${res.status}. ${res.text.slice(0, 200)}`,
    )
  }

  return parseRetDistDfe(res.text)
}
