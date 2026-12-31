import { describe, expect, it } from 'vitest'
import {
  buildPedRegEventoCancelamento,
  buildPedRegEventoId,
  extractDpsId,
  TP_EVENTO_CANCELAMENTO,
} from '../../../src/lib/nfse/buildPedRegEvento'

/** Chave NFS-e (50): cMun + ambGer + tpInsc(2=CNPJ) + CNPJ + nNFSe + AAMM + código + DV. */
const CHAVE = '3550308' + '2' + '2' + '14605209000193' + '0000000000002' + '2611' + '229658594' + '6'

const input = {
  tpAmb: 2 as const,
  dhEvento: '2026-11-29T16:00:06-03:00',
  cnpjAutor: '14.605.209/0001-93',
  chNFSe: CHAVE,
  cMotivo: 1 as const,
  xMotivo: '  Nota emitida   com valor <errado> & duplicada  ',
}

describe('pedRegEvento de cancelamento (e101101, leiaute 1.02)', () => {
  it('Id = "PRE" + chave(50) + tpEvento(6) = 59 caracteres, sem nPedRegEvento', () => {
    const { id, xml } = buildPedRegEventoCancelamento(input)
    expect(CHAVE).toHaveLength(50)
    expect(id).toBe(`PRE${CHAVE}${TP_EVENTO_CANCELAMENTO}`)
    expect(id).toHaveLength(59)
    expect(id).toBe(buildPedRegEventoId(CHAVE, '101101'))
    expect(xml).not.toContain('nPedRegEvento')
  })

  it('elementos na ordem do XSD: tpAmb, verAplic, dhEvento, autor, chNFSe, e101101', () => {
    const { xml } = buildPedRegEventoCancelamento(input)
    const ordem = ['<tpAmb>', '<verAplic>', '<dhEvento>', '<CNPJAutor>', '<chNFSe>', '<e101101>'].map((t) => xml.indexOf(t))
    expect(ordem.every((pos) => pos > 0)).toBe(true)
    expect([...ordem].sort((a, b) => a - b)).toEqual(ordem)
    expect(xml).toContain('<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.02">')
    expect(xml).toContain('<xDesc>Cancelamento de NFS-e</xDesc>')
    expect(xml).toContain('<cMotivo>1</cMotivo>')
    expect(xml).toContain('<CNPJAutor>14605209000193</CNPJAutor>')
  })

  it('normaliza espaços e escapa a justificativa', () => {
    const { xml } = buildPedRegEventoCancelamento(input)
    expect(xml).toContain('<xMotivo>Nota emitida com valor &lt;errado&gt; &amp; duplicada</xMotivo>')
  })

  it('limita a justificativa a 255 caracteres', () => {
    const { xml } = buildPedRegEventoCancelamento({ ...input, xMotivo: 'x'.repeat(400) })
    expect(xml.match(/<xMotivo>(x+)<\/xMotivo>/)?.[1]).toHaveLength(255)
  })

  it('autor pessoa física usa CPFAutor', () => {
    const { xml } = buildPedRegEventoCancelamento({ ...input, cnpjAutor: '123.456.789-09' })
    expect(xml).toContain('<CPFAutor>12345678909</CPFAutor>')
    expect(xml).not.toContain('<CNPJAutor>')
  })

  it('rejeita chave que não tenha 50 dígitos', () => {
    expect(() => buildPedRegEventoCancelamento({ ...input, chNFSe: '123' })).toThrow(/50/)
  })
})

describe('extractDpsId', () => {
  it('lê o Id do infDPS, com ou sem prefixo de namespace', () => {
    const id = 'DPS3550308' + '2' + '14605209000193' + '00001' + '000000000000012'
    expect(extractDpsId(`<DPS><infDPS Id="${id}"><x/></infDPS></DPS>`)).toBe(id)
    expect(extractDpsId(`<n:DPS><n:infDPS Id="${id}"/></n:DPS>`)).toBe(id)
  })

  it('devolve null quando não há DPS', () => {
    expect(extractDpsId('<NFSe/>')).toBeNull()
  })
})
