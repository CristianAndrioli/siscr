/**
 * Substituição de NFS-e no Sistema Nacional, com a Sefin simulada: a substituta leva o grupo subst e a
 * competência da original; autorizada, a original vira substituída e os títulos passam para a substituta.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { gunzipB64, gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

const FAT = '/api/tenant/faturamento'
let t: TenantTest
let bridge: FakeBridge
let seq = 0
const chave = (n: number) => '3550308' + '2' + '2' + '14605209000193' + String(n).padStart(13, '0') + '2612' + '123456789' + '0'

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

/** Sefin autoriza devolvendo a NFS-e com a DPS enviada dentro (como a de verdade). */
function sefinAutoriza() {
  bridge.on(/\/nfse$/, async (call) => {
    const dps = (await gunzipB64(JSON.parse(call.body).dpsXmlGZipB64)).replace(/^<\?xml[^?]*\?>/, '')
    seq++
    const ch = chave(1000 + seq)
    // Como a Sefin: substituta (DPS com subst) sai com cStat 101.
    const cStat = dps.includes('<subst>') ? '101' : '100'
    const nfse = `<NFSe versao="1.02" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${ch}"><nNFSe>${seq}</nNFSe><cStat>${cStat}</cStat>${dps}</infNFSe></NFSe>`
    return { status: 201, body: { chaveAcesso: ch, nfseXmlGZipB64: await gzipB64(nfse), dataHoraProcessamento: '2027-01-05T10:00:00-03:00' } }
  }, 'POST')
}

async function nfseAutorizada(): Promise<{ id: string; chave: string }> {
  const r = await t.api('POST', `${FAT}/notas`, {
    tipo: 'nfse', destinatarioId: await t.criarPessoa(), descricaoServico: 'Desenvolvimento de sistemas', aliquotaIss: 2,
    itens: [{ descricao: 'Desenvolvimento de sistemas', quantidade: 1, valorUnitario: 1500 }],
  })
  expect((await t.api('POST', `${FAT}/notas/${r.body.id}/preparar-nfse`)).status).toBe(200)
  sefinAutoriza()
  const tx = await t.api('POST', `${FAT}/notas/${r.body.id}/transmitir-nfse`, { condicao: { parcelas: 2, vencimento: '2027-02-10', intervalo_dias: 30 } })
  expect(tx.status, JSON.stringify(tx.body)).toBe(200)
  return { id: r.body.id, chave: tx.body.chaveAcesso }
}

const titulos = async (notaId: string) =>
  (
    await t.env.DB_SHARED.prepare("SELECT valor, status FROM contas_receber WHERE tenant_id = ? AND nota_fiscal_id = ? AND status != 'cancelado' ORDER BY vencimento").bind(t.tenantId, notaId).all<{ valor: number; status: string }>()
  ).results!.map((c) => c.valor)

