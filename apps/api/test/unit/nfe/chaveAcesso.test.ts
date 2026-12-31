import { describe, expect, it } from 'vitest'
import { calcularDvNFe, montarChaveAcesso, randomCnf8 } from '../../../src/lib/nfe/chaveAcesso'

describe('calcularDvNFe (módulo 11, pesos 2–9 da direita para a esquerda)', () => {
  it('soma zero → DV 0', () => {
    expect(calcularDvNFe('0'.repeat(43))).toBe('0')
  })

  it('resto 2 → DV 9 (único dígito 1 na posição de peso 2)', () => {
    expect(calcularDvNFe('0'.repeat(42) + '1')).toBe('9')
  })

  it('43 dígitos "1": soma 229, resto 9 → DV 2', () => {
    expect(calcularDvNFe('1'.repeat(43))).toBe('2')
  })

  it('resto 1 → DV 0', () => {
    // dígito 2 na 5ª posição da direita (peso 6): soma 12 → resto 1 → DV 0
    expect(calcularDvNFe('0'.repeat(38) + '2' + '0000')).toBe('0')
  })

  it('rejeita entrada que não tenha exatamente 43 dígitos', () => {
    expect(() => calcularDvNFe('123')).toThrow(/43 posições/)
    expect(() => calcularDvNFe('A'.repeat(43))).toThrow()
  })
})

describe('montarChaveAcesso', () => {
  const base = {
    cUF: '35',
    aamm: '2611',
    cnpj14: '14.605.209/0001-93',
    mod: '55',
    serie: '1',
    nNF: '123',
    tpEmis: '1',
    cNF8: '00000042',
  }

  it('monta 44 dígitos na ordem do leiaute, com DV válido', () => {
    const chave = montarChaveAcesso(base)
    expect(chave).toMatch(/^\d{44}$/)
    expect(chave.slice(0, 2)).toBe('35')
    expect(chave.slice(2, 6)).toBe('2611')
    expect(chave.slice(6, 20)).toBe('14605209000193')
    expect(chave.slice(20, 22)).toBe('55')
    expect(chave.slice(22, 25)).toBe('001')
    expect(chave.slice(25, 34)).toBe('000000123')
    expect(chave.slice(34, 35)).toBe('1')
    expect(chave.slice(35, 43)).toBe('00000042')
    expect(chave.slice(43)).toBe(calcularDvNFe(chave.slice(0, 43)))
  })

  it('normaliza série/número com zeros à esquerda e limita o número a 9 dígitos', () => {
    const chave = montarChaveAcesso({ ...base, serie: '12', nNF: '9999999999' })
    expect(chave.slice(22, 25)).toBe('012')
    expect(chave.slice(25, 34)).toBe('999999999')
  })
})

describe('randomCnf8', () => {
  it('gera 8 dígitos', () => {
    for (let i = 0; i < 20; i++) expect(randomCnf8()).toMatch(/^\d{8}$/)
  })
})
