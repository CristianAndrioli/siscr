import { afterEach, describe, expect, it } from 'vitest'
import { encryptA1Bundle } from '../../src/lib/certBlob'
import {
  buildDistDfeSoapEnvelope,
  consultarDistribuicaoDfe,
  extractDocMeta,
  parseRetDistDfe,
} from '../../src/lib/dfe/distribuicaoDfe'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { fakeEnv } from '../helpers/fakeEnv'
import { gzipB64 } from '../helpers/gzip'
import { makeTestPfx } from '../helpers/pfx'

const RES_NFE =
  '<resNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><chNFe>41261111222333000181550010000045671000045675</chNFe>' +
  '<CNPJ>11222333000181</CNPJ><xNome>FORNECEDOR LTDA</xNome><dhEmi>2026-11-20T09:15:00-03:00</dhEmi><vNF>140.50</vNF></resNFe>'
const PROC_NFE =
  '<nfeProc><NFe><infNFe Id="NFe41261111222333000181550010000045671000045675"><emit><CNPJ>11222333000181</CNPJ>' +
  '<xNome>FORNECEDOR LTDA</xNome></emit><dest><CNPJ>14605209000193</CNPJ><xNome>NOS</xNome></dest>' +
  '<ide><dhEmi>2026-11-20T09:15:00-03:00</dhEmi></ide><total><ICMSTot><vNF>140.50</vNF></ICMSTot></total></infNFe></NFe></nfeProc>'
const EVENTO =
  '<resEvento><cOrgao>41</cOrgao><CNPJ>11222333000181</CNPJ><chNFe>41261111222333000181550010000045671000045675</chNFe>' +
  '<dhEvento>2026-11-21T10:00:00-03:00</dhEvento><tpEvento>110111</tpEvento><xEvento>Cancelamento</xEvento></resEvento>'

async function retDistDfe(docs: Array<[nsu: string, schema: string, xml: string]>, cStat = '138') {
  const zips = await Promise.all(docs.map(async ([nsu, schema, xml]) => `<docZip NSU="${nsu}" schema="${schema}">${await gzipB64(xml)}</docZip>`))
  return (
    `<soap:Envelope><soap:Body><nfeDistDFeInteresseResponse><nfeDistDFeInteresseResult><retDistDFeInt versao="1.01">` +
    `<tpAmb>1</tpAmb><cStat>${cStat}</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000012</ultNSU>` +
    `<maxNSU>000000000000020</maxNSU><loteDistDFeInt>${zips.join('')}</loteDistDFeInt></retDistDFeInt>` +
    `</nfeDistDFeInteresseResult></nfeDistDFeInteresseResponse></soap:Body></soap:Envelope>`
  )
}

