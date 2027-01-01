import type { Env } from '../../../index'
import { situacaoDaNfse } from '../situacaoNfse'
import { getViaSefazBridge, postViaSefazBridge } from '../nfseBridgeTransport'
import { buildPedRegEventoCancelamento, TP_EVENTO_CANCELAMENTO } from '../buildPedRegEvento'
import { signXmlEnvelopedWithA1 } from '../signNfseXml'
import { formatDhEmiSp } from '../../nfe/formatDhEmi'
import type {
  NfseCancelResult,
  NfseCert,
  NfseConsultaResult,
  NfseMunicipalAdapter,
  NfseTransmitInput,
  NfseTransmitResult,
} from '../types'
import { chaveNfseFormatoValido, normalizarChave } from '../../documento'

/**
 * Sefin Nacional (tabela oficial "APIs Produção Restrita e Produção", gov.br/nfse):
 *  - Produção, Ambiente 1 (leiaute 1.01, sem NT 009): https://sefin.nfse.gov.br/SefinNacional
 *  - Produção, Ambiente 2 (leiaute 1.02, NT 009 releases 1–3): https://sefin.nfse.gov.br/v2
 *  - Produção restrita (um ambiente, leiaute 1.02 desde 08/12/2026)
 * O sistema emite no 1.02 (LEIAUTE_NFSE), então usa o Ambiente 2. Mesmos recursos:
 * POST /nfse, GET|HEAD /dps/{id}, GET /nfse/{chave}, POST /nfse/{chave}/eventos.
 */
export const SEFIN_NACIONAL_PROD = 'https://sefin.nfse.gov.br/v2'
export const SEFIN_NACIONAL_HOM = 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional'

function sefinBase(ambiente: 1 | 2): string {
  return ambiente === 1 ? SEFIN_NACIONAL_PROD : SEFIN_NACIONAL_HOM
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i)
  return out
}

async function pipeThrough(
  bytes: Uint8Array<ArrayBuffer>,
  stream: CompressionStream | DecompressionStream,
): Promise<Uint8Array> {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream))
  return new Uint8Array(await res.arrayBuffer())
}

export async function gzipBase64(text: string): Promise<string> {
  return bytesToBase64(await pipeThrough(new TextEncoder().encode(text), new CompressionStream('gzip')))
}

export async function gunzipBase64(b64: string): Promise<string> {
  return new TextDecoder().decode(await pipeThrough(base64ToBytes(b64), new DecompressionStream('gzip')))
}

type SefinMensagem = { codigo?: string; descricao?: string; complemento?: string }

function normMensagem(m: unknown): SefinMensagem {
  const o = (m ?? {}) as Record<string, unknown>
  const pick = (a: string, b: string) => {
    const v = o[a] ?? o[b]
    return v == null ? undefined : String(v)
  }
  return {
    codigo: pick('codigo', 'Codigo'),
    descricao: pick('descricao', 'Descricao') ?? pick('mensagem', 'Mensagem'),
    complemento: pick('complemento', 'Complemento'),
  }
}

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const j = JSON.parse(text)
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function errosDe(json: Record<string, unknown> | null): SefinMensagem[] {
  const raw = json?.erros ?? json?.erro ?? json?.Erros ?? json?.Erro
  if (Array.isArray(raw)) return raw.map(normMensagem)
  if (raw && typeof raw === 'object') return [normMensagem(raw)]
  return []
}

function formatErros(erros: SefinMensagem[]): string {
  return erros.map((e) => [e.codigo, e.descricao, e.complemento].filter(Boolean).join(' — ')).join(' | ')
}

/** Primeiro campo `*XmlGZipB64` da resposta (nfseXmlGZipB64, eventoXmlGZipB64, …), descompactado. */
async function firstGzipXml(json: Record<string, unknown> | null, preferred: string[]): Promise<string | null> {
  if (!json) return null
  const keys = [...preferred, ...Object.keys(json).filter((k) => /XmlGZipB64$/i.test(k))]
  for (const k of keys) {
    const v = json[k]
    if (typeof v === 'string' && v.trim()) {
      try {
        return await gunzipBase64(v.trim())
      } catch {
        /* tenta o próximo */
      }
    }
  }
  return null
}

/** Ponte antiga (sem X-Target-Method) repassa GET como POST: a Sefin responde 405. */
function assertPonteSuportaGet(status: number): void {
  if (status === 405) {
    throw new Error(
      'A ponte mTLS não encaminhou a consulta como GET (HTTP 405). Atualize apps/sefaz-bridge no Render ' +
        'para a versão com suporte a X-Target-Method.',
    )
  }
}

function dh(json: Record<string, unknown> | null): string | null {
  return json?.dataHoraProcessamento != null ? String(json.dataHoraProcessamento) : null
}

