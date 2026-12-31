/**
 * Os XML que o sistema envia batem com os XSD oficiais — não só com o validador feito à mão.
 * Cobre CNPJ numérico e alfanumérico (julho/2026) e a chave nova da NFS-e (NT 009).
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { calcularDvCnpj } from '../../src/lib/documento'
import { buildNfeXmlUnsigned } from '../../src/lib/nfe/buildNfeXml'
import { montarChaveAcesso } from '../../src/lib/nfe/chaveAcesso'
import { buildEventoCancelamentoNfe } from '../../src/lib/nfe/eventosNfe'
import { signNfeXmlWithA1 } from '../../src/lib/nfe/signNfeXml'
import { buildDpsXml, buildDpsId, type BuildDpsInput } from '../../src/lib/nfse/buildDpsXml'
import { buildPedRegEventoCancelamento } from '../../src/lib/nfse/buildPedRegEvento'
import { signXmlEnvelopedWithA1 } from '../../src/lib/nfse/signNfseXml'
import { makeTestPfx, type TestPfx } from '../helpers/pfx'
import { validarXsd } from '../helpers/xsd'
import { nfeInput } from '../helpers/nfeInput'

const CNPJ_ALFA = '12ABC34501DE35'
const CLIENTE_ALFA = 'AB12CD34EF56' + calcularDvCnpj('AB12CD34EF56')

let pfx: TestPfx
beforeAll(() => {
  pfx = makeTestPfx()
})

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

/** XSD da NF-e valida o documento `<NFe>` (nfe_v4.00.xsd); a assinatura é obrigatória. */
async function nfeAssinada(emitCnpj: string, destCnpj: string): Promise<string> {
  const chave = montarChaveAcesso({ cUF: '35', aamm: '2612', cnpj14: emitCnpj, mod: '55', serie: '1', nNF: '12', tpEmis: '1', cNF8: '00000012' })
  const base = nfeInput()
  const xml = buildNfeXmlUnsigned(
    nfeInput({
      chave44: chave,
      ide: { ...base.ide, cDV: chave[43]! },
      emit: { ...base.emit, cnpj: emitCnpj },
      dest: { ...base.dest!, cpfCnpj: destCnpj },
    }),
  )
  return signNfeXmlWithA1(xml, chave, pfx.pfxBytes, pfx.password)
}

describe('NF-e 4.00 × XSD oficial (PL 010i)', () => {
  it('CNPJ numérico', async () => {
    expect(await validarXsd(await nfeAssinada('14605209000193', '11222333000181'), 'nfe', 'nfe_v4.00.xsd')).toEqual([])
  })

  it('emitente e destinatário com CNPJ alfanumérico (chave com letras)', async () => {
    const xml = await nfeAssinada(CNPJ_ALFA, CLIENTE_ALFA)
    expect(xml).toContain(`<CNPJ>${CNPJ_ALFA}</CNPJ>`)
    expect(await validarXsd(xml, 'nfe', 'nfe_v4.00.xsd')).toEqual([])
  })

  it('venda não presencial: indIntermed depois do indPres', async () => {
    const chave = montarChaveAcesso({ cUF: '35', aamm: '2612', cnpj14: '14605209000193', mod: '55', serie: '1', nNF: '12', tpEmis: '1', cNF8: '00000012' })
    const base = nfeInput()
    const xml = buildNfeXmlUnsigned(nfeInput({ chave44: chave, ide: { ...base.ide, cDV: chave[43]!, idDest: '2', indPres: '2', indIntermed: '0' } }))
    expect(xml).toContain('<indFinal>1</indFinal><indPres>2</indPres><indIntermed>0</indIntermed><procEmi>0</procEmi>')
    expect(await validarXsd(await signNfeXmlWithA1(xml, chave, pfx.pfxBytes, pfx.password), 'nfe', 'nfe_v4.00.xsd')).toEqual([])
  })

  it('o validador acusa um XML fora do leiaute (sanidade do teste)', async () => {
    const xml = (await nfeAssinada('14605209000193', '11222333000181')).replace('<natOp>', '<natOpX>').replace('</natOp>', '</natOpX>')
    expect((await validarXsd(xml, 'nfe', 'nfe_v4.00.xsd')).length).toBeGreaterThan(0)
  })
})

