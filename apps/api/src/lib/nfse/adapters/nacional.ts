import type { Env } from '../../../index'
import { postViaSefazBridge } from '../nfseBridgeTransport'
import type { NfseMunicipalAdapter, NfseTransmitInput, NfseTransmitResult } from '../types'

/** Sefin Nacional — Ambiente de Dados Nacional (contribuintes). */
export const SEFIN_NACIONAL_PROD = 'https://sefin.nfse.gov.br/SefinNacional'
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
      return {
        autorizada: true,
        protocolo: chave,
        chaveAcesso: chave,
        cStat: '100',
        xMotivo: 'NFS-e gerada pelo Sistema Nacional.',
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
}
