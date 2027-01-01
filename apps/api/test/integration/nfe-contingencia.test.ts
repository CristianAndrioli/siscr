/**
 * Contingência SVC da NF-e (tpEmis 6 = SVC-AN, para SP) com a Sefaz e o SVC simulados pela ponte:
 * ativar/desativar, XML e transmissão pelo SVC, envio sem resposta com número novo e a regularização
 * do número anterior (cancelar ou inutilizar), status do serviço.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
const FAT = '/api/tenant/faturamento'
const SVC_AN = /hom\.sefazvirtual\.fazenda\.gov\.br\/NFeAutorizacao4\//
const SP_AUT = /homologacao\.nfe\.fazenda\.sp\.gov\.br\/ws\/nfeautorizacao4/
const MOTIVO = 'Sefaz SP fora do ar desde as 10h (status 109)'

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

const retEnvi = (chave: string, cStat = '100', nProt = '335260000000001') =>
  `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retEnviNFe versao="4.00"><cStat>104</cStat><xMotivo>Lote processado</xMotivo>` +
  `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe><dhRecbto>2027-01-01T10:00:01-03:00</dhRecbto><nProt>${nProt}</nProt><cStat>${cStat}</cStat><xMotivo>Motivo ${cStat}</xMotivo></infProt></protNFe>` +
  `</retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>`

/** O servidor (regex da URL) autoriza o que receber. Guarda as chaves enviadas. */
function autoriza(alvo: RegExp, cStat = '100') {
  const chaves: string[] = []
  bridge.on(alvo, (call) => {
    const chave = call.body.match(/Id="NFe(\d{44})"/)![1]!
    chaves.push(chave)
    return { body: retEnvi(chave, cStat) }
  })
  return chaves
}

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

const nota = (id: string) =>
  t.env.DB_SHARED.prepare('SELECT * FROM notas_fiscais WHERE id = ?').bind(id).first<Record<string, unknown>>()

const ativar = (justificativa = MOTIVO) => t.api('POST', `${FAT}/nfe/contingencia/ativar`, { justificativa })

describe('estado da contingência', () => {
  it('ativa com justificativa (15+), mostra o SVC da UF e desativa', async () => {
    expect((await t.api('GET', `${FAT}/nfe/contingencia`)).body).toMatchObject({ ativa: false, uf: 'SP', tpEmis: 6, servidor: 'SVC-AN' })

    const curta = await ativar('Sefaz fora')
    expect(curta.status).toBe(400)
    expect(curta.body.error).toMatch(/15 caracteres/)

    const r = await ativar()
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ ativa: true, justificativa: MOTIVO, servidor: 'SVC-AN' })
    expect(r.body.inicio).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/)

    // Trocar o motivo mantém a data de entrada (dhCont).
    const r2 = await ativar('Sefaz SP sem previsão de retorno (109)')
    expect(r2.body.inicio).toBe(r.body.inicio)

    const d = await t.api('POST', `${FAT}/nfe/contingencia/desativar`, {})
    expect(d.body).toMatchObject({ ativa: false, inicio: null, justificativa: null })
  })
})

