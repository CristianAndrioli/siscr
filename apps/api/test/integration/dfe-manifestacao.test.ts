/**
 * Notas recebidas (Distribuição DF-e) e manifestação do destinatário, pela ponte simulada:
 * consolidação por chave, espera de 1 hora da Sefaz, ciência em lote com XML completo pela chave,
 * confirmação, regras de prazo/sequência e vínculo com a entrada da nota.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import PROC from '../fixtures/nfe-entrada-procNFe.xml?raw'
import { fakeBridge, type BridgeCall, type FakeBridge } from '../helpers/fakeBridge'
import { gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
const API = '/api/tenant/entrada'
const NS = 'xmlns="http://www.portalfiscal.inf.br/nfe"'

const CH_A = '35261211222333000181550010000045671000045675'
const CH_C = '35261211222333000181550010000045691000045698'
const CH_PROC = '41261111222333000181550010000045671000045675' // a do fixture (destinada à empresa de teste)

const diasAtras = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString()

const resNFe = (chave: string, p: { cSit?: string; dhRecbto?: string; vNF?: string } = {}) =>
  `<resNFe ${NS} versao="1.01"><chNFe>${chave}</chNFe><CNPJ>11222333000181</CNPJ><xNome>FORNECEDOR LTDA</xNome><IE>110042490114</IE>` +
  `<dhEmi>${p.dhRecbto ?? diasAtras(2)}</dhEmi><tpNF>1</tpNF><vNF>${p.vNF ?? '140.50'}</vNF><dhRecbto>${p.dhRecbto ?? diasAtras(2)}</dhRecbto>` +
  `<nProt>135260000123456</nProt><cSitNFe>${p.cSit ?? '1'}</cSitNFe></resNFe>`

const resCancelamento = (chave: string) =>
  `<resEvento ${NS} versao="1.01"><cOrgao>35</cOrgao><CNPJ>11222333000181</CNPJ><chNFe>${chave}</chNFe><dhEvento>${diasAtras(1)}</dhEvento>` +
  `<tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><xEvento>Cancelamento</xEvento><dhRecbto>${diasAtras(1)}</dhRecbto><nProt>135260000999999</nProt></resEvento>`

const procMinimo = (chave: string) =>
  `<nfeProc ${NS} versao="4.00"><NFe><infNFe Id="NFe${chave}"><ide><dhEmi>${diasAtras(2)}</dhEmi><tpNF>1</tpNF></ide>` +
  `<emit><CNPJ>11222333000181</CNPJ><xNome>FORNECEDOR LTDA</xNome><IE>110042490114</IE></emit><total><ICMSTot><vNF>140.50</vNF></ICMSTot></total></infNFe></NFe>` +
  `<protNFe versao="4.00"><infProt><chNFe>${chave}</chNFe><dhRecbto>${diasAtras(2)}</dhRecbto><nProt>135260000123456</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`

type Doc = [nsu: string, schema: string, xml: string]

async function retDist(docs: Doc[], p: { cStat?: string; ultNsu?: string; maxNsu?: string } = {}) {
  const zips = await Promise.all(docs.map(async ([nsu, schema, xml]) => `<docZip NSU="${nsu}" schema="${schema}">${await gzipB64(xml)}</docZip>`))
  const ult = p.ultNsu ?? docs.at(-1)?.[0] ?? '000000000000000'
  return (
    `<retDistDFeInt ${NS} versao="1.01"><tpAmb>2</tpAmb><cStat>${p.cStat ?? (docs.length ? '138' : '137')}</cStat><xMotivo>ok</xMotivo>` +
    `<ultNSU>${ult}</ultNSU><maxNSU>${p.maxNsu ?? ult}</maxNSU>${zips.length ? `<loteDistDFeInt>${zips.join('')}</loteDistDFeInt>` : ''}</retDistDFeInt>`
  )
}

/** Sefaz simulada: fila de respostas do distNSU, XML completo por chave e retorno dos eventos. */
function sefaz(p: {
  lotes?: string[]
  porChave?: Record<string, string>
  evento?: (call: BridgeCall) => Record<string, string>
}) {
  const lotes = [...(p.lotes ?? [])]
  bridge.on(/hom1\.nfe\.fazenda\.gov\.br\/NFeDistribuicaoDFe/, async (call) => {
    expect(call.body).toContain('<CNPJ>14605209000193</CNPJ>')
    const ch = call.body.match(/<consChNFe><chNFe>(\w+)<\/chNFe>/)?.[1]
    if (ch) {
      const xml = p.porChave?.[ch]
      return { body: xml ? await retDist([['000000000000090', 'procNFe_v4.00.xsd', xml]]) : await retDist([], { cStat: '137' }) }
    }
    return { body: lotes.shift() ?? (await retDist([])) }
  })
  bridge.on(/hom1\.nfe\.fazenda\.gov\.br\/NFeRecepcaoEvento4/, (call) => {
    const status = p.evento?.(call) ?? {}
    const chaves = [...call.body.matchAll(/<chNFe>(\w{44})<\/chNFe>/g)].map((m) => m[1]!)
    const tp = call.body.match(/<tpEvento>(\d+)<\/tpEvento>/)![1]
    const rets = chaves
      .map((ch) => `<retEvento versao="1.00"><infEvento><tpAmb>2</tpAmb><verAplic>AN</verAplic><cOrgao>91</cOrgao><cStat>${status[ch] ?? '135'}</cStat>` +
        `<xMotivo>Evento registrado e vinculado a NF-e</xMotivo><chNFe>${ch}</chNFe><tpEvento>${tp}</tpEvento><nSeqEvento>1</nSeqEvento>` +
        `<dhRegEvento>2026-12-31T10:00:05-03:00</dhRegEvento><nProt>891260000000001</nProt></infEvento></retEvento>`)
      .join('')
    return { body: `<retEnvEvento ${NS} versao="1.00"><idLote>1</idLote><tpAmb>2</tpAmb><verAplic>AN</verAplic><cOrgao>91</cOrgao><cStat>128</cStat><xMotivo>Lote processado</xMotivo>${rets}</retEnvEvento>` }
  })
}

