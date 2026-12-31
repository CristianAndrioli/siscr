import { beforeAll, describe, expect, it } from 'vitest'
import { buscarNbs, buscarServicosNacionais, nbsValido, servicoNacional, sugestoesDoServico } from '../../../src/lib/fiscal/servicos'
import { buildDpsId, buildDpsXml, type BuildDpsInput } from '../../../src/lib/nfse/buildDpsXml'
import { signXmlEnvelopedWithA1 } from '../../../src/lib/nfse/signNfseXml'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

describe('lista de serviços nacional e NBS (Anexos B e VIII do SN NFS-e)', () => {
  it('busca por descrição, por código com pontos e por item', () => {
    expect(buscarServicosNacionais('desenvolvimento de sistemas').map((s) => s.cTribNac)).toContain('010101')
    expect(buscarServicosNacionais('17.01').map((s) => s.cTribNac)).toContain('170101')
    expect(servicoNacional('01.01.01')).toMatchObject({ item: '01.01', grupo: 'Serviços de Informática e congêneres.' })
    expect(servicoNacional('999999')).toBeNull()
  })

  it('NBS: busca e validação', () => {
    expect(nbsValido('1.1502.10.00')).toBe(true)
    expect(nbsValido('123')).toBe(false)
    expect(buscarNbs('aplicativos').length).toBeGreaterThan(0)
  })

  it('correlação do 01.01: NBS, atividade do Simples (fator R) e cClassTrib', () => {
    const s = sugestoesDoServico('010101')!
    expect(s.nbs[0]).toMatchObject({ nbs: '115021000', formatado: '1.1502.10.00' })
    expect(s.atividadeSimples).toMatchObject({ codigo: '9' })
    expect(s.impeditivaSimples).toBe(false)
    expect(s.cClassTrib.map((c) => c.cClassTrib)).toContain('000001')
    expect(s.indOp).toBe('100301')
  })

  it('atividade impeditiva no Simples é sinalizada', () => {
    expect(sugestoesDoServico('100201')!.impeditivaSimples).toBe(true)
    expect(sugestoesDoServico('000000')).toBeNull()
  })
})

describe('DPS 1.02 com NBS, código municipal e ISS retido × XSD oficial', () => {
  let pfx: TestPfx
  beforeAll(() => {
    pfx = makeTestPfx()
  })
  const base: BuildDpsInput = {
    tpAmb: 2, serie: '1', nDps: 7, dhEmi: '2026-12-29T10:00:00-03:00', cMun: '3550308', cnpjPrestador: '14605209000193',
    imPrestador: '', opSimpNac: 3, cpfCnpjTomador: '11222333000181', nomeTomador: 'Cliente', cTribNac: '010101',
    descricaoServico: 'Desenvolvimento', valorServico: 1500, aliquotaIss: 2,
  }
  const assinar = (i: BuildDpsInput) => signXmlEnvelopedWithA1(buildDpsXml(i), buildDpsId(i.cMun, i.cnpjPrestador, i.serie, i.nDps), pfx.pfxBytes, pfx.password)

  it('Simples com ISS retido: tpRetISSQN 2 e a alíquota da faixa; cNBS e cTribMun no cServ', async () => {
    const xml = await assinar({ ...base, nbs: '115021000', cTribMun: '001', issRetido: true })
    expect(xml).toContain('<cTribNac>010101</cTribNac><cTribMun>001</cTribMun><cNBS>115021000</cNBS><xDescServ>')
    expect(xml).toContain('<tpRetISSQN>2</tpRetISSQN><pAliq>2.00</pAliq>')
    expect(await validarXsd(xml, 'nfse-1.02', 'DPS_v1.02.xsd')).toEqual([])
  })

  it('Simples sem retenção: alíquota não vai (vem do município)', async () => {
    const xml = await assinar({ ...base, nbs: '115021000' })
    expect(xml).toContain('<tpRetISSQN>1</tpRetISSQN></tribMun>')
    expect(await validarXsd(xml, 'nfse-1.02', 'DPS_v1.02.xsd')).toEqual([])
  })
})
