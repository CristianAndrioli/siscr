/**
 * Transporte SOAP → ponte `sefaz-dfe` com A1 (headers X-Pfx-*).
 * A ponte faz mTLS; Workers só orquestram.
 */

import type { Env } from '../../index'
import { getConexaoFetch } from '../conexoes'
import { DFE_CONEXAO_NOME } from '../dfe/constants'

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

const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Status que a Cloudflare/Render devolvem quando a ponte ainda não está no ar (a requisição não chegou nela). */
const STATUS_PONTE_FORA = new Set([502, 503, 504, 520, 521, 522, 523, 524, 530])

/**
 * Resposta de proxy (Cloudflare "error code: 502", página HTML do Render) e não da ponte: a ponte
 * responde JSON ou repassa o corpo do Fisco. Nesses casos o envio não chegou à ponte e pode ser repetido.
 * Corpo vazio NÃO conta: pode ser a própria Sefin respondendo 503 pela ponte.
 */
export function ehRespostaDeProxy(status: number, corpo: string): boolean {
  if (!STATUS_PONTE_FORA.has(status)) return false
  const t = corpo.trim()
  return /^error code:\s*\d+/i.test(t) || /^<(!doctype|html)/i.test(t)
}

export function mensagemPonteIndisponivel(status: number): string {
  return (
    `A ponte de transmissão não respondeu (HTTP ${status}): ela estava iniciando ou fora do ar e a nota não chegou ao Fisco. ` +
    'Aguarde alguns segundos e transmita de novo.'
  )
}

/**
 * Acorda a ponte (Render Free) com GET /health e espera ela ficar pronta: enquanto sobe, a Cloudflare
 * responde 502 na hora — antes o código seguia para o envio e falhava junto. Repete até 200 ou o limite.
 * Sem cron: só sobe sob demanda; cold start pode levar ~30–60 s.
 */
export async function wakeSefazBridge(base: string, opts: { maxMs?: number; intervaloMs?: number } = {}): Promise<boolean> {
  const limite = Date.now() + (opts.maxMs ?? 60_000)
  const intervalo = opts.intervaloMs ?? 2_000
  for (let tentativa = 1; ; tentativa++) {
    try {
      const restante = Math.max(1_000, limite - Date.now())
      const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(Math.min(25_000, restante)) })
      if (res.ok) return true
      console.warn(`[sefaz-bridge] /health status ${res.status} (tentativa ${tentativa})`)
    } catch (e) {
      console.warn(`[sefaz-bridge] /health falhou (tentativa ${tentativa}): ${e instanceof Error ? e.message : String(e)}`)
    }
    if (Date.now() + intervalo >= limite) return false
    await dormir(Math.min(intervalo * tentativa, 5 * intervalo))
  }
}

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
  // Em teste, sem esperas reais entre as tentativas.
  const intervaloMs = env.ENVIRONMENT === 'test' ? 5 : 2_000
  return async (init) => {
    await wakeSefazBridge(base, { intervaloMs })
    const headers = new Headers(init.headers)
    if (env.SEFAZ_BRIDGE_TOKEN) headers.set('Authorization', `Bearer ${env.SEFAZ_BRIDGE_TOKEN}`)
    const enviar = () => fetch(`${base}/`, { ...init, headers })
    let res = await enviar()
    if (ehRespostaDeProxy(res.status, await res.clone().text())) {
      // A requisição não chegou à ponte: espera ela subir e tenta mais uma vez.
      console.warn(`[sefaz-bridge] HTTP ${res.status} do proxy; aguardando a ponte para repetir o envio`)
      await wakeSefazBridge(base, { intervaloMs, maxMs: 45_000 })
      res = await enviar()
      if (ehRespostaDeProxy(res.status, await res.clone().text())) {
        return new Response(mensagemPonteIndisponivel(res.status), {
          status: res.status,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        })
      }
    }
    return res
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
