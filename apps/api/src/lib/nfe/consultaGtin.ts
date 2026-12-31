/**
 * Consulta ao Cadastro Centralizado de GTIN (CCG), NT 2022.001 — serviço ccgConsGTIN do SVRS.
 *
 * Devolve a descrição, o NCM e o(s) CEST que o dono da marca cadastrou na GS1 para o código de barras.
 * Exige mTLS com certificado de contribuinte emitente de NF-e/NFC-e (vai pela ponte, com o A1 da empresa).
 * Só existe em produção; o resultado fica em cache no KV (é cadastro público e muda pouco).
 */
import type { Env } from '../../index'
import { decryptA1Bundle } from '../certBlob'
import { gtinValido, normalizarGtin } from '../documento'
import { postSoapViaSefazBridge, type SefazBridgeCert } from './sefazBridgeTransport'

export const URL_CCG_CONS_GTIN = 'https://dfe-servico.svrs.rs.gov.br/ws/ccgConsGTIN/ccgConsGTIN.asmx'
const NS_NFE = 'http://www.portalfiscal.inf.br/nfe'
const NS_WSDL = 'http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin'
const CACHE_TTL_S = 30 * 24 * 3600

export type ResultadoGtin = {
  cStat: string
  xMotivo: string
  encontrado: boolean
  gtin: string
  tpGTIN: string | null
  descricao: string | null
  ncm: string | null
  cest: string[]
  /** Veio do cache (não consultou a SEFAZ agora). */
  cache?: boolean
}

/** cStat de sucesso e os que ainda trazem os dados do CCG (NCM não cadastrado/inválido). */
const COM_DADOS = new Set(['9490', '9497', '9498'])

export function montarConsGtin(gtin: string): string {
  return `<consGTIN versao="1.00" xmlns="${NS_NFE}"><GTIN>${normalizarGtin(gtin)}</GTIN></consGTIN>`
}

/**
 * Envelope SOAP 1.2. `embrulhado` = corpo dentro do elemento da operação (document/literal wrapped),
 * formato que alguns .asmx do SVRS exigem: <ccgConsGTIN><nfeDadosMsg>…</nfeDadosMsg></ccgConsGTIN>.
 */
export function envelopeConsGtin(gtin: string, ns: string = NS_WSDL, embrulhado = false): string {
  const msg = `<nfeDadosMsg${embrulhado ? '' : ` xmlns="${ns}"`}>${montarConsGtin(gtin)}</nfeDadosMsg>`
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>` +
    (embrulhado ? `<ccgConsGTIN xmlns="${ns}">${msg}</ccgConsGTIN>` : msg) +
    `</soap12:Body></soap12:Envelope>`
  )
}

/** Namespace que a própria resposta declara no elemento ccgConsGTINResponse (se houver). */
export function namespaceDaResposta(xml: string): string | null {
  return xml.match(/<(?:[\w.-]+:)?ccgConsGTINResponse\b[^>]*\bxmlns(?::[\w.-]+)?="([^"]+)"/i)?.[1] ?? null
}

/** Conteúdo do Body (sem o envelope), resumido para mensagem de erro. */
export function resumoResposta(xml: string): string {
  const corpo = xml.match(/<(?:[\w.-]+:)?Body\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?Body>/i)?.[1] ?? xml
  return decodificar(corpo).replace(/\s+/g, ' ').trim().slice(0, 300)
}

function tag(xml: string, nome: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${nome}\\b[^>]*>([\\s\\S]*?)</(?:[\\w.-]+:)?${nome}>`, 'i'))
  return m ? decodificar(m[1]!.trim()) : null
}

function decodificar(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
}

/**
 * O SVRS devolve o retConsGTIN como texto dentro do ccgConsGTINResult (escapado: "&lt;cStat&gt;")
 * ou em CDATA. Desfaz isso para ler as tags normalmente.
 */
export function desembrulharRetorno(xml: string): string {
  if (/<(?:[\w.-]+:)?retConsGTIN\b/i.test(xml)) return xml
  const cdata = xml.match(/<!\[CDATA\[([\s\S]*?)\]\]>/)?.[1]
  if (cdata && /retConsGTIN/i.test(cdata)) return cdata
  if (/&lt;(?:[\w.-]+:)?retConsGTIN\b/i.test(xml)) return decodificar(xml)
  return xml
}

