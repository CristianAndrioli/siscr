/**
 * CNPJ alfanumérico (julho/2026) de ponta a ponta: cadastro, NF-e (chave com letras,
 * assinatura, transmissão, cancelamento) e NFS-e (DPS, chave nova da NT 009, cancelamento).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { calcularDvCnpj, chaveDfeValida } from '../../src/lib/documento'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { gunzipB64, gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

const CNPJ_ALFA = '12ABC34501DE35' // exemplo oficial da Receita Federal
const CNPJ_CLIENTE_ALFA = 'AB12CD34EF56' + calcularDvCnpj('AB12CD34EF56')

let t: TenantTest
let bridge: FakeBridge

beforeEach(async () => {
  t = await seedTenant({ comA1: true, cnpj: CNPJ_ALFA })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

describe('cadastros', () => {
  it('empresa: aceita máscara e minúsculas, grava normalizado; DV errado → 400', async () => {
    const ok = await t.api('POST', '/api/tenant/info/empresas', { razaoSocial: 'Filial Alfa LTDA', cnpj: '12.abc.345/0002-' + calcularDvCnpj('12ABC3450002').toLowerCase() })
    expect(ok.status, JSON.stringify(ok.body)).toBe(201)
    const row = await t.env.DB_SHARED.prepare('SELECT cnpj FROM empresas WHERE id = ?').bind(ok.body.id).first<{ cnpj: string }>()
    expect(row!.cnpj).toBe('12ABC3450002' + calcularDvCnpj('12ABC3450002'))
    const ruim = await t.api('POST', '/api/tenant/info/empresas', { razaoSocial: 'Ruim LTDA', cnpj: '12ABC34501DE36' })
    expect(ruim.status).toBe(400)
  })

  it('pessoa com CNPJ alfanumérico mascarado é gravada sem máscara', async () => {
    const r = await t.api('POST', '/api/tenant/cadastros/pessoas', {
      tipo: 'PJ', tipoCadastro: 'cliente', nome: 'Cliente Alfa', cpfCnpj: 'ab.12c.d34/ef56-' + CNPJ_CLIENTE_ALFA.slice(12),
    })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const row = await t.env.DB_SHARED.prepare('SELECT cpf_cnpj FROM pessoas WHERE id = ?').bind(r.body.id).first<{ cpf_cnpj: string }>()
    expect(row!.cpf_cnpj).toBe(CNPJ_CLIENTE_ALFA)
    expect((await t.api('POST', '/api/tenant/cadastros/pessoas', { tipo: 'PJ', tipoCadastro: 'cliente', nome: 'X', cpfCnpj: '12.345' })).status).toBe(400)
  })
})

describe('NF-e com emitente e destinatário de CNPJ alfanumérico', () => {
  it('chave com letras e DV ASCII, XML válido e assinado, transmissão e cancelamento', async () => {
    const cliente = await t.criarPessoa({ cpfCnpj: CNPJ_CLIENTE_ALFA })
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, itens: [{ descricao: 'Item', quantidade: 1, valorUnitario: 100, ncm: '84713012', cfop: '5102' }],
    })
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    const chave: string = prep.body.chaveAcesso
    expect(chave.slice(6, 20)).toBe(CNPJ_ALFA)
    expect(chaveDfeValida(chave)).toBe(true)

    const val = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/validar-xml`)
    expect(val.body, JSON.stringify(val.body)).toMatchObject({ ok: true, signed: true })
    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/xml`)).body as string
    expect(xml).toContain(`<emit><CNPJ>${CNPJ_ALFA}</CNPJ>`)
    expect(xml).toContain(`<dest><CNPJ>${CNPJ_CLIENTE_ALFA}</CNPJ>`)
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${nota.body.id}/verificacao-assinatura`)).body.valida).toBe(true)

    bridge.on(/nfeautorizacao4/, () => ({
      body: `<retEnviNFe><cStat>104</cStat><protNFe><infProt><chNFe>${chave}</chNFe><nProt>135260000000001</nProt><cStat>100</cStat><xMotivo>ok</xMotivo></infProt></protNFe></retEnviNFe>`,
    }))
    const tx = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/transmitir`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)

    bridge.on(/nferecepcaoevento4/, (call) => {
      expect(call.body).toContain(`<CNPJ>${CNPJ_ALFA}</CNPJ><chNFe>${chave}</chNFe>`)
      expect(call.body).toContain(`Id="ID110111${chave}01"`)
      return { body: '<retEnvEvento><retEvento><infEvento><cStat>135</cStat><xMotivo>ok</xMotivo><nProt>1</nProt></infEvento></retEvento></retEnvEvento>' }
    })
    const canc = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/cancelar`, { motivo: 'Teste de cancelamento com CNPJ alfa' })
    expect(canc.status, JSON.stringify(canc.body)).toBe(200)
  })
})

describe('NFS-e com prestador de CNPJ alfanumérico e chave da NT 009', () => {
  // cMun + ambGer + tpInsc + CNPJ(14) + nNFSe(13) + AAMM + série(5) + aleatório(4, com letras) + DV
  const CHAVE_NOVA = '3550308' + '2' + '2' + CNPJ_ALFA + '0000000000001' + '2612' + '00001' + 'X7K2' + '3'

  it('DPS com o CNPJ alfanumérico; chave nova (com letras) é gravada, consultada e cancelada', async () => {
    const tomador = await t.criarPessoa({ cpfCnpj: CNPJ_CLIENTE_ALFA })
    const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfse', destinatarioId: tomador, descricaoServico: 'Consultoria', itens: [{ descricao: 'Consultoria', quantidade: 1, valorUnitario: 800 }],
    })
    const prep = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-nfse`)
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)

    bridge.on(/\/nfse$/, async (call) => {
      const dps = await gunzipB64(JSON.parse(call.body).dpsXmlGZipB64)
      expect(dps).toContain(`<infDPS Id="DPS35503082${CNPJ_ALFA}`)
      expect(dps).toContain(`<prest><CNPJ>${CNPJ_ALFA}</CNPJ>`)
      expect(dps).toContain(`<toma><CNPJ>${CNPJ_CLIENTE_ALFA}</CNPJ>`)
      return { status: 201, body: { chaveAcesso: CHAVE_NOVA, nfseXmlGZipB64: await gzipB64(`<NFSe><infNFSe Id="NFS${CHAVE_NOVA}"/></NFSe>`) } }
    }, 'POST')
    const tx = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/transmitir-nfse`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    expect(tx.body.chaveAcesso).toBe(CHAVE_NOVA)

    bridge.on(new RegExp(`/nfse/${CHAVE_NOVA}/eventos$`), async (call) => {
      const pedido = await gunzipB64(JSON.parse(call.body).pedidoRegistroEventoXmlGZipB64)
      expect(pedido).toContain(`<infPedReg Id="PRE${CHAVE_NOVA}101101">`)
      expect(pedido).toContain(`<CNPJAutor>${CNPJ_ALFA}</CNPJAutor><chNFSe>${CHAVE_NOVA}</chNFSe>`)
      return { status: 201, body: { eventoXmlGZipB64: await gzipB64(`<evento><infEvento Id="EVT${CHAVE_NOVA}101101001"/></evento>`) } }
    }, 'POST')
    const canc = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/cancelar`, { motivo: 'Teste com chave alfanumérica' })
    expect(canc.status, JSON.stringify(canc.body)).toBe(200)
    expect(canc.body.fiscal).toBe(true)
  })
})