const chamadas = (re: RegExp) => bridge.calls.filter((c) => re.test(c.targetUrl))

async function notas(status?: string) {
  return (await t.api('GET', `${API}/dfe/notas?empresaId=${t.empresaId}${status ? `&status=${status}` : ''}`)).body.notas as Array<Record<string, unknown>>
}
const nota = async (chave: string) => (await notas()).find((n) => n.chave_acesso === chave)!

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

describe('notas recebidas pela distribuição', () => {
  it('junta resumo, XML completo e cancelamento por chave; busca todos os lotes e depois espera 1 hora', async () => {
    sefaz({
      lotes: [
        await retDist([['000000000000001', 'resNFe_v1.01.xsd', resNFe(CH_A)], ['000000000000002', 'resNFe_v1.01.xsd', resNFe(CH_C)]], { maxNsu: '000000000000004' }),
        await retDist([['000000000000003', 'resEvento_v1.01.xsd', resCancelamento(CH_C)], ['000000000000004', 'procNFe_v4.00.xsd', PROC]]),
      ],
    })
    const r = await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ documentos_novos: 4, notas_novas: 3, ult_nsu: '000000000000004', ha_mais: false })
    expect(r.body.proxima_consulta_em).toEqual(expect.any(String))
    expect(chamadas(/NFeDistribuicaoDFe/)).toHaveLength(2)
    expect(chamadas(/NFeDistribuicaoDFe/)[1]!.body).toContain('<ultNSU>000000000000002</ultNSU>')

    const lista = await notas()
    expect(lista).toHaveLength(3)
    expect(await nota(CH_A)).toMatchObject({ situacao: 'autorizada', tem_xml_completo: false, emitente_ie: '110042490114', status: 'nova', manifestacao: null })
    expect(await nota(CH_C)).toMatchObject({ situacao: 'cancelada' })
    expect(await nota(CH_PROC)).toMatchObject({ tem_xml_completo: true, situacao: 'autorizada', emitente_cnpj: '11222333000181' })
    expect((await nota(CH_A)).prazo_ciencia).toEqual(expect.any(String))

    // Resumo antes da manifestação; completo quando já veio.
    const xmlA = await t.api('GET', `${API}/dfe/notas/${(await nota(CH_A)).id}/xml`)
    expect(xmlA.body).toContain('<resNFe')
    const xmlP = await t.api('GET', `${API}/dfe/notas/${(await nota(CH_PROC)).id}/xml`)
    expect(xmlP.body).toContain('<nfeProc')

    // Regra da Sefaz: sem documentos novos, nova consulta só depois de 1 hora (sem ir à Sefaz).
    const antes = bridge.calls.length
    const espera = await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect(espera.status).toBe(429)
    expect(espera.body.error).toMatch(/1 hora .* Próxima consulta liberada às/)
    expect(bridge.calls.length).toBe(antes)
    expect((await t.api('GET', `${API}/dfe/status?empresaId=${t.empresaId}`)).body.sync).toMatchObject({ ult_nsu: '000000000000004', ultimo_status: 'ok' })
  })

  it('656 (consumo indevido): guarda o NSU que a Sefaz informa e bloqueia por 1 hora', async () => {
    sefaz({ lotes: [await retDist([], { cStat: '656', ultNsu: '000000000000050', maxNsu: '000000000000050' })] })
    const r = await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect(r.status).toBe(200)
    expect(r.body.message).toMatch(/bloqueou novas consultas por 1 hora/)
    const sync = (await t.api('GET', `${API}/dfe/status?empresaId=${t.empresaId}`)).body.sync
    expect(sync).toMatchObject({ ult_nsu: '000000000000050', ultimo_status: 'erro', proxima_consulta_em: expect.any(String) })
    expect((await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })).status).toBe(429)
  })
})