async function consultarEventoCancelamento(
  env: Env,
  tenantId: string,
  input: { chaveAcesso: string; ambiente: 1 | 2; cert: NfseCert },
): Promise<{ cancelada: boolean; xmlEvento: string | null; httpStatus: number }> {
  const url = `${sefinBase(input.ambiente)}/nfse/${input.chaveAcesso}/eventos/${TP_EVENTO_CANCELAMENTO}/1`
  const res = await getViaSefazBridge(env, tenantId, { targetUrl: url, cert: input.cert })
  assertPonteSuportaGet(res.status)
  if (!res.ok) return { cancelada: false, xmlEvento: null, httpStatus: res.status }
  const json = parseJson(res.text)
  let xmlEvento = await firstGzipXml(json, ['eventoXmlGZipB64'])
  // Algumas versões devolvem lista de eventos.
  if (!xmlEvento && Array.isArray(json?.eventos)) {
    for (const ev of json!.eventos as unknown[]) {
      xmlEvento = await firstGzipXml((ev ?? null) as Record<string, unknown> | null, ['eventoXmlGZipB64'])
      if (xmlEvento) break
    }
  }
  if (!xmlEvento && /<(?:[\w.-]+:)?evento\b/i.test(res.text)) xmlEvento = res.text
  return { cancelada: !!xmlEvento, xmlEvento, httpStatus: res.status }
}

function idEvento(xml: string | null): string | null {
  if (!xml) return null
  return xml.match(/<(?:[\w.-]+:)?infEvento\b[^>]*\bId="([^"]+)"/)?.[1] ?? null
}

/**
 * Adapter Emissor Nacional NFS-e: POST /nfse com { dpsXmlGZipB64 } (DPS assinada, gzip + base64).
 * Sucesso: 201 { chaveAcesso, nfseXmlGZipB64, idDps, ... }. Erro: { erros: [{ Codigo, Descricao, Complemento }] }.
 */