describe('emissão no SVC', () => {
  it('gera o XML com tpEmis 6, dhCont e xJust e transmite ao SVC-AN', async () => {
    const { inicio } = (await ativar()).body
    const n = await criarNfe()
    const p = await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)
    expect(p.status, JSON.stringify(p.body)).toBe(200)
    expect(p.body.chaveAcesso.charAt(34)).toBe('6')
    expect(p.body.message).toMatch(/contingência \(SVC-AN\)/)

    const xml = (await t.api('GET', `${FAT}/notas/${n.id}/xml`)).body as string
    expect(tag(xml, 'tpEmis')).toBe('6')
    expect(tag(xml, 'dhCont')).toBe(inicio)
    expect(tag(xml, 'xJust')).toBe(MOTIVO)
    expect(xml.indexOf('<dhCont>')).toBeGreaterThan(xml.indexOf('</verProc>'))
    const v = await t.api('POST', `${FAT}/notas/${n.id}/validar-xml`)
    expect(v.body, JSON.stringify(v.body)).toMatchObject({ ok: true })

    autoriza(SVC_AN)
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    expect(bridge.calls.some((c) => SVC_AN.test(c.targetUrl))).toBe(true)
    expect(bridge.calls.some((c) => SP_AUT.test(c.targetUrl))).toBe(false)
    expect(await nota(n.id)).toMatchObject({ tp_emis: 6, contingencia_justificativa: MOTIVO, status: 'emitida' })
    expect((await t.api('GET', `${FAT}/nfe/contingencia`)).body.emitidasNaContingencia).toBe(1)
  })

  it('XML gerado antes da contingência: a transmissão gera de novo com tpEmis 6', async () => {
    const n = await criarNfe()
    const antes = (await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)).body.chaveAcesso as string
    expect(antes.charAt(34)).toBe('1')
    await ativar()
    const chaves = autoriza(SVC_AN)
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    expect(chaves[0]!.charAt(34)).toBe('6')
    expect(chaves[0]).not.toBe(antes)
    // Mesmo número: o envio normal nem chegou a acontecer.
    expect(await nota(n.id)).toMatchObject({ numero: n.numero, chave_acesso: chaves[0], contingencia_anterior_numero: null })
  })

  it('SVC não ativado pela Sefaz (114): explica o motivo', async () => {
    await ativar()
    const n = await criarNfe()
    await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)
    autoriza(SVC_AN, '114')
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.status).toBe(400)
    expect(tx.body.error).toMatch(/SVC-AN rejeitou.*114.*não está ativo para a sua UF/)
  })

  it('cancelamento de nota do SVC vai ao SVC enquanto a contingência dura; depois, à Sefaz SP', async () => {
    await ativar()
    const n = await criarNfe()
    await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)
    autoriza(SVC_AN)
    expect((await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})).status).toBe(200)

    const urls: string[] = []
    bridge.on(/RecepcaoEvento4/i, (call) => {
      urls.push(call.targetUrl)
      return { body: `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>335260000000777</nProt></infEvento></retEvento></retEnvEvento>` }
    })
    const c1 = await t.api('POST', `${FAT}/notas/${n.id}/cancelar`, { motivo: 'Pedido cancelado pelo cliente' })
    expect(c1.status, JSON.stringify(c1.body)).toBe(200)
    expect(urls[0]).toMatch(/hom\.sefazvirtual\.fazenda\.gov\.br\/NFeRecepcaoEvento4/)

    // Outra nota do SVC cancelada depois do retorno: Sefaz SP.
    const n2 = await criarNfe()
    await t.api('POST', `${FAT}/notas/${n2.id}/preparar-xml`)
    expect((await t.api('POST', `${FAT}/notas/${n2.id}/transmitir`, {})).status).toBe(200)
    await t.api('POST', `${FAT}/nfe/contingencia/desativar`, {})
    const c2 = await t.api('POST', `${FAT}/notas/${n2.id}/cancelar`, { motivo: 'Pedido cancelado pelo cliente' })
    expect(c2.status, JSON.stringify(c2.body)).toBe(200)
    expect(urls[1]).toMatch(/homologacao\.nfe\.fazenda\.sp\.gov\.br\/ws\/nferecepcaoevento4/)
  })
})