describe('substituição de NFS-e', () => {
  it('Simples: valor travado; substituta com subst e competência da original; títulos transferidos', async () => {
    const o = await nfseAutorizada()
    expect(await titulos(o.id)).toEqual([750, 750])
    const dpsOriginal = await gunzipB64(JSON.parse(bridge.calls.find((c) => /\/nfse$/.test(c.targetUrl))!.body).dpsXmlGZipB64)
    const dCompet = dpsOriginal.match(/<dCompet>([^<]+)<\/dCompet>/)![1]

    const info = await t.api('GET', `${FAT}/notas/${o.id}/substituicao`)
    expect(info.status, JSON.stringify(info.body)).toBe(200)
    expect(info.body).toMatchObject({ travados: ['competencia', 'tomador', 'valor'], opSimpNacOriginal: 3, original: { valor: 1500, competencia: dCompet, chave: o.chave } })

    expect((await t.api('POST', `${FAT}/notas/${o.id}/substituir`, { cMotivo: '99' })).body.error).toMatch(/E0078/)
    expect((await t.api('POST', `${FAT}/notas/${o.id}/substituir`, { cMotivo: '99', xMotivo: 'Descrição do serviço corrigida', valor: 1600 })).body.error).toMatch(/E0063/)
    const s = await t.api('POST', `${FAT}/notas/${o.id}/substituir`, {
      cMotivo: '99', xMotivo: 'Descrição do serviço corrigida', descricaoServico: 'Desenvolvimento de sistemas — módulo financeiro',
    })
    expect(s.status, JSON.stringify(s.body)).toBe(201)
    expect((await t.api('POST', `${FAT}/notas/${o.id}/substituir`, { cMotivo: '01' })).status).toBe(409) // já em andamento

    expect((await t.api('POST', `${FAT}/notas/${s.body.id}/preparar-nfse`)).status).toBe(200)
    sefinAutoriza()
    const tx = await t.api('POST', `${FAT}/notas/${s.body.id}/transmitir-nfse`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    const dps = await gunzipB64(JSON.parse(bridge.calls.filter((c) => /\/nfse$/.test(c.targetUrl)).at(-1)!.body).dpsXmlGZipB64)
    expect(dps).toContain(`<subst><chSubstda>${o.chave}</chSubstda><cMotivo>99</cMotivo><xMotivo>Descrição do serviço corrigida</xMotivo></subst>`)
    expect(dps).toContain(`<dCompet>${dCompet}</dCompet>`)
    expect(dps).toContain('<xDescServ>Desenvolvimento de sistemas — módulo financeiro</xDescServ>')
    expect(dps).toContain('<vServ>1500.00</vServ>')
    expect(tx.body.faturamento).toMatchObject({ ok: true, parcelasCriadas: 0, substituicao: { titulosTransferidos: 2 } })

    const original = await t.env.DB_SHARED.prepare('SELECT status, substituida_por_id, motivo_cancelamento FROM notas_fiscais WHERE id = ?').bind(o.id).first()
    expect(original).toMatchObject({ status: 'cancelada', substituida_por_id: s.body.id })
    expect(String(original!.motivo_cancelamento)).toMatch(/Substituída pela NFS-e/)
    expect(await titulos(o.id)).toEqual([])
    expect(await titulos(s.body.id)).toEqual([750, 750])
    const sub = await t.env.DB_SHARED.prepare('SELECT status, cstat_ultimo, xmotivo_ultimo FROM notas_fiscais WHERE id = ?').bind(s.body.id).first<{ status: string; cstat_ultimo: string; xmotivo_ultimo: string }>()
    expect(sub).toMatchObject({ status: 'emitida', cstat_ultimo: '101' })
    expect(sub!.xmotivo_ultimo).toMatch(/substituição/)
    expect(tx.body.cStat).toBe('101')
    const orig = await t.env.DB_SHARED.prepare('SELECT cstat_ultimo FROM notas_fiscais WHERE id = ?').bind(o.id).first<{ cstat_ultimo: string }>()
    expect(orig!.cstat_ultimo).toBe('100')
    expect((await t.api('GET', `${FAT}/notas/${o.id}/substituicao`)).body.error).toMatch(/já foi substituída/)
    expect((await t.api('GET', `${FAT}/notas/${o.id}/pdf`)).status).toBe(200)
  })

  it('não optante: pode mudar o valor (nota de um item); títulos sem recebimento são refeitos', async () => {
    await t.env.DB_SHARED.prepare("UPDATE empresas SET regime_tributario = 'lucro_presumido', crt = '3' WHERE id = ?").bind(t.empresaId).run()
    const o = await nfseAutorizada()
    const info = await t.api('GET', `${FAT}/notas/${o.id}/substituicao`)
    expect(info.body.travados).toEqual(['competencia', 'codigoServico', 'localPrestacao'])
    expect((await t.api('POST', `${FAT}/notas/${o.id}/substituir`, { cMotivo: '99', xMotivo: 'Valor do serviço corrigido', codigoServico: '170101' })).body.error).toMatch(/E0059/)
    const s = await t.api('POST', `${FAT}/notas/${o.id}/substituir`, { cMotivo: '99', xMotivo: 'Valor do serviço corrigido', valor: 1600 })
    expect(s.status, JSON.stringify(s.body)).toBe(201)
    expect((await t.api('POST', `${FAT}/notas/${s.body.id}/preparar-nfse`)).status).toBe(200)
    sefinAutoriza()
    const tx = await t.api('POST', `${FAT}/notas/${s.body.id}/transmitir-nfse`, { condicao: { parcelas: 1, vencimento: '2027-02-10', intervalo_dias: 30 } })
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    expect(tx.body.faturamento).toMatchObject({ ok: true, parcelasCriadas: 1 })
    expect(await titulos(o.id)).toEqual([]) // estornados
    expect(await titulos(s.body.id)).toEqual([1600])
  })

  it('só NFS-e autorizada pode ser substituída', async () => {
    const r = await t.api('POST', `${FAT}/notas`, { tipo: 'nfse', destinatarioId: await t.criarPessoa(), descricaoServico: 'X', itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 10 }] })
    expect((await t.api('GET', `${FAT}/notas/${r.body.id}/substituicao`)).body.error).toMatch(/autorizada/)
  })
})