export const nacionalAdapter: NfseMunicipalAdapter = {
  kind: 'nacional',

  async transmitir(env: Env, tenantId: string, input: NfseTransmitInput): Promise<NfseTransmitResult> {
    const url = `${sefinBase(input.ambiente)}/nfse`
    const dpsXmlGZipB64 = await gzipBase64(input.xmlAssinado)
    const res = await postViaSefazBridge(env, tenantId, {
      targetUrl: url,
      body: JSON.stringify({ dpsXmlGZipB64 }),
      cert: input.cert,
      contentType: 'application/json',
      accept: 'application/json',
    })

    const text = res.text
    const json = parseJson(text)
    const chave = json?.chaveAcesso != null ? String(json.chaveAcesso) : null

    if (res.ok && chave) {
      const nfseB64 = json?.nfseXmlGZipB64 != null ? String(json.nfseXmlGZipB64) : ''
      const xmlNfse = nfseB64 ? await gunzipBase64(nfseB64) : null
      // A situação vem no XML da NFS-e (100 gerada, 101 substituição…).
      const sit = situacaoDaNfse(xmlNfse)
      return {
        autorizada: true,
        protocolo: chave,
        chaveAcesso: chave,
        cStat: sit.cStat,
        xMotivo: sit.xMotivo,
        xmlRetorno: xmlNfse ?? text,
        dhRecbto: json?.dataHoraProcessamento != null ? String(json.dataHoraProcessamento) : new Date().toISOString(),
      }
    }

    const erros = Array.isArray(json?.erros) ? (json!.erros as unknown[]).map(normMensagem) : []
    const primeiro = erros[0]
    const xMotivo = erros.length
      ? erros
          .map((e) => [e.codigo, e.descricao, e.complemento].filter(Boolean).join(' — '))
          .join(' | ')
      : json?.error != null
        ? String(json.error)
        : text.slice(0, 400) || `HTTP ${res.status} sem NFS-e`

    return {
      autorizada: false,
      protocolo: null,
      chaveAcesso: null,
      cStat: primeiro?.codigo || String(res.status),
      xMotivo,
      xmlRetorno: text,
      dhRecbto: null,
    }
  },

  /** GET /dps/{id}: devolve a chave da NFS-e gerada a partir da DPS (404 quando não processada). */
  async consultarPorDps(env, tenantId, input): Promise<NfseConsultaResult> {
    const url = `${sefinBase(input.ambiente)}/dps/${encodeURIComponent(input.idDps)}`
    const res = await getViaSefazBridge(env, tenantId, { targetUrl: url, cert: input.cert })
    assertPonteSuportaGet(res.status)
    const json = parseJson(res.text)
    const chave = json?.chaveAcesso != null ? normalizarChave(String(json.chaveAcesso)) : ''
    if (res.ok && chaveNfseFormatoValido(chave)) {
      return {
        encontrada: true,
        chaveAcesso: chave,
        xmlNfse: null,
        dhProcessamento: dh(json),
        httpStatus: res.status,
        mensagem: 'DPS processada: NFS-e localizada no Sistema Nacional.',
      }
    }
    const erros = errosDe(json)
    return {
      encontrada: false,
      chaveAcesso: null,
      xmlNfse: null,
      dhProcessamento: dh(json),
      httpStatus: res.status,
      mensagem: erros.length
        ? formatErros(erros)
        : res.status === 404
          ? 'DPS não consta no Sistema Nacional.'
          : `HTTP ${res.status}: ${res.text.slice(0, 300)}`,
    }
  },

  /** GET /nfse/{chave}: devolve o XML da NFS-e autorizada. */
  async consultarPorChave(env, tenantId, input): Promise<NfseConsultaResult> {
    const url = `${sefinBase(input.ambiente)}/nfse/${input.chaveAcesso}`
    const res = await getViaSefazBridge(env, tenantId, { targetUrl: url, cert: input.cert })
    assertPonteSuportaGet(res.status)
    const json = parseJson(res.text)
    const xmlNfse = res.ok ? await firstGzipXml(json, ['nfseXmlGZipB64']) : null
    if (res.ok && xmlNfse) {
      return {
        encontrada: true,
        chaveAcesso: json?.chaveAcesso != null ? String(json.chaveAcesso) : input.chaveAcesso,
        xmlNfse,
        dhProcessamento: dh(json),
        httpStatus: res.status,
        mensagem: 'NFS-e localizada no Sistema Nacional.',
      }
    }
    const erros = errosDe(json)
    return {
      encontrada: false,
      chaveAcesso: null,
      xmlNfse: null,
      dhProcessamento: dh(json),
      httpStatus: res.status,
      mensagem: erros.length
        ? formatErros(erros)
        : res.status === 404
          ? 'NFS-e não consta no Sistema Nacional.'
          : `HTTP ${res.status}: ${res.text.slice(0, 300)}`,
    }
  },

  /**
   * POST /nfse/{chave}/eventos com { pedidoRegistroEventoXmlGZipB64 }.
   * Só considera cancelada quando a Sefin devolve o evento (ou ele consta na consulta),
   * para nunca marcar como cancelada uma nota que segue válida no Fisco.
   */
  async cancelar(env, tenantId, input): Promise<NfseCancelResult> {
    const { xml, id } = buildPedRegEventoCancelamento({
      tpAmb: input.ambiente,
      dhEvento: formatDhEmiSp(),
      cnpjAutor: input.cnpjAutor,
      chNFSe: input.chaveAcesso,
      cMotivo: input.cMotivo,
      xMotivo: input.xMotivo,
    })
    const xmlPedido = await signXmlEnvelopedWithA1(xml, id, input.cert.pfxBytes, input.cert.password)

    const url = `${sefinBase(input.ambiente)}/nfse/${input.chaveAcesso}/eventos`
    const res = await postViaSefazBridge(env, tenantId, {
      targetUrl: url,
      body: JSON.stringify({ pedidoRegistroEventoXmlGZipB64: await gzipBase64(xmlPedido) }),
      cert: input.cert,
      contentType: 'application/json',
      accept: 'application/json',
    })
    const json = parseJson(res.text)
    const erros = errosDe(json)
    const xmlEvento = res.ok ? await firstGzipXml(json, ['eventoXmlGZipB64']) : null

    if (res.ok && xmlEvento) {
      return {
        cancelada: true,
        jaCancelada: false,
        cStat: String(res.status),
        xMotivo: 'Evento de cancelamento registrado no Sistema Nacional.',
        xmlEvento,
        xmlPedido,
        protocolo: idEvento(xmlEvento),
        dhProcessamento: dh(json),
      }
    }

    // E0840: evento de cancelamento já vinculado à NFS-e. Sucesso sem corpo: confirmar na consulta.
    const jaVinculado = erros.some((e) => e.codigo === 'E0840')
    if (jaVinculado || (res.ok && erros.length === 0)) {
      const conf = await consultarEventoCancelamento(env, tenantId, input).catch(() => null)
      if (conf?.cancelada) {
        return {
          cancelada: true,
          jaCancelada: jaVinculado,
          cStat: jaVinculado ? 'E0840' : String(res.status),
          xMotivo: jaVinculado
            ? 'A NFS-e já estava cancelada no Sistema Nacional.'
            : 'Evento de cancelamento registrado no Sistema Nacional.',
          xmlEvento: conf.xmlEvento,
          xmlPedido,
          protocolo: idEvento(conf.xmlEvento),
          dhProcessamento: dh(json),
        }
      }
    }

    const primeiro = erros[0]
    return {
      cancelada: false,
      jaCancelada: false,
      cStat: primeiro?.codigo || String(res.status),
      xMotivo: erros.length
        ? formatErros(erros)
        : res.ok
          ? 'A Sefin aceitou o pedido mas não devolveu o evento; use "Consultar situação" para confirmar.'
          : res.text.slice(0, 400) || `HTTP ${res.status}`,
      xmlEvento: null,
      xmlPedido,
      protocolo: null,
      dhProcessamento: dh(json),
    }
  },

  consultarCancelamento: consultarEventoCancelamento,
}
