/**
 * Transporte SOAP → ponte `sefaz-dfe` com A1 (headers X-Pfx-*).
 * A ponte faz mTLS; Workers só orquestram.
 */

import type { Env } from '../../index'
import { getConexaoFetch } from '../conexoes'
import { DFE_CONEXAO_NOME } from '../dfe/distribuicaoDfe'

export type SefazBridgeCert = {
  pfxBytes: ArrayBuffer
  password: string
}

export function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf)
  let bin = ''
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!)
  return btoa(bin)
}

export const SEFAZ_BRIDGE_AUSENTE =
  'Ponte mTLS (apps/sefaz-bridge) não configurada: defina SEFAZ_BRIDGE_URL/SEFAZ_BRIDGE_TOKEN na API ' +
  `ou uma Conexão "${DFE_CONEXAO_NOME}" no tenant.`

/**
 * Ponte do tenant (Conexão `sefaz-dfe`) quando existir; senão a ponte global da plataforma
 * (`SEFAZ_BRIDGE_URL` + secret `SEFAZ_BRIDGE_TOKEN`).
 */
export async function getSefazBridgeFetch(
  env: Env,
  tenantId: string,
): Promise<((init: RequestInit) => Promise<Response>) | null> {
  const ponte = await getConexaoFetch(env, tenantId, DFE_CONEXAO_NOME)
  if (ponte) return (init) => ponte.fetch('', init)

  const base = (env.SEFAZ_BRIDGE_URL || '').trim().replace(/\/+$/, '')
  if (!base) return null
  return (init) => {
    const headers = new Headers(init.headers)
    if (env.SEFAZ_BRIDGE_TOKEN) headers.set('Authorization', `Bearer ${env.SEFAZ_BRIDGE_TOKEN}`)
    return fetch(`${base}/`, { ...init, headers })
  }
}

/**
 * POST SOAP via ponte mTLS, anexando o A1.
 * Sem ponte configurada → erro claro.
 */
export async function postSoapViaSefazBridge(
  env: Env,
  tenantId: string,
  params: {
    sefazUrl: string
    soapBody: string
    cert: SefazBridgeCert
    contentType?: string
  },
): Promise<{ ok: boolean; status: number; text: string }> {
  const ponte = await getSefazBridgeFetch(env, tenantId)
  if (!ponte) throw new Error(SEFAZ_BRIDGE_AUSENTE)

  const headers: Record<string, string> = {
    'Content-Type': params.contentType || 'application/soap+xml; charset=utf-8',
    'X-Sefaz-Url': params.sefazUrl,
    'X-Pfx-Base64': arrayBufferToBase64(params.cert.pfxBytes),
    'X-Pfx-Password': params.cert.password,
  }

  const res = await ponte({
    method: 'POST',
    headers,
    body: params.soapBody,
  })
  const text = await res.text()
  return { ok: res.ok, status: res.status, text }
}