describe('evento de cancelamento da NF-e × XSD oficial (envEvento 1.00)', () => {
  it.each([['numérico', '14605209000193'], ['alfanumérico', CNPJ_ALFA]])('CNPJ %s', async (_n, cnpj) => {
    const chave = montarChaveAcesso({ cUF: '35', aamm: '2612', cnpj14: cnpj, mod: '55', serie: '1', nNF: '12', tpEmis: '1', cNF8: '00000012' })
    const { xml, id } = buildEventoCancelamentoNfe({
      chave, cnpj, tpAmb: 2, nProt: '135260000000001', xJust: 'Cancelamento por erro de digitação', dhEvento: '2026-12-30T10:00:00-03:00',
    })
    const assinado = await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password)
    const env = `<envEvento xmlns="${NFE_NS}" versao="1.00"><idLote>1</idLote>${assinado.replace(/^<\?xml[^>]*\?>/, '')}</envEvento>`
    expect(await validarXsd(env, 'nfe-evento', 'envEvento_v1.00.xsd')).toEqual([])
  })
})

const dpsBase: BuildDpsInput = {
  tpAmb: 2, serie: '1', nDps: 12, dhEmi: '2026-12-29T10:00:00-03:00', cMun: '3550308',
  cnpjPrestador: '14605209000193', imPrestador: '', opSimpNac: 3, cpfCnpjTomador: '11222333000181',
  nomeTomador: 'Cliente & Filhos', cTribNac: '010101', descricaoServico: 'Desenvolvimento de sistemas',
  valorServico: 1500, aliquotaIss: 2,
}

async function dpsAssinada(over: Partial<BuildDpsInput>): Promise<string> {
  const input = { ...dpsBase, ...over }
  const xml = buildDpsXml(input)
  const id = buildDpsId(input.cMun, input.cnpjPrestador, input.serie, input.nDps)
  return signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password)
}

describe('DPS da NFS-e Nacional × XSD oficial 1.02 (NT 009, Sefin v2)', () => {
  it.each([
    ['produção, CNPJ numérico', { tpAmb: 1 as const }],
    ['homologação, CNPJ numérico', {}],
    ['CNPJ alfanumérico (prestador e tomador)', { cnpjPrestador: CNPJ_ALFA, cpfCnpjTomador: CLIENTE_ALFA }],
    ['tomador PF, sem IM', { cpfCnpjTomador: '529.982.247-25' }],
    ['regime normal (não Simples)', { opSimpNac: 1 as const }],
  ])('%s', async (_n, over: Partial<BuildDpsInput>) => {
    const xml = await dpsAssinada(over)
    expect(xml).toContain('versao="1.02"')
    expect(await validarXsd(xml, 'nfse-1.02', 'DPS_v1.02.xsd')).toEqual([])
  })

  it('o XSD 1.01 (Ambiente 1 de produção) não aceita a DPS NT 009 — por isso o sistema usa a v2', async () => {
    expect((await validarXsd(await dpsAssinada({}), 'nfse-1.01', 'DPS_v1.01.xsd')).length).toBeGreaterThan(0)
  })
})

describe('pedido de cancelamento da NFS-e × XSD oficial 1.02 (pedRegEvento)', () => {
  const CHAVE_ANTIGA = '3550308' + '2' + '2' + '14605209000193' + '0000000000002' + '2611' + '229658594' + '6'
  const CHAVE_NT009 = '3550308' + '2' + '2' + CNPJ_ALFA + '0000000000002' + '2612' + '00001' + 'X7K2' + '3'

  it.each([['chave antiga (numérica)', '14605209000193', CHAVE_ANTIGA], ['CNPJ e chave alfanuméricos', CNPJ_ALFA, CHAVE_NT009]])(
    '%s',
    async (_n, cnpj, chave) => {
      const { xml, id } = buildPedRegEventoCancelamento({
        tpAmb: 2, dhEvento: '2026-12-29T16:00:06-03:00', cnpjAutor: cnpj, chNFSe: chave, cMotivo: 1, xMotivo: 'Erro na emissão da nota',
      })
      const assinado = await signXmlEnvelopedWithA1(xml, id, pfx.pfxBytes, pfx.password)
      expect(await validarXsd(assinado, 'nfse-1.02', 'pedRegEvento_v1.02.xsd')).toEqual([])
    },
  )
})
