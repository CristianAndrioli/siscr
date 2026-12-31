/**
 * Ciclo completo da NF-e (modelo 55) com a SEFAZ-SP simulada pela ponte:
 * criar → gerar/assinar XML → validar → transmitir e faturar → consultar → cancelar (110111).
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

async function criarNfe(opts: { uf?: string; codigoMunicipio?: string } = {}): Promise<string> {
  const cliente = await t.criarPessoa(opts)
  const r = await t.api('POST', '/api/tenant/faturamento/notas', {
    tipo: 'nfe',
    destinatarioId: cliente,
    naturezaOperacao: 'Venda',
    formaPagamento: '01',
    itens: [
      { descricao: 'Notebook', quantidade: 1, valorUnitario: 3000, ncm: '84713012', cfop: '5102', icmsCsosn: '102' },
      { descricao: 'Mouse', quantidade: 2, valorUnitario: 50, ncm: '84716053', cfop: '5102' },
    ],
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

async function gerarXml(id: string) {
  const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/preparar-xml`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body as { chaveAcesso: string; signed: boolean; xmlPath: string }
}

function sefazResponde(cStat: string, nProt = '135260000000001') {
  bridge.on(/nfeautorizacao4/, (call) => {
    const chave = call.body.match(/Id="NFe(\d{44})"/)![1]
    return {
      body:
        `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retEnviNFe versao="4.00">` +
        `<cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe>` +
        `<dhRecbto>2026-11-29T10:00:01-03:00</dhRecbto><nProt>${nProt}</nProt><cStat>${cStat}</cStat><xMotivo>Motivo ${cStat}</xMotivo>` +
        `</infProt></protNFe></retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>`,
    }
  })
}

describe('geração do XML', () => {
  it('gera chave, assina com o A1 e passa na confrontação local', async () => {
    const id = await criarNfe()
    const { chaveAcesso, signed } = await gerarXml(id)
    // cUF(35) AAMM CNPJ mod(55) série(001) nNF(9) tpEmis(1) cNF(8) DV
    expect(chaveAcesso).toMatch(/^35\d{4}1460520900019355001\d{9}1\d{8}\d$/)
    expect(signed).toBe(true)

    const v = await t.api('POST', `/api/tenant/faturamento/notas/${id}/validar-xml`)
    expect(v.status, JSON.stringify(v.body)).toBe(200)
    expect(v.body).toMatchObject({ ok: true, signed: true, errors: [] })

    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${id}/xml`)).body as string
    expect(tag(xml, 'vNF')).toBe('3100.00')
    expect(tag(xml, 'idDest')).toBe('1')

    const assinatura = await t.api('GET', `/api/tenant/faturamento/notas/${id}/verificacao-assinatura`)
    expect(assinatura.body).toMatchObject({ possuiAssinatura: true, valida: true })
  })

  it('antes de transmitir, o DANFE sai como prévia em PDF', async () => {
    const id = await criarNfe()
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}/pdf`)).body.error).toMatch(/Gere o XML/)
    await gerarXml(id)
    const r = await t.api('GET', `/api/tenant/faturamento/notas/${id}/pdf`)
    expect(r.status).toBe(200)
    expect(String(r.body).startsWith('%PDF-')).toBe(true)
  })

  it('destinatário de outra UF: operação interestadual com CFOP 6xxx', async () => {
    const id = await criarNfe({ uf: 'RJ', codigoMunicipio: '3304557' })
    await gerarXml(id)
    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${id}/xml`)).body as string
    expect(tag(xml, 'idDest')).toBe('2')
    expect(tag(xml, 'CFOP')).toBe('6102')
  })

  it('sem certificado A1 (fora do modo dev) não gera XML', async () => {
    const semA1 = await seedTenant()
    const cliente = await semA1.criarPessoa()
    const nota = await semA1.api('POST', '/api/tenant/faturamento/notas', {
      tipo: 'nfe', destinatarioId: cliente, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 10, ncm: '84713012', cfop: '5102' }],
    })
    const r = await semA1.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-xml`)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/certificado|A1/i)
  })

  it('cadastro incompleto: lista as pendências antes de gerar', async () => {
    const id = await criarNfe()
    await t.env.DB_SHARED.prepare(`UPDATE nota_fiscal_itens SET ncm = '12' WHERE nota_fiscal_id = ?`).bind(id).run()
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/preparar-xml`)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/NCM deve ter 8 dígitos/)
  })
})

describe('transmitir e faturar', () => {
  it('autorizada (100): protocolo, nfeProc e faturamento com saída de estoque registrada', async () => {
    const id = await criarNfe()
    const { chaveAcesso } = await gerarXml(id)
    sefazResponde('100')

    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir`, {
      condicao: { parcelas: 1, vencimento: '2026-12-29', intervalo_dias: 30 },
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ autorizada: true, protocolo: '135260000000001', status: 'emitida', faturamento: { ok: true, parcelasCriadas: 1 } })
    expect(bridge.healthPings).toBeGreaterThan(0) // acorda a ponte antes de transmitir

    const xml = (await t.api('GET', `/api/tenant/faturamento/notas/${id}/xml`)).body as string
    expect(xml).toContain('<nfeProc')
    const danfe = await t.api('GET', `/api/tenant/faturamento/notas/${id}/pdf`)
    expect(danfe.status).toBe(200)
    expect(String(danfe.body).startsWith('%PDF-')).toBe(true)
    expect(xml).toContain(`<chNFe>${chaveAcesso}</chNFe>`)

    const fin = await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)
    expect(fin.body.contasReceber.map((c: { valor: number }) => c.valor)).toEqual([3100])
  })

  it('rejeitada (539): nada é faturado', async () => {
    const id = await criarNfe()
    await gerarXml(id)
    sefazResponde('539')
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir`, {})
    expect(r.status).toBe(400)
    expect(r.body.cStat).toBe('539')
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}/financeiro`)).body.contasReceber).toEqual([])
  })

  it('duplicidade (204): recupera a autorização pela consulta de protocolo', async () => {
    const id = await criarNfe()
    const { chaveAcesso } = await gerarXml(id)
    sefazResponde('204')
    bridge.on(/nfeconsultaprotocolo4/, () => ({
      body: `<retConsSitNFe versao="4.00"><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><protNFe versao="4.00"><infProt><chNFe>${chaveAcesso}</chNFe><dhRecbto>2026-11-29T09:00:00-03:00</dhRecbto><nProt>135260000009999</nProt><cStat>100</cStat></infProt></protNFe></retConsSitNFe>`,
    }))
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir`, {})
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ autorizada: true, protocolo: '135260000009999', status: 'emitida' })
    expect(r.body.xMotivo).toMatch(/recuperada/)
  })
})

describe('cancelamento da NF-e (110111)', () => {
  it('evento registrado (135): cancela e estorna o faturamento', async () => {
    const id = await criarNfe()
    const { chaveAcesso } = await gerarXml(id)
    sefazResponde('100')
    await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir`, {})

    bridge.on(/nferecepcaoevento4/, (call) => {
      expect(call.body).toContain(`<chNFe>${chaveAcesso}</chNFe>`)
      expect(call.body).toContain('<tpEvento>110111</tpEvento>')
      expect(call.body).toContain('<nProt>135260000000001</nProt>')
      expect(call.body).toContain('<Signature')
      return {
        body: `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>135260000000777</nProt></infEvento></retEvento></retEnvEvento>`,
      }
    })
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/cancelar`, { motivo: 'Pedido cancelado pelo cliente' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ fiscal: true, protocolo: '135260000000777', estorno: { contasCanceladas: 1 } })
    expect((await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).body.nota.status).toBe('cancelada')
  })

  it('consulta de situação detecta cancelamento feito fora do sistema', async () => {
    const id = await criarNfe()
    const { chaveAcesso } = await gerarXml(id)
    sefazResponde('100')
    await t.api('POST', `/api/tenant/faturamento/notas/${id}/transmitir`, {})
    bridge.on(/nfeconsultaprotocolo4/, () => ({
      body:
        `<retConsSitNFe><cStat>101</cStat><xMotivo>Cancelamento homologado</xMotivo><protNFe><infProt><nProt>135260000000001</nProt><cStat>100</cStat></infProt></protNFe>` +
        `<procEventoNFe><evento><infEvento><chNFe>${chaveAcesso}</chNFe><tpEvento>110111</tpEvento></infEvento></evento><retEvento><infEvento><cStat>135</cStat><nProt>135260000000888</nProt></infEvento></retEvento></procEventoNFe></retConsSitNFe>`,
    }))
    const r = await t.api('POST', `/api/tenant/faturamento/notas/${id}/consultar-situacao`)
    expect(r.body).toMatchObject({ situacao: 'cancelada', atualizada: true, alteracoes: ['cancelamento sincronizado'] })
    const nota = (await t.api('GET', `/api/tenant/faturamento/notas/${id}`)).body.nota
    expect(nota).toMatchObject({ status: 'cancelada', protocolo_cancelamento: '135260000000888' })
  })
})