describe('NFeDistribuicaoDFe', () => {
  it('envelope com CNPJ limpo e último NSU com 15 dígitos', () => {
    const env = buildDistDfeSoapEnvelope({ tpAmb: 1, cUfAutor: 35, cnpj: '14.605.209/0001-93', ultNsu: '42' })
    expect(env).toContain('<distDFeInt xmlns="http://www.portalfiscal.inf.br/nfe" versao="1.01"><tpAmb>1</tpAmb><cUFAutor>35</cUFAutor><CNPJ>14605209000193</CNPJ><distNSU><ultNSU>000000000000042</ultNSU></distNSU></distDFeInt>')
    expect(env).toContain('nfeDistDFeInteresse')
  })

  it('lê lote: status, NSUs e documentos descompactados', async () => {
    const r = await parseRetDistDfe(await retDistDfe([['11', 'resNFe_v1.01.xsd', RES_NFE], ['12', 'procNFe_v4.00.xsd', PROC_NFE]]))
    expect(r).toMatchObject({ cStat: '138', ultNsu: '000000000000012', maxNsu: '000000000000020' })
    expect(r.documentos.map((d) => [d.nsu, d.schema])).toEqual([['11', 'resNFe_v1.01.xsd'], ['12', 'procNFe_v4.00.xsd']])
    expect(r.documentos[0]!.xml).toBe(RES_NFE)
  })

  it('137 (nenhum documento) e resposta sem cStat', async () => {
    expect((await parseRetDistDfe(await retDistDfe([], '137'))).documentos).toEqual([])
    await expect(parseRetDistDfe('<html/>')).rejects.toThrow(/sem cStat/)
  })

  it('metadados por tipo de documento', () => {
    expect(extractDocMeta('resNFe_v1.01.xsd', RES_NFE)).toMatchObject({
      tipo: 'resumo', chaveAcesso: '41261111222333000181550010000045671000045675', emitenteCnpj: '11222333000181',
      emitenteNome: 'FORNECEDOR LTDA', valorTotal: 140.5, dhEmissao: '2026-11-20T09:15:00-03:00',
    })
    // procNFe: emitente vem de <emit>, não do primeiro CNPJ do documento.
    expect(extractDocMeta('procNFe_v4.00.xsd', PROC_NFE)).toMatchObject({
      tipo: 'nfe_completa', chaveAcesso: '41261111222333000181550010000045671000045675', emitenteCnpj: '11222333000181', valorTotal: 140.5,
    })
    expect(extractDocMeta('resEvento_v1.01.xsd', EVENTO)).toMatchObject({ tipo: 'evento', dhEmissao: '2026-11-21T10:00:00-03:00', valorTotal: null })
  })
})

describe('consultarDistribuicaoDfe', () => {
  let bridge: FakeBridge
  afterEach(() => bridge?.restore())

  async function ambienteComCertificado() {
    const { env, r2 } = fakeEnv()
    const pfx = makeTestPfx()
    r2.set('a1', await encryptA1Bundle(env.CERT_BLOB_SECRET!, 't1', 'emp1', pfx.pfxBytes, pfx.password))
    return env
  }

  it('lê o A1 cifrado do R2, chama o Ambiente Nacional pela ponte e devolve o lote', async () => {
    const env = await ambienteComCertificado()
    bridge = fakeBridge('https://ponte.test')
    const resposta = await retDistDfe([['11', 'resNFe_v1.01.xsd', RES_NFE]])
    bridge.on(/NFeDistribuicaoDFe/i, () => ({ body: resposta }))
    const r = await consultarDistribuicaoDfe(env, 't1', {
      tpAmb: 1, cUfAutor: 35, cnpj: '14605209000193', ultNsu: '0', certScopeKey: 'emp1', a1ObjectKey: 'a1',
    })
    expect(r.documentos).toHaveLength(1)
    expect(bridge.calls[0]).toMatchObject({ hasCert: true })
    expect(bridge.calls[0]!.targetUrl).toMatch(/^https:\/\/www1\.nfe\.fazenda\.gov\.br/)
  })

  it('erros: sem segredo, sem certificado, escopo errado e HTTP da ponte', async () => {
    const env = await ambienteComCertificado()
    const base = { tpAmb: 2 as const, cUfAutor: 35, cnpj: '1', ultNsu: '0', certScopeKey: 'emp1', a1ObjectKey: 'a1' }
    await expect(consultarDistribuicaoDfe(fakeEnv({ CERT_BLOB_SECRET: '' }).env, 't1', base)).rejects.toThrow(/CERT_BLOB_SECRET/)
    await expect(consultarDistribuicaoDfe(env, 't1', { ...base, a1ObjectKey: 'nao-existe' })).rejects.toThrow(/não encontrado/)
    await expect(consultarDistribuicaoDfe(env, 't1', { ...base, certScopeKey: 'outra-empresa' })).rejects.toThrow()
    bridge = fakeBridge('https://ponte.test')
    bridge.on(/./, () => ({ status: 500, body: 'erro' }))
    await expect(consultarDistribuicaoDfe(env, 't1', base)).rejects.toThrow(/HTTP 500/)
  })
})
