/**
 * Ciclo completo da NFS-e no Emissor Nacional, com a ponte mTLS simulada:
 * criar → gerar DPS (assinada com A1) → transmitir e faturar → cancelar no Fisco (com estornos).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { gunzipB64, gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

const SEFIN = 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional'
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')

let t: TenantTest
let bridge: FakeBridge
// Storage do D1 é compartilhado entre os testes do arquivo e chave_acesso é única: uma chave por teste.
let CHAVE: string
let NFSE_XML: string
let EVENTO_XML: string
let seqNota = 0

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
  seqNota += 1
  /** cMun + ambGer + tpInsc(2) + CNPJ da empresa do seed + nNFSe(13) + AAMM + código + DV = 50 */
  CHAVE = '3550308' + '2' + '2' + '14605209000193' + String(seqNota).padStart(13, '0') + '2611' + '123456789' + '0'
  NFSE_XML = `<NFSe versao="1.01" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}"><nNFSe>${seqNota}</nNFSe><cStat>100</cStat></infNFSe></NFSe>`
  EVENTO_XML = `<evento versao="1.01" xmlns="http://www.sped.fazenda.gov.br/nfse"><infEvento Id="EVT${CHAVE}101101001"><nSeqEvento>1</nSeqEvento></infEvento></evento>`
})
afterEach(() => bridge.restore())

