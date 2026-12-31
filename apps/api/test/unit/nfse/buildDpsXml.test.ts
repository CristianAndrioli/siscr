import { describe, expect, it } from 'vitest'
import {
  buildDpsId,
  buildDpsXml,
  normalizeCTribNac,
  opSimpNacFromRegime,
  type BuildDpsInput,
} from '../../../src/lib/nfse/buildDpsXml'
import { extractDpsId } from '../../../src/lib/nfse/buildPedRegEvento'

const base: BuildDpsInput = {
  tpAmb: 2,
  serie: '1',
  nDps: 12,
  dhEmi: '2026-11-29T10:00:00-03:00',
  cMun: '3550308',
  cnpjPrestador: '14.605.209/0001-93',
  imPrestador: '',
  opSimpNac: 3,
  cpfCnpjTomador: '11222333000181',
  nomeTomador: 'Cliente & Filhos',
  cTribNac: '010101',
  descricaoServico: 'Desenvolvimento de sistemas',
  valorServico: 1500,
  aliquotaIss: 2,
}

/** Conteúdo de uma tag simples (sem atributos). */
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

describe('buildDpsId', () => {
  it('"DPS" + cMun(7) + tpInsc(1) + CNPJ(14) + série(5) + nDPS(15) = 45 caracteres', () => {
    const id = buildDpsId('3550308', '14605209000193', '1', 12)
    expect(id).toHaveLength(45)
    expect(id).toBe('DPS3550308214605209000193' + '00001' + '000000000000012')
  })

  it('é lido de volta do XML por extractDpsId', () => {
    const xml = buildDpsXml(base)
    expect(extractDpsId(xml)).toBe(buildDpsId('3550308', '14605209000193', '1', 12))
  })
})

describe('normalizeCTribNac', () => {
  it('aceita 6 dígitos com ou sem pontos', () => {
    expect(normalizeCTribNac('01.01.01')).toBe('010101')
    expect(normalizeCTribNac('140101')).toBe('140101')
  })

  it('rejeita códigos municipais e item 00', () => {
    expect(normalizeCTribNac('2800')).toBeNull()
    expect(normalizeCTribNac('000101')).toBeNull()
  })
})

describe('opSimpNacFromRegime', () => {
  it('MEI → 2, Simples (regime ou CRT 1) → 3, demais → 1', () => {
    expect(opSimpNacFromRegime('mei', null)).toBe(2)
    expect(opSimpNacFromRegime('simples_nacional', null)).toBe(3)
    expect(opSimpNacFromRegime(null, '1')).toBe(3)
    expect(opSimpNacFromRegime('lucro_presumido', '3')).toBe(1)
  })
})

describe('buildDpsXml', () => {
  it('raiz DPS 1.02 no namespace nacional e valores básicos', () => {
    const xml = buildDpsXml(base)
    expect(xml).toContain('<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02">')
    expect(tag(xml, 'tpAmb')).toBe('2')
    expect(tag(xml, 'nDPS')).toBe('12')
    expect(tag(xml, 'dCompet')).toBe('2026-11-29')
    expect(tag(xml, 'vServ')).toBe('1500.00')
    expect(tag(xml, 'cTribNac')).toBe('010101')
  })

  it('escapa texto do tomador', () => {
    expect(buildDpsXml(base)).toContain('<xNome>Cliente &amp; Filhos</xNome>')
  })

  it('omite IM quando vazia (E0120) e inclui quando informada', () => {
    expect(buildDpsXml(base)).not.toContain('<IM>')
    expect(buildDpsXml({ ...base, imPrestador: '123456' })).toContain('<IM>123456</IM>')
  })

  it('ME/EPP: regApTribSN, sem pAliq e com pTotTribSN = alíquota efetiva do Simples (não a do ISS)', () => {
    const xml = buildDpsXml({ ...base, aliquotaSimples: 6.25 })
    expect(xml).toContain('<regApTribSN>1</regApTribSN>')
    expect(xml).not.toContain('<pAliq>')
    expect(tag(xml, 'pTotTribSN')).toBe('6.25')
  })

  it('não optante: pAliq informada e indTotTrib', () => {
    const xml = buildDpsXml({ ...base, opSimpNac: 1 })
    expect(xml).not.toContain('<regApTribSN>')
    expect(tag(xml, 'pAliq')).toBe('2.00')
    expect(tag(xml, 'indTotTrib')).toBe('0')
  })

  it('tomador CPF usa <CPF>; sem tomador omite <toma>', () => {
    expect(buildDpsXml({ ...base, cpfCnpjTomador: '123.456.789-09' })).toContain('<CPF>12345678909</CPF>')
    expect(buildDpsXml({ ...base, cpfCnpjTomador: '' })).not.toContain('<toma>')
  })

  it('NT 009 (finNFSe/indDest) em qualquer ambiente e data: o leiaute é sempre o 1.02', () => {
    for (const tpAmb of [1, 2] as const) {
      const xml = buildDpsXml({ ...base, tpAmb, dhEmi: '2026-11-01T10:00:00-03:00' })
      expect(xml).toContain('<finNFSe>0</finNFSe>')
      expect(xml).toContain('<indDest>0</indDest>')
    }
  })

  it('Id da DPS com CNPJ alfanumérico é lido de volta', () => {
    const xml = buildDpsXml({ ...base, cnpjPrestador: '12.ABC.345/01DE-35' })
    expect(extractDpsId(xml)).toBe(buildDpsId('3550308', '12ABC34501DE35', '1', 12))
  })
})
