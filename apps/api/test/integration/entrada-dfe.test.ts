/**
 * Distribuição DFe (NF-e emitidas contra o CNPJ) pela ponte simulada, importação legada
 * por arquivo e vínculo manual de fornecedor.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import PROC from '../fixtures/nfe-entrada-procNFe.xml?raw'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
const API = '/api/tenant/entrada'

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

const RES_NFE =
  '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe"><chNFe>41261111222333000181550010000045671000045675</chNFe>' +
  '<CNPJ>11222333000181</CNPJ><xNome>FORNECEDOR LTDA</xNome><dhEmi>2026-11-20T09:15:00-03:00</dhEmi><vNF>140.50</vNF></resNFe>'

async function sefazDistribui(docs: Array<[string, string, string]>, cStat = '138') {
  const zips = await Promise.all(docs.map(async ([nsu, schema, xml]) => `<docZip NSU="${nsu}" schema="${schema}">${await gzipB64(xml)}</docZip>`))
  bridge.on(/NFeDistribuicaoDFe/, (call) => {
    expect(call.body).toContain('<CNPJ>14605209000193</CNPJ>')
    return {
      body: `<retDistDFeInt><cStat>${cStat}</cStat><xMotivo>ok</xMotivo><ultNSU>${docs.at(-1)?.[0] ?? '000000000000000'}</ultNSU><maxNSU>000000000000099</maxNSU><loteDistDFeInt>${zips.join('')}</loteDistDFeInt></retDistDFeInt>`,
    }
  })
}

describe('Distribuição DFe', () => {
  it('baixa os documentos, guarda o XML, avança o NSU e não duplica na consulta seguinte', async () => {
    await sefazDistribui([['000000000000011', 'resNFe_v1.01.xsd', RES_NFE]])
    const r = await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect(r.status, JSON.stringify(r.body)).toBe(200)

    const status = (await t.api('GET', `${API}/dfe/status?empresaId=${t.empresaId}`)).body.sync
    expect(status).toMatchObject({ ult_nsu: '000000000000011', ultimo_status: expect.any(String) })

    const docs = (await t.api('GET', `${API}/dfe/documentos?empresaId=${t.empresaId}`)).body.documentos
    expect(docs).toMatchObject([{ nsu: '000000000000011', tipo: 'resumo', emitente_cnpj: '11222333000181', valor_total: 140.5 }])

    const xml = await t.api('GET', `${API}/dfe/documentos/${docs[0].id}/xml`)
    expect(xml.body).toBe(RES_NFE)

    await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect((await t.api('GET', `${API}/dfe/documentos?empresaId=${t.empresaId}`)).body.documentos).toHaveLength(1)

    const st = await t.api('POST', `${API}/dfe/documentos/${docs[0].id}/status`, { status: 'ignorada' })
    expect(st.status).toBe(200)
    expect((await t.api('GET', `${API}/dfe/documentos?empresaId=${t.empresaId}&status=ignorada`)).body.documentos).toHaveLength(1)
  })

  it('falha da SEFAZ fica registrada no status da sincronização', async () => {
    bridge.on(/NFeDistribuicaoDFe/, () => ({ status: 500, body: 'erro' }))
    const r = await t.api('POST', `${API}/dfe/consultar`, { empresaId: t.empresaId })
    expect(r.status).toBe(502)
    expect((await t.api('GET', `${API}/dfe/status?empresaId=${t.empresaId}`)).body.sync).toMatchObject({ ultimo_status: 'erro' })
  })

  it('pré-requisitos: empresa, certificado e parâmetros', async () => {
    expect((await t.api('POST', `${API}/dfe/consultar`, { empresaId: 'nao-existe' })).status).toBe(404)
    const semA1 = await seedTenant()
    expect((await semA1.api('POST', `${API}/dfe/consultar`, { empresaId: semA1.empresaId })).body.error).toMatch(/certificado A1/)
    expect((await t.api('GET', `${API}/dfe/status`)).status).toBe(400)
    expect((await t.api('GET', `${API}/dfe/documentos`)).status).toBe(400)
    expect((await t.api('GET', `${API}/dfe/documentos/nao-existe/xml`)).status).toBe(404)
  })
})

describe('importação legada por arquivo e vínculo de fornecedor', () => {
  it('importa o arquivo (fornecedor criado automaticamente) e permite trocar o fornecedor', async () => {
    const fd = new FormData()
    fd.append('file', new File([PROC], 'nota.xml', { type: 'application/xml' }))
    fd.append('empresaId', t.empresaId!)
    const r = await t.api('POST', `${API}/nf-entradas/importar-xml`, fd)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body).toMatchObject({ fornecedor_criado: true })
    expect(r.body.contas_pagar_criadas).toHaveLength(2)

    const dup = await t.api('POST', `${API}/nf-entradas/importar-xml`, fd)
    expect(dup.status).toBe(409)

    const outro = crypto.randomUUID()
    await t.env.DB_SHARED.prepare(
      `INSERT INTO pessoas (id, tenant_id, tipo, tipo_cadastro, nome, cpf_cnpj, ativo, created_at) VALUES (?, ?, 'PJ', 'fornecedor', 'Outro Fornecedor', '11444777000161', 1, datetime('now'))`,
    ).bind(outro, t.tenantId).run()
    expect((await t.api('PATCH', `${API}/nf-entradas/${r.body.id}`, { fornecedorId: outro })).status).toBe(200)
    const nota = (await t.api('GET', `${API}/nf-entradas/${r.body.id}`)).body
    expect(nota.fornecedor_id ?? nota.nota?.fornecedor_id).toBe(outro)

    const cliente = await t.criarPessoa()
    expect((await t.api('PATCH', `${API}/nf-entradas/${r.body.id}`, { fornecedorId: cliente })).status).toBe(400)
    expect((await t.api('GET', `${API}/nf-entradas/nao-existe`)).status).toBe(404)
  })

  it('arquivo ausente ou de outra família', async () => {
    const semArquivo = new FormData()
    semArquivo.append('empresaId', t.empresaId!)
    expect((await t.api('POST', `${API}/nf-entradas/importar-xml`, semArquivo)).status).toBe(400)
    const nfse = new FormData()
    nfse.append('file', new File(['<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"/>'], 'n.xml'))
    nfse.append('empresaId', t.empresaId!)
    const r = await t.api('POST', `${API}/nf-entradas/importar-xml`, nfse)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/NFS-e/)
  })
})