describe('manifestação do destinatário', () => {
  async function sincronizar(docs: Doc[]) {
    sefaz({ lotes: [await retDist(docs)], porChave: { [CH_A]: procMinimo(CH_A) } })
    expect((await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })).status).toBe(200)
  }

  it('ciência em lote no Ambiente Nacional (pula a cancelada), baixa o XML completo e depois confirma', async () => {
    await sincronizar([['000000000000001', 'resNFe_v1.01.xsd', resNFe(CH_A)], ['000000000000002', 'resNFe_v1.01.xsd', resNFe(CH_C, { cSit: '3' })]])
    const a = await nota(CH_A)
    const c = await nota(CH_C)

    const r = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id, c.id], evento: 'ciencia' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.message).toBe('Ciência da operação: 1 de 2 nota(s) registrada(s). Veja o motivo das demais.')
    expect(r.body.resultados).toMatchObject([
      { id: a.id, ok: true, cStat: '135', xml_completo: true },
      { id: c.id, ok: false, message: expect.stringMatching(/ciência de NF-e cancelada/) },
    ])
    const ev = chamadas(/NFeRecepcaoEvento4/)
    expect(ev).toHaveLength(1)
    expect(ev[0]!.targetUrl).toBe('https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx')
    expect(ev[0]!.body).toContain(`<infEvento Id="ID210210${CH_A}01"><cOrgao>91</cOrgao><tpAmb>2</tpAmb><CNPJ>14605209000193</CNPJ>`)
    expect(ev[0]!.body).not.toContain(CH_C)
    expect(ev[0]!.body).toContain('<Signature')
    // Logo depois da ciência, o XML completo pela chave.
    expect(chamadas(/NFeDistribuicaoDFe/).at(-1)!.body).toContain(`<consChNFe><chNFe>${CH_A}</chNFe></consChNFe>`)
    expect(await nota(CH_A)).toMatchObject({ manifestacao: '210210', manifestacao_protocolo: '891260000000001', tem_xml_completo: true })
    expect((await t.api('GET', `${API}/dfe/notas/${a.id}/xml`)).body).toContain('<nfeProc')

    // Histórico com o XML do evento guardado.
    const det = (await t.api('GET', `${API}/dfe/notas/${a.id}`)).body
    expect(det.manifestacoes).toMatchObject([{ tipo_evento: '210210', sequencia: 1, cstat: '135', protocolo: '891260000000001', registrada: 1 }])

    // Confirmação (conclusiva) e as regras: ciência não cabe depois; não repete a vigente.
    const conf = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'confirmacao' })
    expect(conf.body).toMatchObject({ message: 'Confirmação da operação registrada.' })
    expect(chamadas(/NFeRecepcaoEvento4/).at(-1)!.body).toContain(`Id="ID210200${CH_A}01"`)
    expect((await nota(CH_A)).manifestacao).toBe('210200')
    const cienciaDepois = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'ciencia' })
    expect(cienciaDepois.status).toBe(400)
    expect(cienciaDepois.body.error).toMatch(/depois da manifestação conclusiva/)
    expect((await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'confirmacao' })).body.error).toMatch(/já está com/)

    // Mudança de ideia (Ajuste SINIEF 43/23): operação não realizada exige justificativa.
    const semJust = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'nao_realizada' })
    expect(semJust.body.error).toMatch(/Informe a justificativa/)
    const nr = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'nao_realizada', justificativa: 'Mercadoria recusada na entrega' })
    expect(nr.body.resultados[0]).toMatchObject({ ok: true })
    expect(chamadas(/NFeRecepcaoEvento4/).at(-1)!.body).toContain('<xJust>Mercadoria recusada na entrega</xJust>')
  })

  it('prazo: ciência só até 10 dias da autorização; a confirmação ainda vale e libera o XML', async () => {
    await sincronizar([['000000000000001', 'resNFe_v1.01.xsd', resNFe(CH_A, { dhRecbto: diasAtras(30) })]])
    const a = await nota(CH_A)
    const ciencia = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'ciencia' })
    expect(ciencia.status).toBe(400)
    expect(ciencia.body.error).toMatch(/prazo da ciência .* Registre direto a manifestação conclusiva/)
    expect(chamadas(/NFeRecepcaoEvento4/)).toHaveLength(0)
    const conf = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'confirmacao' })
    expect(conf.body.resultados[0]).toMatchObject({ ok: true, xml_completo: true })
  })

  it('recusa da Sefaz fica no histórico e não conta como manifestação', async () => {
    await sincronizar([['000000000000001', 'resNFe_v1.01.xsd', resNFe(CH_A)]])
    const a = await nota(CH_A)
    bridge.restore()
    bridge = fakeBridge(BRIDGE_URL)
    sefaz({ evento: () => ({ [CH_A]: '596' }) })
    const r = await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'ciencia' })
    expect(r.status).toBe(200)
    expect(r.body.resultados[0]).toMatchObject({ ok: false, cStat: '596', message: expect.stringMatching(/^Sefaz recusou: 596/) })
    expect((await nota(CH_A)).manifestacao).toBeNull()
    const det = (await t.api('GET', `${API}/dfe/notas/${a.id}`)).body
    expect(det.manifestacoes).toMatchObject([{ cstat: '596', registrada: 0 }])
    // A tentativa recusada não gasta a sequência.
    bridge.restore()
    bridge = fakeBridge(BRIDGE_URL)
    sefaz({})
    await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [a.id], evento: 'ciencia' })
    expect(chamadas(/NFeRecepcaoEvento4/).at(-1)!.body).toContain(`Id="ID210210${CH_A}01"`)
  })

  it('baixar XML pela chave: sem manifestação a Sefaz não libera; 656 bloqueia as consultas por chave', async () => {
    await sincronizar([['000000000000001', 'resNFe_v1.01.xsd', resNFe(CH_C)]])
    const c = await nota(CH_C)
    const r = await t.api('POST', `${API}/dfe/notas/${c.id}/baixar-xml`)
    expect(r.body).toMatchObject({ baixado: false, message: expect.stringMatching(/só libera o XML completo depois da manifestação/) })
    bridge.restore()
    bridge = fakeBridge(BRIDGE_URL)
    bridge.on(/NFeDistribuicaoDFe/, async () => ({ body: await retDist([], { cStat: '656' }) }))
    expect((await t.api('POST', `${API}/dfe/notas/${c.id}/baixar-xml`)).status).toBe(429)
    const bloqueada = await t.api('POST', `${API}/dfe/notas/${c.id}/baixar-xml`)
    expect(bloqueada.status).toBe(429)
    expect(bloqueada.body.error).toMatch(/20 por hora/)
  })
})

