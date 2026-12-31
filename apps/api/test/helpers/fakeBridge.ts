import { vi } from 'vitest'

/** Uma chamada que a API fez à ponte mTLS, já decodificada. */
export type BridgeCall = {
  /** URL de destino (X-Target-Url / X-Sefaz-Url): Sefin, SEFAZ… */
  targetUrl: string
  /** Método no destino (X-Target-Method; padrão POST). */
  method: string
  contentType: string
  body: string
  hasCert: boolean
  authorization: string | null
}

export type BridgeReply = { status?: number; body: string | object; contentType?: string }
export type BridgeHandler = (call: BridgeCall) => BridgeReply | Promise<BridgeReply>

/**
 * Substitui a ponte mTLS (SEFAZ_BRIDGE_URL) por respostas definidas no teste.
 * Intercepta só o `fetch` para a URL da ponte; qualquer outra saída de rede falha
 * o teste (nada de tráfego real a partir dos testes).
 *
 * Uso:
 *   const bridge = fakeBridge('https://ponte.test')
 *   bridge.on(/\/nfse$/, () => ({ status: 201, body: { chaveAcesso: '…' } }))
 *   … chama a API …
 *   expect(bridge.calls[0].targetUrl).toMatch(/sefin/)
 *   bridge.restore()
 */
export function fakeBridge(baseUrl: string) {
  const calls: BridgeCall[] = []
  const handlers: Array<{ match: RegExp; method?: string; handler: BridgeHandler }> = []
  const base = baseUrl.replace(/\/+$/, '')
  const original = globalThis.fetch
  let healthPings = 0
  /** Quantos /health ainda respondem 502 (simula a ponte acordando). */
  let healthFalhas = 0

  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const req = input instanceof Request ? input : new Request(String(input), init)
    const url = req.url.replace(/\/+$/, '')
    if (!url.startsWith(base)) {
      throw new Error(`Saída de rede não esperada no teste: ${req.method} ${req.url}`)
    }
    // "Acordar" a ponte (Render Free) com GET /health antes de transmitir: não é chamada ao Fisco.
    if (new URL(req.url).pathname === '/health') {
      healthPings += 1
      if (healthFalhas > 0) {
        healthFalhas -= 1
        return new Response('error code: 502', { status: 502, headers: { 'Content-Type': 'text/plain' } })
      }
      return new Response(JSON.stringify({ ok: true, service: 'siscr-sefaz-bridge' }), {
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const h = req.headers
    const call: BridgeCall = {
      targetUrl: h.get('X-Target-Url') || h.get('X-Sefaz-Url') || '',
      method: (h.get('X-Target-Method') || 'POST').toUpperCase(),
      contentType: h.get('Content-Type') || '',
      body: await req.text(),
      hasCert: Boolean(h.get('X-Pfx-Base64')),
      authorization: h.get('Authorization'),
    }
    calls.push(call)
    const found = handlers.find((x) => x.match.test(call.targetUrl) && (!x.method || x.method === call.method))
    if (!found) {
      return new Response(JSON.stringify({ error: `fakeBridge: sem handler para ${call.method} ${call.targetUrl}` }), {
        status: 599,
        headers: { 'Content-Type': 'application/json' },
      })
    }
    const r = await found.handler(call)
    const isText = typeof r.body === 'string'
    return new Response(isText ? (r.body as string) : JSON.stringify(r.body), {
      status: r.status ?? 200,
      headers: { 'Content-Type': r.contentType ?? (isText ? 'application/xml' : 'application/json') },
    })
  })

  return {
    calls,
    /** Quantas vezes a API "acordou" a ponte com GET /health. */
    get healthPings() {
      return healthPings
    },
    /** Os próximos `n` GET /health respondem 502 da Cloudflare (ponte iniciando). */
    ponteAcordando(n: number) {
      healthFalhas = n
    },
    /** Registra resposta para destinos que casam com `match` (e opcionalmente o método). */
    on(match: RegExp, handler: BridgeHandler, method?: 'GET' | 'POST' | 'HEAD') {
      handlers.unshift({ match, handler, method })
      return this
    },
    /** Simula falha de rede/timeout na ponte. */
    failWith(match: RegExp, message = 'timeout') {
      handlers.unshift({
        match,
        handler: () => {
          throw new Error(message)
        },
      })
      return this
    },
    restore() {
      spy.mockRestore()
      globalThis.fetch = original
    },
  }
}

export type FakeBridge = ReturnType<typeof fakeBridge>