/** Nota de R$ 1.500 com DPS gerada e assinada, pronta para transmitir. */
async function criarNfseComDps(): Promise<string> {
  const tomador = await t.criarPessoa()
  const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
    tipo: 'nfse',
    destinatarioId: tomador,
    descricaoServico: 'Desenvolvimento de sistemas',
    aliquotaIss: 2,
    itens: [{ descricao: 'Desenvolvimento de sistemas', quantidade: 1, valorUnitario: 1500 }],
  })
  expect(nota.status).toBe(201)
  const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-nfse`)
  expect(prep.status, JSON.stringify(prep.body)).toBe(200)
  expect(prep.body.signed).toBe(true)
  return nota.body.id
}

function sefinAutoriza() {
  bridge.on(new RegExp(`${esc(SEFIN)}/nfse$`), async () => ({
    status: 201,
    body: { chaveAcesso: CHAVE, nfseXmlGZipB64: await gzipB64(NFSE_XML), dataHoraProcessamento: '2026-11-29T14:37:23-03:00' },
  }), 'POST')
}

const condicao = { parcelas: 2, vencimento: '2026-12-10', intervalo_dias: 30 }

describe('transmitir e faturar', () => {
  it('autorizada → fatura na mesma operação: 2 parcelas e status emitida', async () => {
    const id = await criarNfseComDps()
    sefinAutoriza()

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir-nfse`, { condicao })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ autorizada: true, status: 'emitida', chaveAcesso: CHAVE, faturamento: { ok: true, parcelasCriadas: 2 } })

    // O que foi enviado à Sefin: DPS assinada, gzip+base64, com o A1 e o token da ponte.
    const envio = bridge.calls.find((c) => c.targetUrl === `${SEFIN}/nfse`)!
    expect(envio).toMatchObject({ method: 'POST', hasCert: true, authorization: 'Bearer token-de-teste' })
    const dps = await gunzipB64(JSON.parse(envio.body).dpsXmlGZipB64)
    expect(dps).toContain('<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02">')
    expect(dps).toContain('<Signature xmlns="http://www.w3.org/2000/09/xmldsig#">')

    const fin = await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)
    const parcelas = fin.body.contasReceber as Array<{ valor: number; vencimento: string; status: string }>
    expect(parcelas.map((p) => [p.valor, p.vencimento, p.status])).toEqual([
      [750, '2026-12-10', 'pendente'],
      [750, '2027-01-09', 'pendente'],
    ])
  })

  it('DANFSe em PDF só depois da autorização', async () => {
    const id = await criarNfseComDps()
    const antes = await t.api('GET', `/api/tenant/faturamento/notas/${id}/pdf`)
    expect(antes.status).toBe(400)
    expect(antes.body.error).toMatch(/NFS-e autorizada/)

    sefinAutoriza()
    expect((await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir-nfse`, { condicao })).status).toBe(200)
    const pdf = await t.api('GET', `/api/tenant/faturamento/notas/${id}/pdf`)
    expect(pdf.status, JSON.stringify(pdf.body).slice(0, 200)).toBe(200)
    expect(String(pdf.body).startsWith('%PDF-')).toBe(true)
  })

  it('rejeitada → nada é criado no ERP', async () => {
    const id = await criarNfseComDps()
    bridge.on(new RegExp(`${esc(SEFIN)}/nfse$`), () => ({
      status: 400,
      body: { erros: [{ Codigo: 'E0312', Descricao: 'Código de tributação inválido' }] },
    }), 'POST')
    bridge.on(new RegExp(`${esc(SEFIN)}/dps/`), () => ({ status: 404, body: { erros: [] } }), 'GET')

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir-nfse`, { condicao })
    expect(r.status).toBe(400)
    expect(r.body.cStat).toBe('E0312')

    const nota = await t.api('GET', `/api/tenant/faturamento/notas/${id}`)
    expect(nota.body.nota.protocolo_autorizacao).toBeNull()
    expect(nota.body.nota.status).not.toBe('emitida')
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)).body.contasReceber).toHaveLength(0)
  })

  it('resposta perdida (timeout) → recupera pela consulta da DPS e fatura', async () => {
    const id = await criarNfseComDps()
    bridge.failWith(new RegExp(`${esc(SEFIN)}/nfse$`), 'socket hang up')
    bridge.on(new RegExp(`${esc(SEFIN)}/dps/DPS\\d{42}$`), () => ({ status: 200, body: { chaveAcesso: CHAVE } }), 'GET')
    bridge.on(new RegExp(`${esc(SEFIN)}/nfse/${CHAVE}$`), async () => ({
      status: 200,
      body: { chaveAcesso: CHAVE, nfseXmlGZipB64: await gzipB64(NFSE_XML) },
    }), 'GET')

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir-nfse`, { condicao })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ autorizada: true, chaveAcesso: CHAVE, status: 'emitida' })
    expect(r.body.xMotivo).toMatch(/recuperada/)
  })
})

describe('cancelamento no Fisco', () => {
  async function notaFaturada(): Promise<string> {
    const id = await criarNfseComDps()
    sefinAutoriza()
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir-nfse`, { condicao })
    expect(r.body.status, JSON.stringify(r.body)).toBe('emitida')
    return id
  }

  it('registra o evento e101101 assinado e estorna os títulos em aberto', async () => {
    const id = await notaFaturada()
    bridge.on(new RegExp(`${esc(SEFIN)}/nfse/${CHAVE}/eventos$`), async () => ({
      status: 201,
      body: { eventoXmlGZipB64: await gzipB64(EVENTO_XML), dataHoraProcessamento: '2026-11-29T16:00:02-03:00' },
    }), 'POST')

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, {
      motivo: 'Nota emitida com valor errado',
      cMotivo: 1,
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ fiscal: true, jaCancelada: false, protocolo: `EVT${CHAVE}101101001`, estorno: { contasCanceladas: 2 } })

    const pedido = await gunzipB64(JSON.parse(bridge.calls.at(-1)!.body).pedidoRegistroEventoXmlGZipB64)
    expect(pedido).toContain(`<infPedReg Id="PRE${CHAVE}101101">`)
    expect(pedido).toContain('<xMotivo>Nota emitida com valor errado</xMotivo>')
    expect(pedido).toContain('<CNPJAutor>14605209000193</CNPJAutor>')
    expect(pedido).toContain('<Signature')

    const nota = (await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).body.nota
    expect(nota).toMatchObject({ status: 'cancelada', protocolo_cancelamento: `EVT${CHAVE}101101001` })
    const fin = await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)
    expect(fin.body.contasReceber.map((c: { status: string }) => c.status)).toEqual(['cancelado', 'cancelado'])
  })

  it('justificativa curta → 400 sem chamar a Sefin', async () => {
    const id = await notaFaturada()
    const antes = bridge.calls.length
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'curta' })
    expect(r.status).toBe(400)
    expect(r.body.code).toBe('MOTIVO_INVALIDO')
    expect(bridge.calls.length).toBe(antes)
  })

  it('título com recebimento → 409 e a nota segue válida', async () => {
    const id = await notaFaturada()
    const fin = await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)
    const primeira = fin.body.contasReceber[0].id
    const pg = await t.api('PATCH', `/api/tenant/financeiro/receber/${primeira}/pagar`, { dataPagamento: '2026-12-10', valorPago: 750 })
    expect(pg.status, JSON.stringify(pg.body)).toBe(200)

    const antes = bridge.calls.length
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'Nota emitida com valor errado' })
    expect(r.status).toBe(409)
    expect(r.body.code).toBe('NOTA_TITULOS_BAIXADOS')
    expect(bridge.calls.length).toBe(antes)
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).body.nota.status).toBe('emitida')
  })

  it('E0840 (já cancelada na Sefin) → confirma na consulta e sincroniza o ERP', async () => {
    const id = await notaFaturada()
    bridge.on(new RegExp(`${esc(SEFIN)}/nfse/${CHAVE}/eventos$`), () => ({
      status: 400,
      body: { erros: [{ Codigo: 'E0840', Descricao: 'Evento já vinculado à NFS-e' }] },
    }), 'POST')
    bridge.on(new RegExp(`${esc(SEFIN)}/nfse/${CHAVE}/eventos/101101/1$`), async () => ({
      status: 200,
      body: { eventoXmlGZipB64: await gzipB64(EVENTO_XML) },
    }), 'GET')

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'Cancelada pelo portal nacional' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.jaCancelada).toBe(true)
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).body.nota.status).toBe('cancelada')
  })

  it('nota autorizada não pode ser excluída', async () => {
    const id = await notaFaturada()
    await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'curta' })
    // força status não-faturado para cobrir o caminho "autorizada sem financeiro"
    await t.env.DB_SHARED.prepare(`UPDATE notas_fiscais SET status = 'autorizada' WHERE id = ?`).bind(id).run()
    const r = await t.api('DELETE', `/api/tenant/faturamento/notas/${id}`)
    expect(r.status).toBe(400)
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).status).toBe(200)
  })
})
