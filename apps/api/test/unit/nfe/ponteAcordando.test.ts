import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ehRespostaDeProxy, getSefazBridgeFetch, mensagemPonteIndisponivel } from '../../../src/lib/nfe/sefazBridgeTransport'
import { fakeBridge, type FakeBridge } from '../../helpers/fakeBridge'
import { fakeEnv } from '../../helpers/fakeEnv'

let bridge: FakeBridge
beforeEach(() => {
  bridge = fakeBridge('https://ponte.test')
})
afterEach(() => bridge.restore())

const env = () => fakeEnv().env
const enviar = async () => {
  const ponte = (await getSefazBridgeFetch(env(), 't1'))!
  return ponte({ method: 'POST', headers: { 'X-Target-Url': 'https://sefin.test/nfse' }, body: '{"x":1}' })
}

describe('resposta de proxy × resposta da ponte', () => {
  it('reconhece a página de erro da Cloudflare/Render, não o JSON da ponte', () => {
    expect(ehRespostaDeProxy(502, 'error code: 502')).toBe(true)
    expect(ehRespostaDeProxy(503, '<!DOCTYPE html><title>Service Unavailable</title>')).toBe(true)
    expect(ehRespostaDeProxy(504, '')).toBe(false) // pode ser a Sefin respondendo pela ponte
    expect(ehRespostaDeProxy(502, '{"error":"Sefin não respondeu"}')).toBe(false)
    expect(ehRespostaDeProxy(500, 'error code: 500')).toBe(false)
    expect(mensagemPonteIndisponivel(502)).toMatch(/não chegou ao Fisco/)
  })
})

describe('ponte acordando (Render Free atrás da Cloudflare)', () => {
  it('espera o /health responder 200 antes de enviar', async () => {
    bridge.ponteAcordando(2)
    bridge.on(/sefin/, () => ({ status: 201, body: { ok: true } }))
    const res = await enviar()
    expect(res.status).toBe(201)
    expect(bridge.healthPings).toBe(3)
    expect(bridge.calls).toHaveLength(1)
  })

  it('envio que volta 502 do proxy é repetido uma vez e passa', async () => {
    let n = 0
    bridge.on(/sefin/, () => (++n === 1 ? { status: 502, body: 'error code: 502', contentType: 'text/plain' } : { status: 201, body: { ok: true } }))
    const res = await enviar()
    expect(res.status).toBe(201)
    expect(bridge.calls).toHaveLength(2)
    expect(bridge.calls[1]!.body).toBe('{"x":1}')
  })

  it('se continuar fora, devolve a mensagem clara em vez de "error code: 502"', async () => {
    bridge.on(/sefin/, () => ({ status: 502, body: 'error code: 502', contentType: 'text/plain' }))
    const res = await enviar()
    expect(res.status).toBe(502)
    expect(await res.text()).toBe(mensagemPonteIndisponivel(502))
    expect(bridge.calls).toHaveLength(2)
  })

  it('erro da própria ponte (JSON) não é repetido: pode ter chegado ao Fisco', async () => {
    bridge.on(/sefin/, () => ({ status: 502, body: { error: 'Sefin não respondeu' } }))
    const res = await enviar()
    expect(res.status).toBe(502)
    expect(bridge.calls).toHaveLength(1)
  })
})
