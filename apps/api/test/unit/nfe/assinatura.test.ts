import { beforeAll, describe, expect, it } from 'vitest'
import * as xmldsig from 'xmldsigjs'
import { buildPedRegEventoCancelamento } from '../../../src/lib/nfse/buildPedRegEvento'
import { buildEventoCancelamentoNfe } from '../../../src/lib/nfe/eventosNfe'
import { signXmlEnvelopedWithA1 } from '../../../src/lib/nfse/signNfseXml'
import { ensureXmlCoreNodeDependencies } from '../../../src/lib/nfe/xmlCoreWorkerDeps'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'

const DS_NS = 'http://www.w3.org/2000/09/xmldsig#'

/** Verifica a assinatura com uma implementação independente (xmldsigjs SignedXml). */
async function verificar(xml: string): Promise<{ valida: boolean; pai: string | null; referencia: string | null }> {
  ensureXmlCoreNodeDependencies()
  xmldsig.Application.setEngine('NodeJS', globalThis.crypto as unknown as Crypto)
  const doc = xmldsig.Parse(xml)
  const sig = doc.getElementsByTagNameNS(DS_NS, 'Signature')[0]
  if (!sig) return { valida: false, pai: null, referencia: null }
  const signed = new xmldsig.SignedXml(doc)
  signed.LoadXml(sig as unknown as Element)
  const ref = sig.getElementsByTagNameNS(DS_NS, 'Reference')[0]?.getAttribute('URI') ?? null
  // Digest divergente lança XmlError em vez de devolver false.
  const valida = await signed.Verify().catch(() => false)
  return { valida, pai: (sig.parentNode as Element | null)?.localName ?? null, referencia: ref }
}

let pfx: TestPfx
beforeAll(() => {
  pfx = makeTestPfx()
})

describe('assinatura XML-DSig com A1 (RSA-SHA1, enveloped, C14N)', () => {
  it('pedido de cancelamento da NFS-e: assina infPedReg e a Signature fica dentro de pedRegEvento', async () => {
    const { xml, id } = buildPedRegEventoCancelamento({
      tpAmb: 2,
      dhEvento: '2026-11-29T16:00:06-03:00',
      cnpjAutor: '14605209000193',
      chNFSe: '3550308221460520900019300000000000022611229658594' + '6',
      cMotivo: 1,
      xMotivo: 'Erro na emissão da nota fiscal',
    })
    const assinado = await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password)
    const r = await verificar(assinado)
    expect(r).toEqual({ valida: true, pai: 'pedRegEvento', referencia: `#${id}` })
    expect(assinado).toContain(`<X509Certificate>${pfx.certDerB64}</X509Certificate>`)
    expect(assinado).not.toContain('ds:Signature')
  })

  it('evento de cancelamento da NF-e: assina infEvento e a Signature fica dentro de evento', async () => {
    const { xml, id } = buildEventoCancelamentoNfe({
      chave: '35261114605209000193550010000000121000000123',
      cnpj: '14605209000193',
      tpAmb: 2,
      nProt: '135260000000001',
      xJust: 'Erro no destinatário da nota',
      dhEvento: '2026-11-29T10:00:00-03:00',
    })
    const r = await verificar(await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password))
    expect(r).toEqual({ valida: true, pai: 'evento', referencia: `#${id}` })
  })

  it('alterar o conteúdo depois de assinar invalida a assinatura', async () => {
    const { xml, id } = buildPedRegEventoCancelamento({
      tpAmb: 2,
      dhEvento: '2026-11-29T16:00:06-03:00',
      cnpjAutor: '14605209000193',
      chNFSe: '3550308221460520900019300000000000022611229658594' + '6',
      cMotivo: 1,
      xMotivo: 'Erro na emissão da nota fiscal',
    })
    const assinado = await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password)
    const adulterado = assinado.replace('<cMotivo>1</cMotivo>', '<cMotivo>9</cMotivo>')
    expect((await verificar(adulterado)).valida).toBe(false)
  })

  it('senha errada do A1 falha com erro claro', async () => {
    const { xml, id } = buildEventoCancelamentoNfe({
      chave: '35261114605209000193550010000000121000000123',
      cnpj: '1',
      tpAmb: 2,
      nProt: '1',
      xJust: 'Erro no destinatário da nota',
      dhEvento: 'x',
    })
    await expect(signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, 'senha-errada')).rejects.toThrow()
  })
})

describe('signXmlEnvelopedWithA1 — entradas inválidas', () => {
  it('Id inexistente no documento', async () => {
    await expect(signXmlEnvelopedWithA1('<a><b Id="X"/></a>', 'Y', pfx.pfxBytes, pfx.password)).rejects.toThrow(/Id="Y" não encontrado/)
  })

  it('aceita Id em minúsculas (id=) e elementos aninhados', async () => {
    const xml = '<raiz xmlns="urn:x"><grupo><alvo id="A1"><v>1</v></alvo></grupo></raiz>'
    const r = await verificar(await signXmlEnvelopedWithA1(xml, 'A1', pfx.pfxBytes, pfx.password))
    expect(r.pai).toBe('raiz')
  })
})