describe('envio sem resposta', () => {
  /** Nota enviada à Sefaz SP sem resposta (ponte não respondeu, consulta também não). */
  async function semResposta() {
    const n = await criarNfe()
    const chave = (await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)).body.chaveAcesso as string
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.status).toBe(400)
    expect(tx.body.semResposta).toBe(true)
    expect(tx.body.error).toMatch(/entre em contingência/)
    return { ...n, chave }
  }

  it('fica marcada, aparece nas pendências e não deixa gerar outro XML no modo normal', async () => {
    const n = await semResposta()
    expect(await nota(n.id)).toMatchObject({ transmissao_sem_resposta: 1 })
    const est = (await t.api('GET', `${FAT}/nfe/contingencia`)).body
    expect(est.pendencias).toEqual([expect.objectContaining({ notaId: n.id, semResposta: true, numeroAnterior: null })])

    const p = await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml?force=1`)
    expect(p.status).toBe(400)
    expect(p.body.error).toMatch(/poderia duplicar/)

    // Consulta definitiva (não consta) tira a marca.
    bridge.on(/nfeconsultaprotocolo4/, () => ({ body: '<retConsSitNFe versao="4.00"><cStat>217</cStat><xMotivo>NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>' }))
    const c = await t.api('POST', `${FAT}/notas/${n.id}/consultar-situacao`)
    expect(c.status, JSON.stringify(c.body)).toBe(200)
    expect(await nota(n.id)).toMatchObject({ transmissao_sem_resposta: 0 })
  })

  it('em contingência sai com número novo; o anterior que não consta é inutilizado', async () => {
    const n = await semResposta()
    await ativar()
    const chaves = autoriza(SVC_AN)
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)

    const depois = (await nota(n.id))!
    expect(Number(depois.numero)).toBeGreaterThan(n.numero)
    expect(chaves[0]!.charAt(34)).toBe('6')
    expect(depois).toMatchObject({
      tp_emis: 6,
      transmissao_sem_resposta: 0,
      contingencia_anterior_numero: n.numero,
      contingencia_anterior_chave: n.chave,
      contingencia_anterior_situacao: 'pendente',
    })
    const est = (await t.api('GET', `${FAT}/nfe/contingencia`)).body
    expect(est.pendencias).toEqual([expect.objectContaining({ notaId: n.id, semResposta: false, numeroAnterior: n.numero })])

    // A Sefaz voltou: o número anterior não consta → inutiliza na Sefaz SP.
    await t.api('POST', `${FAT}/nfe/contingencia/desativar`, {})
    bridge.on(/homologacao\.nfe\.fazenda\.sp\.gov\.br\/ws\/nfeconsultaprotocolo4/, (call) => {
      expect(call.body).toContain(`<chNFe>${n.chave}</chNFe>`)
      return { body: '<retConsSitNFe versao="4.00"><cStat>217</cStat><xMotivo>NF-e não consta na base de dados da SEFAZ</xMotivo></retConsSitNFe>' }
    })
    bridge.on(/homologacao\.nfe\.fazenda\.sp\.gov\.br\/ws\/nfeinutilizacao4/, (call) => {
      expect(call.body).toContain(`<nNFIni>${n.numero}</nNFIni>`)
      return {
        body: `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retInutNFe versao="4.00"><infInut><tpAmb>2</tpAmb><cStat>102</cStat><xMotivo>Inutilização de número homologado</xMotivo><cUF>35</cUF><dhRecbto>2027-01-01T12:00:00-03:00</dhRecbto><nProt>135270000009876</nProt></infInut></retInutNFe></nfeResultMsg></soap:Body></soap:Envelope>`,
      }
    })
    const r = await t.api('POST', `${FAT}/notas/${n.id}/regularizar-contingencia`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ situacao: 'inutilizada', numeroAnterior: n.numero, protocolo: '135270000009876' })
    // A nota segue autorizada com o número novo.
    expect(await nota(n.id)).toMatchObject({ status: 'emitida', contingencia_anterior_situacao: 'inutilizada' })
    expect((await t.api('GET', `${FAT}/nfe/contingencia`)).body.pendencias).toEqual([])
    const inut = await t.env.DB_SHARED.prepare('SELECT numero_inicial, nota_fiscal_id FROM nfe_inutilizacoes WHERE tenant_id = ?').bind(t.tenantId).first()
    expect(inut).toMatchObject({ numero_inicial: n.numero, nota_fiscal_id: n.id })

    const de_novo = await t.api('POST', `${FAT}/notas/${n.id}/regularizar-contingencia`)
    expect(de_novo.status).toBe(400)
  })

  it('o anterior que foi autorizado é cancelado', async () => {
    const n = await semResposta()
    await ativar()
    autoriza(SVC_AN)
    expect((await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})).status).toBe(200)

    await t.api('POST', `${FAT}/nfe/contingencia/desativar`, {})
    bridge.on(/nfeconsultaprotocolo4/, () => ({
      body: `<retConsSitNFe versao="4.00"><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo><protNFe versao="4.00"><infProt><chNFe>${n.chave}</chNFe><dhRecbto>2027-01-01T09:00:00-03:00</dhRecbto><nProt>135270000001111</nProt><cStat>100</cStat></infProt></protNFe></retConsSitNFe>`,
    }))
    bridge.on(/nferecepcaoevento4/, (call) => {
      expect(call.body).toContain(`<chNFe>${n.chave}</chNFe>`)
      expect(call.body).toContain('<nProt>135270000001111</nProt>')
      expect(call.body).toContain('<tpEvento>110111</tpEvento>')
      return { body: `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>135270000002222</nProt></infEvento></retEvento></retEnvEvento>` }
    })
    const r = await t.api('POST', `${FAT}/notas/${n.id}/regularizar-contingencia`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ situacao: 'cancelada', protocolo: '135270000002222' })
    expect(await nota(n.id)).toMatchObject({ status: 'emitida', contingencia_anterior_situacao: 'cancelada', contingencia_anterior_protocolo: '135270000002222' })
  })

  it('nota do SVC sem resposta: com a contingência desligada, pede a consulta antes de gerar de novo', async () => {
    await ativar()
    const n = await criarNfe()
    await t.api('POST', `${FAT}/notas/${n.id}/preparar-xml`)
    const tx = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(tx.body.semResposta).toBe(true)
    expect(tx.body.error).toMatch(/SVC-AN não respondeu/)
    await t.api('POST', `${FAT}/nfe/contingencia/desativar`, {})
    const de_novo = await t.api('POST', `${FAT}/notas/${n.id}/transmitir`, {})
    expect(de_novo.status).toBe(400)
    expect(de_novo.body.error).toMatch(/pelo SVC-AN ficou sem resposta.*Consultar situação/)
  })
})

describe('status do serviço', () => {
  it('consulta a Sefaz SP e o SVC-AN', async () => {
    bridge.on(/nfestatusservico4/i, (call) => {
      expect(call.body).toContain('<cUF>35</cUF>')
      expect(call.body).toContain('<xServ>STATUS</xServ>')
      const svc = /sefazvirtual/.test(call.targetUrl)
      return {
        body:
          `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retConsStatServ versao="4.00"><tpAmb>2</tpAmb>` +
          (svc ? '<cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><tMed>1</tMed>' : '<cStat>109</cStat><xMotivo>Servico Paralisado sem Previsao</xMotivo><xObs>Manutencao</xObs>') +
          `</retConsStatServ></nfeResultMsg></soap:Body></soap:Envelope>`,
      }
    })
    const uf = await t.api('GET', `${FAT}/nfe/status-servico?alvo=uf`)
    expect(uf.status, JSON.stringify(uf.body)).toBe(200)
    expect(uf.body).toMatchObject({ cStat: '109', emOperacao: false, servidor: 'Sefaz da UF', xObs: 'Manutencao' })
    const svc = await t.api('GET', `${FAT}/nfe/status-servico?alvo=svc`)
    expect(svc.body).toMatchObject({ cStat: '107', emOperacao: true, servidor: 'SVC-AN', tMed: '1' })
    expect(bridge.calls.map((c) => c.targetUrl)).toEqual([
      'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
      'https://hom.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
    ])
  })
})
