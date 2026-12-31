import { describe, expect, it } from 'vitest'
import { numeroDoCampo } from '../../src/services/cadastros/produtos'

describe('numeroDoCampo (campos fiscais do produto)', () => {
  it.each([
    ['18', 18],
    ['0,65', 0.65],
    ['1.25', 1.25],
    ['1.234,5', 1234.5],
    ['  7,6 ', 7.6],
  ])('%s → %s', (v, n) => expect(numeroDoCampo(v)).toBe(n))

  it('vazio ou inválido vira null (limpa o campo no servidor)', () => {
    expect(numeroDoCampo('')).toBeNull()
    expect(numeroDoCampo(undefined)).toBeNull()
    expect(numeroDoCampo('abc')).toBeNull()
  })
})
