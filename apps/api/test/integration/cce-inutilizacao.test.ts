/**
 * Carta de correção (110110) e inutilização de numeração da NF-e com a SEFAZ simulada pela ponte.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
const FAT = '/api/tenant/faturamento'

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

function autoriza() {
  bridge.on(/nfeautorizacao4/, (call) => {
    const chave = call.body.match(/Id="NFe(\d{44})"/)![1]
    return {
      body:
        `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>Lote processado</xMotivo>` +
        `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>2026-12-31T10:00:01-03:00</dhRecbto><nProt>135260000000001</nProt><cStat>100</cStat><xMotivo>Autorizado</xMotivo></infProt></protNFe>` +
        `</retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>`,
    }
  })
}

const retEvento = (cStat: string, nProt = '135260000000555') =>
  `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>${cStat}</cStat><xMotivo>Motivo ${cStat}</xMotivo><nProt>${nProt}</nProt><dhRegEvento>2026-12-31T11:00:00-03:00</dhRegEvento></infEvento></retEvento></retEnvEvento>`

const retInut = (cStat: string) =>
  `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retInutNFe versao="4.00"><infInut><tpAmb>2</tpAmb><verAplic>SP</verAplic><cStat>${cStat}</cStat><xMotivo>Motivo ${cStat}</xMotivo><cUF>35</cUF><dhRecbto>2026-12-31T12:00:00-03:00</dhRecbto><nProt>135260000009876</nProt></infInut></retInutNFe></nfeResultMsg></soap:Body></soap:Envelope>`

async function criarNfe(): Promise<{ id: string; numero: number }> {
  const cliente = await t.criarPessoa()
  const r = await t.api('POST', `${FAT}/notas`, {
    tipo: 'nfe', destinatarioId: cliente, naturezaOperacao: 'Venda', formaPagamento: '01',
    itens: [{ descricao: 'Mouse', quantidade: 1, valorUnitario: 50, ncm: '84716053', cfop: '5102', icmsCsosn: '102' }],
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const n = await t.env.DB_SHARED.prepare('SELECT numero FROM notas_fiscais WHERE id = ?').bind(r.body.id).first<{ numero: number }>()
  return { id: r.body.id, numero: n!.numero }
}

async function autorizada() {
  const n = await criarNfe()
  expect((await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)).status).toBe(200)
  autoriza()
  expect((await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})).status).toBe(200)
  return n
}

describe('carta de correção (CC-e)', () => {
  it('registra com sequência crescente, guarda o procEventoNFe e lista as cartas', async () => {
    const n = await autorizada()
    bridge.on(/nferecepcaoevento4/, () => ({ body: retEvento('135') }))
    const r1 = await t.api('POST', `${FAT}/notas/${n.id}/carta-correcao`, { texto: 'Onde se lê Rua A, 10, leia-se Rua B, 50.' })
    expect(r1.status, JSON.stringify(r1.body)).toBe(201)
    expect(r1.body.carta).toMatchObject({ sequencia: 1, protocolo: '135260000000555', cstat: '135' })
    const envio = bridge.calls.find((c) => /nferecepcaoevento4/.test(c.targetUrl ?? '') && c.body.includes('110110'))!
    expect(envio.body).toContain('<tpEvento>110110</tpEvento><nSeqEvento>1</nSeqEvento>')
    expect(envio.body).toContain('<xCorrecao>Onde se lê Rua A, 10, leia-se Rua B, 50.</xCorrecao>')
    expect(envio.body).toContain('<Signature')

    const r2 = await t.api('POST', `${FAT}/notas/${n.id}/carta-correcao`, { texto: 'Onde se lê Rua A, 10, leia-se Rua B, 50. Volumes: 2 caixas.' })
    expect(r2.body.carta.sequencia).toBe(2)
    const lista = await t.api('GET', `${FAT}/notas/${n.id}/cartas-correcao`)
    expect(lista.body.cartas.map((c: { sequencia: number }) => c.sequencia)).toEqual([1, 2])
    const xml = await t.api('GET', `${FAT}/notas/${n.id}/cartas-correcao/2/xml`)
    expect(xml.status).toBe(200)
    expect(String(xml.body)).toContain('<procEventoNFe')
    expect(String(xml.body)).toContain('<nSeqEvento>2</nSeqEvento>')
  })

  it('rejeição da Sefaz não registra; texto curto e nota não autorizada são recusados', async () => {
    const n = await autorizada()
    bridge.on(/nferecepcaoevento4/, () => ({ body: retEvento('594') }))
    const rej = await t.api('POST', `${FAT}/notas/${n.id}/carta-correcao`, { texto: 'Correção de transporte da nota' })
    expect(rej.status).toBe(400)
    expect(rej.body.error).toMatch(/594/)
    expect((await t.api('GET', `${FAT}/notas/${n.id}/cartas-correcao`)).body.cartas).toEqual([])
    expect((await t.api('POST', `${FAT}/notas/${n.id}/carta-correcao`, { texto: 'curto' })).body.error).toMatch(/15 a 1000/)

    const rascunho = await criarNfe()
    expect((await t.api('POST', `${FAT}/notas/${rascunho.id}/carta-correcao`, { texto: 'Correção de transporte da nota' })).body.error).toMatch(/autorizada/)
  })
})

describe('inutilização de numeração', () => {
  it('rascunho excluído vira número pulado; inutilizar a faixa tira o buraco e guarda o XML', async () => {
    const a = await criarNfe()
    const b = await criarNfe()
    const c = await criarNfe()
    expect((await t.api('DELETE', `${FAT}/notas/${b.id}`)).status).toBe(200)
    const antes = await t.api('GET', `${FAT}/nfe/inutilizacao`)
    expect(antes.body).toMatchObject({ serie: '1', ambiente: 2, ultimoNumero: c.numero, faixas: [{ inicio: b.numero, fim: b.numero }] })
    expect(a.numero).toBeLessThan(b.numero)

    // Faixa que inclui número de nota do sistema → recusa sem ir à Sefaz.
    const ocupada = await t.api('POST', `${FAT}/nfe/inutilizacao`, { serie: '1', inicio: a.numero, fim: b.numero, justificativa: 'Números pulados por rascunho excluído' })
    expect(ocupada.status).toBe(400)
    expect(ocupada.body.error).toMatch(/notas do sistema/)

    bridge.on(/nfeinutilizacao4/, () => ({ body: retInut('102') }))
    const r = await t.api('POST', `${FAT}/nfe/inutilizacao`, { serie: '1', inicio: b.numero, fim: b.numero, justificativa: 'Número pulado por rascunho excluído' })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.inutilizacao).toMatchObject({ numero_inicial: b.numero, numero_final: b.numero, protocolo: '135260000009876' })
    const envio = bridge.calls.find((x) => /nfeinutilizacao4/.test(x.targetUrl ?? ''))!
    expect(envio.body).toContain(`<nNFIni>${b.numero}</nNFIni><nNFFin>${b.numero}</nNFFin>`)
    expect(envio.body).toContain('<xServ>INUTILIZAR</xServ>')
    expect(envio.body).toContain('<Signature')

    const depois = await t.api('GET', `${FAT}/nfe/inutilizacao`)
    expect(depois.body.faixas).toEqual([])
    expect(depois.body.inutilizacoes).toHaveLength(1)
    const xml = await t.api('GET', `${FAT}/nfe/inutilizacao/${r.body.inutilizacao.id}/xml`)
    expect(String(xml.body)).toContain('<procInutNFe')
    // A mesma faixa de novo → recusa local.
    expect((await t.api('POST', `${FAT}/nfe/inutilizacao`, { serie: '1', inicio: b.numero, fim: b.numero, justificativa: 'Número pulado por rascunho excluído' })).body.error).toMatch(/já foi inutilizada/)
  })

  it('número de uma nota nunca autorizada: a nota fica inutilizada; autorizada não pode', async () => {
    const n = await criarNfe()
    bridge.on(/nfeinutilizacao4/, () => ({ body: retInut('102') }))
    const r = await t.api('POST', `${FAT}/notas/${n.id}/inutilizar`, { justificativa: 'Nota emitida com erro e substituída' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const nota = await t.env.DB_SHARED.prepare('SELECT status FROM notas_fiscais WHERE id = ?').bind(n.id).first<{ status: string }>()
    expect(nota!.status).toBe('inutilizada')
    expect((await t.api('POST', `${FAT}/notas/${n.id}/inutilizar`, { justificativa: 'Nota emitida com erro e substituída' })).body.error).toMatch(/já foi inutilizado/)

    const aut = await autorizada()
    expect((await t.api('POST', `${FAT}/notas/${aut.id}/inutilizar`, { justificativa: 'Nota emitida com erro e substituída' })).body.error).toMatch(/use o cancelamento/)
  })

  it('rejeição da Sefaz não registra; faixa à frente da numeração faz o próximo número pular', async () => {
    await criarNfe()
    bridge.on(/nfeinutilizacao4/, () => ({ body: retInut('241') }))
    const rej = await t.api('POST', `${FAT}/nfe/inutilizacao`, { serie: '1', inicio: 50, fim: 60, justificativa: 'Faixa reservada por engano no sistema' })
    expect(rej.status).toBe(400)
    expect(rej.body.error).toMatch(/241/)
    expect((await t.api('GET', `${FAT}/nfe/inutilizacao`)).body.inutilizacoes).toEqual([])

    bridge.on(/nfeinutilizacao4/, () => ({ body: retInut('102') }))
    expect((await t.api('POST', `${FAT}/nfe/inutilizacao`, { serie: '1', inicio: 50, fim: 60, justificativa: 'Faixa reservada por engano no sistema' })).status).toBe(201)
    const prox = await t.env.DB_SHARED.prepare('SELECT nfe_proximo_numero FROM empresas WHERE id = ?').bind(t.empresaId).first<{ nfe_proximo_numero: number }>()
    expect(prox!.nfe_proximo_numero).toBe(61)
    // Os números entre a última nota e a faixa (2 a 49) aparecem como pulados.
    expect((await t.api('GET', `${FAT}/nfe/inutilizacao`)).body.faixas).toEqual([{ inicio: 2, fim: 49 }])
  })
})
