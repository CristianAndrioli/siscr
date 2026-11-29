/**
 * Adapter do Emissor Nacional (Sefin) com a ponte simulada: formatos de resposta,
 * erros, ponte antiga (405) e o cancelamento "conservador" (só cancela com evento confirmado).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getNfseAdapter, nfseAdapterLabel, resolveNfseAdapterKind } from '../../../src/lib/nfse'
import { nacionalAdapter } from '../../../src/lib/nfse/adapters/nacional'
import { fakeBridge, type FakeBridge } from '../../helpers/fakeBridge'
import { fakeEnv } from '../../helpers/fakeEnv'
import { gunzipB64, gzipB64 } from '../../helpers/gzip'
import { makeTestPfx } from '../../helpers/pfx'

const HOM = 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional'
const PROD = 'https://sefin.nfse.gov.br/SefinNacional'
const CHAVE = '3550308' + '2' + '2' + '14605209000193' + '0000000000007' + '2611' + '123456789' + '0'
const ID_DPS = 'DPS3550308214605209000193' + '00001' + '000000000000007'

let bridge: FakeBridge
const { env } = fakeEnv()
const cert = makeTestPfx()

beforeEach(() => {
  bridge = fakeBridge('https://ponte.test')
})
afterEach(() => bridge.restore())

describe('seleção do adapter', () => {
  it('código IBGE de 7 dígitos → Emissor Nacional; inválido → erro explicando o cadastro', () => {
    expect(resolveNfseAdapterKind('3550308')).toBe('nacional')
    expect(resolveNfseAdapterKind('355')).toBe('unsupported')
    expect(nfseAdapterLabel('nacional')).toBe('Sistema Nacional NFS-e')
    expect(nfseAdapterLabel('unsupported')).toMatch(/inválido/)
    expect(getNfseAdapter('3550308')).toBe(nacionalAdapter)
    expect(() => getNfseAdapter(null)).toThrow(/sem adapter NFS-e/)
  })
})

describe('transmitir', () => {
  it('produção usa a Sefin de produção e envia a DPS em gzip+base64', async () => {
    bridge.on(/\/nfse$/, async () => ({ status: 201, body: { chaveAcesso: CHAVE, nfseXmlGZipB64: await gzipB64('<NFSe/>') } }))
    const r = await nacionalAdapter.transmitir(env, 't', { xmlAssinado: '<DPS/>', ambiente: 1, cnpjPrestador: '1', cert })
    expect(r).toMatchObject({ autorizada: true, protocolo: CHAVE, xmlRetorno: '<NFSe/>' })
    expect(bridge.calls[0]!.targetUrl).toBe(`${PROD}/nfse`)
    expect(await gunzipB64(JSON.parse(bridge.calls[0]!.body).dpsXmlGZipB64)).toBe('<DPS/>')
  })

  it('sucesso sem XML devolve o corpo bruto; rejeição junta todas as mensagens', async () => {
    bridge.on(/\/nfse$/, () => ({ status: 201, body: { chaveAcesso: CHAVE } }))
    expect((await nacionalAdapter.transmitir(env, 't', { xmlAssinado: '<DPS/>', ambiente: 2, cnpjPrestador: '1', cert })).xmlRetorno).toContain(CHAVE)

    bridge.on(/\/nfse$/, () => ({
      status: 400,
      body: { erros: [{ Codigo: 'E0312', Descricao: 'cTribNac inválido', Complemento: '010199' }, { codigo: 'E0008', mensagem: 'dhEmi posterior' }] },
    }))
    const r = await nacionalAdapter.transmitir(env, 't', { xmlAssinado: '<DPS/>', ambiente: 2, cnpjPrestador: '1', cert })
    expect(r).toMatchObject({ autorizada: false, cStat: 'E0312', xMotivo: 'E0312 — cTribNac inválido — 010199 | E0008 — dhEmi posterior' })
  })

  it('erro sem lista (texto ou {error}) usa o status HTTP', async () => {
    bridge.on(/\/nfse$/, () => ({ status: 502, body: { error: 'socket hang up' } }))
    expect(await nacionalAdapter.transmitir(env, 't', { xmlAssinado: '<DPS/>', ambiente: 2, cnpjPrestador: '1', cert })).toMatchObject({ cStat: '502', xMotivo: 'socket hang up' })
    bridge.on(/\/nfse$/, () => ({ status: 503, body: '' }))
    expect((await nacionalAdapter.transmitir(env, 't', { xmlAssinado: '<DPS/>', ambiente: 2, cnpjPrestador: '1', cert })).xMotivo).toBe('HTTP 503 sem NFS-e')
  })
})

describe('consultas (GET via X-Target-Method)', () => {
  it('por DPS: encontrada, 404 e erro estruturado', async () => {
    bridge.on(new RegExp(`/dps/${ID_DPS}$`), () => ({ body: { chaveAcesso: CHAVE, dataHoraProcessamento: '2026-11-29T10:00:00-03:00' } }), 'GET')
    const ok = await nacionalAdapter.consultarPorDps(env, 't', { idDps: ID_DPS, ambiente: 2, cert })
    expect(ok).toMatchObject({ encontrada: true, chaveAcesso: CHAVE, dhProcessamento: '2026-11-29T10:00:00-03:00' })
    expect(bridge.calls[0]).toMatchObject({ method: 'GET', targetUrl: `${HOM}/dps/${ID_DPS}` })

    bridge.on(/\/dps\//, () => ({ status: 404, body: '' }), 'GET')
    expect(await nacionalAdapter.consultarPorDps(env, 't', { idDps: ID_DPS, ambiente: 2, cert })).toMatchObject({ encontrada: false, mensagem: 'DPS não consta no Sistema Nacional.' })

    bridge.on(/\/dps\//, () => ({ status: 400, body: { erro: { codigo: 'E9', descricao: 'Id inválido' } } }), 'GET')
    expect((await nacionalAdapter.consultarPorDps(env, 't', { idDps: 'x', ambiente: 2, cert })).mensagem).toBe('E9 — Id inválido')
  })

  it('por chave: XML descompactado; não encontrada', async () => {
    bridge.on(new RegExp(`/nfse/${CHAVE}$`), async () => ({ body: { chaveAcesso: CHAVE, nfseXmlGZipB64: await gzipB64('<NFSe>ok</NFSe>') } }), 'GET')
    expect(await nacionalAdapter.consultarPorChave(env, 't', { chaveAcesso: CHAVE, ambiente: 2, cert })).toMatchObject({ encontrada: true, xmlNfse: '<NFSe>ok</NFSe>' })
    bridge.on(/\/nfse\//, () => ({ status: 404, body: '' }), 'GET')
    expect(await nacionalAdapter.consultarPorChave(env, 't', { chaveAcesso: CHAVE, ambiente: 2, cert })).toMatchObject({ encontrada: false, mensagem: 'NFS-e não consta no Sistema Nacional.' })
  })

  it('ponte antiga (sem X-Target-Method) responde 405: erro pedindo atualização', async () => {
    bridge.on(/./, () => ({ status: 405, body: '' }), 'GET')
    await expect(nacionalAdapter.consultarPorChave(env, 't', { chaveAcesso: CHAVE, ambiente: 2, cert })).rejects.toThrow(/Atualize apps\/sefaz-bridge/)
    await expect(nacionalAdapter.consultarPorDps(env, 't', { idDps: ID_DPS, ambiente: 2, cert })).rejects.toThrow(/405/)
  })

  it('evento de cancelamento: objeto, lista de eventos ou XML puro', async () => {
    const url = new RegExp(`/nfse/${CHAVE}/eventos/101101/1$`)
    const input = { chaveAcesso: CHAVE, ambiente: 2 as const, cert }
    bridge.on(url, async () => ({ body: { eventos: [{ eventoXmlGZipB64: await gzipB64('<evento>lista</evento>') }] } }), 'GET')
    expect(await nacionalAdapter.consultarCancelamento(env, 't', input)).toMatchObject({ cancelada: true, xmlEvento: '<evento>lista</evento>' })
    bridge.on(url, () => ({ body: '<evento>puro</evento>' }), 'GET')
    expect((await nacionalAdapter.consultarCancelamento(env, 't', input)).xmlEvento).toBe('<evento>puro</evento>')
    bridge.on(url, () => ({ status: 404, body: '' }), 'GET')
    expect(await nacionalAdapter.consultarCancelamento(env, 't', input)).toMatchObject({ cancelada: false, httpStatus: 404 })
  })
})

describe('cancelar', () => {
  const input = { ambiente: 2 as const, chaveAcesso: CHAVE, cnpjAutor: '14605209000193', cMotivo: 2 as const, xMotivo: 'Serviço não foi prestado', cert }

  it('Sefin aceita mas não devolve o evento e a consulta não confirma → NÃO marca como cancelada', async () => {
    bridge.on(/\/eventos$/, () => ({ status: 200, body: { erros: [] } }), 'POST')
    bridge.on(/\/eventos\/101101\/1$/, () => ({ status: 404, body: '' }), 'GET')
    const r = await nacionalAdapter.cancelar(env, 't', input)
    expect(r).toMatchObject({ cancelada: false, xMotivo: expect.stringMatching(/Consultar situação/) })
    expect(r.xmlPedido).toContain('<cMotivo>2</cMotivo>')
  })

  it('aceita sem evento, mas a consulta confirma → cancelada', async () => {
    bridge.on(/\/eventos$/, () => ({ status: 201, body: {} }), 'POST')
    bridge.on(/\/eventos\/101101\/1$/, async () => ({ body: { eventoXmlGZipB64: await gzipB64(`<evento><infEvento Id="EVT${CHAVE}101101001"/></evento>`) } }), 'GET')
    expect(await nacionalAdapter.cancelar(env, 't', input)).toMatchObject({ cancelada: true, jaCancelada: false, protocolo: `EVT${CHAVE}101101001` })
  })

  it('rejeição com mensagem; erro sem corpo JSON', async () => {
    bridge.on(/\/eventos$/, () => ({ status: 400, body: { erros: [{ Codigo: 'E0838', Descricao: 'Prazo de cancelamento expirado' }] } }), 'POST')
    expect(await nacionalAdapter.cancelar(env, 't', input)).toMatchObject({ cancelada: false, cStat: 'E0838', xMotivo: 'E0838 — Prazo de cancelamento expirado' })
    bridge.on(/\/eventos$/, () => ({ status: 500, body: 'Internal Server Error' }), 'POST')
    expect(await nacionalAdapter.cancelar(env, 't', input)).toMatchObject({ cancelada: false, cStat: '500', xMotivo: 'Internal Server Error' })
  })
})