export function parseRetConsGtin(xmlBruto: string, gtinConsultado: string): ResultadoGtin {
  const xml = desembrulharRetorno(xmlBruto)
  const ret = xml.match(/<(?:[\w.-]+:)?retConsGTIN\b[\s\S]*?<\/(?:[\w.-]+:)?retConsGTIN>/i)?.[0] ?? xml
  const cStat = tag(ret, 'cStat') ?? ''
  const cest = [...ret.matchAll(/<(?:[\w.-]+:)?CEST>\s*(\d{7})\s*<\//gi)].map((m) => m[1]!)
  const ncm = tag(ret, 'NCM')
  return {
    cStat,
    xMotivo: tag(ret, 'xMotivo') ?? (cStat ? '' : 'Resposta sem retConsGTIN.'),
    encontrado: COM_DADOS.has(cStat),
    gtin: tag(ret, 'GTIN') ?? normalizarGtin(gtinConsultado),
    tpGTIN: tag(ret, 'tpGTIN'),
    descricao: tag(ret, 'xProd'),
    ncm: ncm && /^\d{8}$/.test(ncm) ? ncm : null,
    cest,
  }
}

/** A1 da empresa informada, ou da primeira empresa ativa do tenant que tenha certificado. */
export async function carregarCertA1Empresa(
  env: Env,
  tenantId: string,
  empresaId?: string | null,
): Promise<SefazBridgeCert> {
  if (!env.CERT_BLOB_SECRET?.trim()) throw new Error('CERT_BLOB_SECRET não configurado — impossível usar o certificado A1.')
  const emp = await env.DB_SHARED.prepare(
    `SELECT id, a1_r2_object_key FROM empresas
     WHERE tenant_id = ? AND a1_r2_object_key IS NOT NULL AND COALESCE(ativo, 1) = 1 ${empresaId ? 'AND id = ?' : ''}
     ORDER BY created_at LIMIT 1`,
  )
    .bind(...(empresaId ? [tenantId, empresaId] : [tenantId]))
    .first<{ id: string; a1_r2_object_key: string }>()
  if (!emp) throw new Error('Envie o certificado A1 da empresa (Configurações → Empresa) para consultar o GTIN na SEFAZ.')
  if (!env.R2_STORAGE) throw new Error('R2_STORAGE não configurado.')
  const obj = await env.R2_STORAGE.get(emp.a1_r2_object_key)
  if (!obj) throw new Error('Arquivo do certificado A1 não encontrado no armazenamento.')
  const b = await decryptA1Bundle(env.CERT_BLOB_SECRET, tenantId, emp.id, await obj.arrayBuffer())
  return { pfxBytes: b.pfxBytes, password: b.password }
}

export async function consultarGtin(
  env: Env,
  tenantId: string,
  params: { gtin: string; empresaId?: string | null },
): Promise<ResultadoGtin> {
  const gtin = normalizarGtin(params.gtin)
  if (!gtinValido(gtin)) throw new Error('GTIN inválido (confira o dígito verificador).')
  const chaveCache = `gtin:ccg:${gtin}`
  const emCache = await env.KV_TENANT_CACHE.get(chaveCache, 'json').catch(() => null)
  if (emCache) return { ...(emCache as ResultadoGtin), cache: true }

  const cert = await carregarCertA1Empresa(env, tenantId, params.empresaId)
  const enviar = (ns: string, embrulhado: boolean) =>
    postSoapViaSefazBridge(env, tenantId, {
      sefazUrl: URL_CCG_CONS_GTIN,
      soapBody: envelopeConsGtin(gtin, ns, embrulhado),
      cert,
      contentType: `application/soap+xml; charset=utf-8; action="${ns}/ccgConsGTIN"`,
    })
  const temResultado = (t: string) => /<(?:[\w.-]+:)?cStat\b/.test(desembrulharRetorno(t))

  // 1ª tentativa no formato padrão dos web services da NF-e. Se a SEFAZ responder sem resultado,
  // tenta com o namespace que a resposta declara e com o corpo embrulhado na operação.
  let res = await enviar(NS_WSDL, false)
  if (!temResultado(res.text)) {
    const nsResposta = namespaceDaResposta(res.text)
    const tentativas: [string, boolean][] = []
    if (nsResposta && nsResposta !== NS_WSDL) tentativas.push([nsResposta, false])
    tentativas.push([nsResposta ?? NS_WSDL, true])
    for (const [ns, embrulhado] of tentativas) {
      const outra = await enviar(ns, embrulhado)
      if (temResultado(outra.text)) {
        res = outra
        break
      }
    }
  }
  if (!temResultado(res.text)) {
    const motivo = res.text.match(/<(?:[\w.-]+:)?(?:Text|faultstring)\b[^>]*>([\s\S]*?)</i)?.[1]
    throw new Error(
      `A SEFAZ não devolveu o resultado da consulta de GTIN (HTTP ${res.status}). ` +
        (motivo ? decodificar(motivo).trim().slice(0, 200) : `Resposta: ${resumoResposta(res.text)}`),
    )
  }
  const r = parseRetConsGtin(res.text, gtin)
  // Só guarda respostas definitivas sobre o GTIN (não erros de certificado/serviço).
  if (r.encontrado || r.cStat === '9494') {
    await env.KV_TENANT_CACHE.put(chaveCache, JSON.stringify(r), { expirationTtl: CACHE_TTL_S }).catch(() => undefined)
  }
  return r
}
