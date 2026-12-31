import { describe, expect, it } from 'vitest'
import {
  validateCEP,
  normalizeCNPJ,
  validateCNPJ,
  validateCPF,
  validateCPFCNPJ,
  validateEmail,
  validateMaxLength,
  validateMinLength,
  validatePhone,
  validateRequired,
} from '../../src/utils/validators'

describe('validateCPF', () => {
  it.each(['529.982.247-25', '52998224725'])('aceita CPF válido %s', (v) => expect(validateCPF(v)).toBe(true))
  it.each(['529.982.247-24', '111.111.111-11', '123', '', null, undefined])('rejeita %s', (v) =>
    expect(validateCPF(v as string)).toBe(false),
  )
})

describe('validateCNPJ', () => {
  it.each(['11.222.333/0001-81', '11222333000181'])('aceita CNPJ válido %s', (v) => expect(validateCNPJ(v)).toBe(true))
  it.each(['11.222.333/0001-82', '00000000000000', '1122233300018', null])('rejeita %s', (v) =>
    expect(validateCNPJ(v as string)).toBe(false),
  )
})

describe('validateCNPJ alfanumérico (julho/2026)', () => {
  it('exemplo oficial da Receita e normalização', () => {
    expect(validateCNPJ('12.ABC.345/01DE-35')).toBe(true)
    expect(validateCNPJ('12abc34501de35')).toBe(true)
    expect(validateCNPJ('12ABC34501DE36')).toBe(false)
    expect(validateCNPJ('12ABC34501DEA5')).toBe(false)
    expect(normalizeCNPJ('12.abc.345/01de-35')).toBe('12ABC34501DE35')
    expect(validateCPFCNPJ('12.ABC.345/01DE-35')).toBe(true)
  })
})

describe('validateCPFCNPJ', () => {
  it('decide pelo tamanho', () => {
    expect(validateCPFCNPJ('529.982.247-25')).toBe(true)
    expect(validateCPFCNPJ('11.222.333/0001-81')).toBe(true)
    expect(validateCPFCNPJ('123456')).toBe(false)
  })
})

describe('validadores simples', () => {
  it('e-mail', () => {
    expect(validateEmail('a@b.com')).toBe(true)
    expect(validateEmail('a@b')).toBe(false)
    expect(validateEmail(null)).toBe(false)
  })
  it('CEP', () => {
    expect(validateCEP('01310-100')).toBe(true)
    expect(validateCEP('0131010')).toBe(false)
  })
  it('telefone', () => {
    expect(validatePhone('(11) 98765-4321')).toBe(true)
    expect(validatePhone('1234')).toBe(false)
  })
  it('obrigatório / tamanhos', () => {
    expect(validateRequired('x')).toBe(true)
    expect(validateRequired('')).toBe(false)
    expect(validateRequired(null)).toBe(false)
    expect(validateMinLength('abcd', 3)).toBe(true)
    expect(validateMinLength('ab', 3)).toBe(false)
    expect(validateMaxLength('abc', 3)).toBe(true)
    expect(validateMaxLength('abcd', 3)).toBe(false)
  })
})
