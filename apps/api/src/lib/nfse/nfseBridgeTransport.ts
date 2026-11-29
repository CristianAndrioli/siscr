/**
 * Transporte HTTPS via ponte mTLS `sefaz-dfe` (genérico: SOAP ou REST).
 * Aceita alias X-Target-Url além de X-Sefaz-Url.
 */

import type { Env } from '../../index'
import { arrayBufferToBase64, getSefazBridgeFetch, SEFAZ_BRIDGE_AUSENTE } from '../nfe/sefazBridgeTransport'

export type BridgeCert = {
  pfxBytes: ArrayBuffer
  password: string
}

/**
 * POST via ponte mTLS com A1 (mesma ponte da NF-e).
 */
export async function postViaSefazBridge(
  env: Env,
  tenantId: string,
  params: {
    targetUrl: string
    body: string
    cert: BridgeCert
    contentType?: string
    accept?: string
    soapAction?: string
    /** Método HTTP no destino (padrão POST). */
    targetMethod?: 'POST' | 'GET' | 'HEAD'
  },
): Promise<{ ok: boolean; status: number; text: string }> {
  const ponte = await getSefazBridgeFetch(env, tenantId)
  if (!ponte) throw new Error(SEFAZ_BRIDGE_AUSENTE)

  const headers: Record<string, string> = {
    'Content-Type': params.contentType || 'application/xml; charset=utf-8',
    'X-Sefaz-Url': params.targetUrl,
    'X-Target-Url': params.targetUrl,
    'X-Pfx-Base64': arrayBufferToBase64(params.cert.pfxBytes),
    'X-Pfx-Password': params.cert.password,
  }
  if (params.accept) headers.Accept = params.accept
  if (params.soapAction) headers.SOAPAction = params.soapAction
  if (params.targetMethod && params.targetMethod !== 'POST') headers['X-Target-Method'] = params.targetMethod

  // A ponte sempre recebe POST; o método no destino vai em X-Target-Method.
  const res = await ponte({
    method: 'POST',
    headers,
    body: params.body,
  })
  const text = await res.text()
  return { ok: res.ok, status: res.status, text }
}

/**
 * GET no destino via ponte mTLS (consultas REST da Sefin Nacional).
 * Requer a ponte com suporte a `X-Target-Method` (apps/sefaz-bridge ≥ esta versão).
 */
export async function getViaSefazBridge(
  env: Env,
  tenantId: string,
  params: { targetUrl: string; cert: BridgeCert; accept?: string },
): Promise<{ ok: boolean; status: number; text: string }> {
  return postViaSefazBridge(env, tenantId, {
    targetUrl: params.targetUrl,
    body: '',
    cert: params.cert,
    accept: params.accept ?? 'application/json',
    targetMethod: 'GET',
  })
}