describe('entrada da nota recebida', () => {
  it('importar o XML completo marca a nota como importada e ligada à entrada; ignorar e reativar', async () => {
    sefaz({ lotes: [await retDist([['000000000000001', 'procNFe_v4.00.xsd', PROC], ['000000000000002', 'resNFe_v1.01.xsd', resNFe(CH_A)]])] })
    await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    const p = await nota(CH_PROC)
    const xml = (await t.api('GET', `${API}/dfe/notas/${p.id}/xml`)).body as string
    const fd = new FormData()
    fd.append('file', new File([xml], 'nota.xml', { type: 'application/xml' }))
    fd.append('empresaId', t.empresaId!)
    const imp = await t.api('POST', `${API}/nf-entradas/importar-xml`, fd)
    expect(imp.status, JSON.stringify(imp.body)).toBe(201)
    expect(await nota(CH_PROC)).toMatchObject({ status: 'importada', nf_entrada_id: imp.body.id })
    expect(await notas('importada')).toHaveLength(1)
    expect((await t.api('POST', `${API}/dfe/notas/${p.id}/status`, { status: 'ignorada' })).status).toBe(409)

    const a = await nota(CH_A)
    expect((await t.api('POST', `${API}/dfe/notas/${a.id}/status`, { status: 'ignorada' })).status).toBe(200)
    expect(await notas('ignorada')).toHaveLength(1)
    expect((await t.api('POST', `${API}/dfe/notas/${a.id}/status`, { status: 'nova' })).status).toBe(200)
  })

  it('pré-requisitos e notas de outra empresa', async () => {
    expect((await t.api('GET', `${API}/dfe/notas`)).status).toBe(400)
    expect((await t.api('GET', `${API}/dfe/notas/nao-existe`)).status).toBe(404)
    expect((await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: ['nao-existe'], evento: 'ciencia' })).status).toBe(404)
    expect((await t.api('POST', `${API}/dfe/notas/manifestar`, { ids: [], evento: 'ciencia' })).status).toBe(400)
    const semA1 = await seedTenant()
    expect((await semA1.api('POST', `${API}/dfe/consultar`, { empresaId: semA1.empresaId })).body.error).toMatch(/certificado A1/)
  })
})
