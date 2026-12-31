import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  buildNfeAutorizacaoSoapEnvelope,
  buildProcNfeXml,
  enviarNfeAutorizacao,
  extractNfeElement,
  parseRetEnviNFe,
  resolveAutorizacaoUrl,
} from '../../../src/lib/nfe/autorizacaoNfe'
import { buildNfeXmlUnsigned } from '../../../src/lib/nfe/buildNfeXml'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import { verificarAssinaturaNfeXml } from '../../../src/lib/nfe/verifyNfeSignature'
import { validateNfeXmlDocumento } from '../../../src/lib/nfe/validateNfeXmlDocumento'
import { fakeBridge, type FakeBridge } from '../../helpers/fakeBridge'
import { fakeEnv } from '../../helpers/fakeEnv'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { nfeInput } from '../../helpers/nfeInput'

const CHAVE = '35261114605209000193550010000000121000000123'
let pfx: TestPfx
let assinado: string

beforeAll(async () => {
  pfx = makeTestPfx()
  assinado = await signNfeXmlWithA1(buildNfeXmlUnsigned(nfeInput()), CHAVE, pfx.pfxBytes, pfx.password)
})

describe('signNfeXmlWithA1 + verificarAssinaturaNfeXml', () => {
  it('assinatura enveloped sem prefixo ds:, referenciando o infNFe, válida e aceita pelo validador local', async () => {
    expect(assinado).toMatch(/<\/infNFe><Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">/)
    expect(assinado).toContain(`<Reference URI="#NFe${CHAVE}">`)
    expect(assinado).not.toContain('ds:')
    expect(validateNfeXmlDocumento(assinado).ok).toBe(true)
    const v = await verificarAssinaturaNfeXml(assinado)
    expect(v).toMatchObject({
      possuiAssinatura: true,
      valida: true,
      signatureMethod: 'http://www.w3.org/2000/09/xmldsig#rsa-sha1',
    })
  })

  it('conteúdo alterado depois de assinar → inválida', async () => {
    const v = await verificarAssinaturaNfeXml(assinado.replace('<vNF>125.00</vNF>', '<vNF>1.00</vNF>'))
    expect(v.possuiAssinatura).toBe(true)
    expect(v.valida).toBe(false)
  })

  it('XML sem assinatura ou que não é NF-e', async () => {
    expect((await verificarAssinaturaNfeXml(buildNfeXmlUnsigned(nfeInput()))).possuiAssinatura).toBe(false)
    expect((await verificarAssinaturaNfeXml('<CTe/>')).mensagem).toMatch(/não é uma NF-e/)
  })

  it('erros de entrada: senha errada, PFX corrompido, raiz errada, chave que não bate com o Id', async () => {
    const xml = buildNfeXmlUnsigned(nfeInput())
    await expect(signNfeXmlWithA1(xml, CHAVE, pfx.pfxBytes, 'errada')).rejects.toThrow(/Senha do certificado A1 incorreta/)
    await expect(signNfeXmlWithA1(xml, CHAVE, new Uint8Array([1, 2, 3]).buffer, 'x')).rejects.toThrow(/PKCS#12 inválido/)
    await expect(signNfeXmlWithA1('<CTe/>', CHAVE, pfx.pfxBytes, pfx.password)).rejects.toThrow(/raiz NFe/)
    await expect(signNfeXmlWithA1(xml, '1'.repeat(44), pfx.pfxBytes, pfx.password)).rejects.toThrow(/não encontrado/)
  })
})

describe('envelope e protocolo de autorização (NFeAutorizacao4)', () => {
  it('envelope SOAP 1.2 com lote síncrono e só o elemento NFe (sem declaração XML)', () => {
    const env = buildNfeAutorizacaoSoapEnvelope(assinado, '123')
    expect(env).toContain('<enviNFe xmlns="http://www.portalfiscal.inf.br/nfe" versao="4.00"><idLote>000000000000123</idLote><indSinc>1</indSinc><NFe')
    expect(env.match(/<\?xml/g)).toHaveLength(1)
    expect(extractNfeElement(assinado)).toMatch(/^<NFe[\s\S]*<\/NFe>$/)
    expect(() => extractNfeElement('<CTe/>')).toThrow(/sem elemento <NFe>/)
  })

  it('URLs por UF e ambiente; UF sem mapeamento é erro explícito', () => {
    expect(resolveAutorizacaoUrl('sp', 1)).toBe('https://nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx')
    expect(resolveAutorizacaoUrl('SP', 2)).toContain('homologacao.nfe.fazenda.sp.gov.br')
    expect(() => resolveAutorizacaoUrl('PR', 2)).toThrow(/UF PR ainda não tem URL/)
  })

  const prot = (cStat: string) =>
    `<protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${CHAVE}</chNFe><dhRecbto>2026-11-29T10:00:01-03:00</dhRecbto>` +
    `<nProt>135260000000001</nProt><cStat>${cStat}</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>`
  const ret = (inner: string, cStatLote = '104') =>
    `<soap:Envelope><soap:Body><nfeResultMsg><retEnviNFe><cStat>${cStatLote}</cStat><xMotivo>Lote processado</xMotivo>${inner}</retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>`

  it('100 → autorizada com protocolo e nfeProc (NFe assinada + protNFe)', () => {
    const r = parseRetEnviNFe(ret(prot('100')), assinado)
    expect(r).toMatchObject({ autorizada: true, cStat: '100', nProt: '135260000000001', dhRecbto: '2026-11-29T10:00:01-03:00' })
    expect(r.procNfeXml).toMatch(/^<\?xml[^>]*\?><nfeProc xmlns="http:\/\/www\.portalfiscal\.inf\.br\/nfe" versao="4\.00"><NFe[\s\S]*<\/NFe><protNFe/)
  })

  it('150 (fora de prazo) também autoriza', () => {
    expect(parseRetEnviNFe(ret(prot('150')), assinado).autorizada).toBe(true)
  })

  it('rejeição no protocolo e rejeição do lote (sem protNFe)', () => {
    expect(parseRetEnviNFe(ret(prot('539')), assinado)).toMatchObject({ autorizada: false, cStat: '539', procNfeXml: null })
    expect(parseRetEnviNFe(ret('', '225'), assinado)).toMatchObject({ autorizada: false, cStat: '225', xMotivo: 'Lote processado' })
  })

  it('resposta sem cStat é erro', () => {
    expect(() => parseRetEnviNFe('<html>502</html>', assinado)).toThrow(/sem cStat/)
  })

  it('buildProcNfeXml exige protNFe', () => {
    expect(() => buildProcNfeXml(assinado, '<x/>')).toThrow(/sem protNFe/)
  })
})

describe('enviarNfeAutorizacao (via ponte)', () => {
  let bridge: FakeBridge
  afterEach(() => bridge?.restore())

  it('posta o envelope na URL da UF com A1 e SOAPAction, e interpreta a resposta', async () => {
    bridge = fakeBridge('https://ponte.test')
    bridge.on(/nfeautorizacao4/, () => ({
      body: `<retEnviNFe><cStat>104</cStat><protNFe><infProt><nProt>1</nProt><cStat>100</cStat><xMotivo>ok</xMotivo></infProt></protNFe></retEnviNFe>`,
    }))
    const { env } = fakeEnv()
    const r = await enviarNfeAutorizacao(env, 't1', { tpAmb: 2, ufEmitente: 'SP', xmlAssinado: assinado, idLote: '7', cert: pfx })
    expect(r.autorizada).toBe(true)
    const call = bridge.calls[0]!
    expect(call.targetUrl).toBe('https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeautorizacao4.asmx')
    expect(call.hasCert).toBe(true)
    expect(call.authorization).toBe('Bearer token-de-teste')
    expect(call.contentType).toContain('NFeAutorizacao4/nfeAutorizacaoLote')
    expect(call.body).toContain('<idLote>000000000000007</idLote>')
  })

  it('HTTP de erro da ponte vira exceção com o status', async () => {
    bridge = fakeBridge('https://ponte.test')
    bridge.on(/nfeautorizacao4/, () => ({ status: 502, body: 'Bad gateway' }))
    const { env } = fakeEnv()
    await expect(enviarNfeAutorizacao(env, 't1', { tpAmb: 2, ufEmitente: 'SP', xmlAssinado: assinado, cert: pfx })).rejects.toThrow(/HTTP 502/)
  })

  it('sem ponte configurada → mensagem orientando a configurar', async () => {
    bridge = fakeBridge('https://ponte.test')
    const { env } = fakeEnv({ SEFAZ_BRIDGE_URL: '' })
    await expect(enviarNfeAutorizacao(env, 't1', { tpAmb: 2, ufEmitente: 'SP', xmlAssinado: assinado, cert: pfx })).rejects.toThrow(/Ponte mTLS .* não configurada/)
  })
})
