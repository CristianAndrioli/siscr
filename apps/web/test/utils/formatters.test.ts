import { describe, expect, it } from 'vitest'
import {
  fmtBRL,
  fmtDateISO,
  formatCEP,
  cleanCNPJ,
  formatCNPJ,
  formatCPF,
  formatCPFCNPJ,
  formatCurrency,
  formatPhone,
} from '../../src/utils/formatters'

/** Intl usa espaço não separável entre "R$" e o número. */
const nbsp = (s: string) => s.replace(/\s/g, ' ')

describe('moeda', () => {
  it('formata em BRL com 2 casas, aceitando string do D1 e vazio como zero', () => {
    expect(nbsp(formatCurrency(1234.5))).toBe('R$ 1.234,50')
    expect(nbsp(fmtBRL('99.9'))).toBe('R$ 99,90')
    expect(nbsp(fmtBRL(null))).toBe('R$ 0,00')
    expect(nbsp(formatCurrency('abc'))).toBe('R$ 0,00')
  })
})

describe('fmtDateISO', () => {
  it('faz slicing textual (sem drift de fuso)', () => {
    expect(fmtDateISO('2026-12-01')).toBe('01/12/2026')
    expect(fmtDateISO('2026-12-01T23:59:59.000Z')).toBe('01/12/2026')
  })
  it('placeholder para vazio/inválido', () => {
    expect(fmtDateISO(null)).toBe('—')
    expect(fmtDateISO('2026')).toBe('—')
  })
})

describe('documentos', () => {
  it('CPF incremental', () => {
    expect(formatCPF('529')).toBe('529')
    expect(formatCPF('5299822')).toBe('529.982.2')
    expect(formatCPF('52998224725')).toBe('529.982.247-25')
    expect(formatCPF('529.982.247-25999')).toBe('529.982.247-25')
  })
  it('CNPJ', () => {
    expect(formatCNPJ('11222333000181')).toBe('11.222.333/0001-81')
  })
  it('CNPJ alfanumérico: mantém letras, maiúsculas, DV só numérico, digitação incremental', () => {
    expect(formatCNPJ('12abc34501de35')).toBe('12.ABC.345/01DE-35')
    expect(formatCNPJ('12ABC')).toBe('12.ABC')
    expect(formatCNPJ('12ABC34501DEXY')).toBe('12.ABC.345/01DE')
    expect(cleanCNPJ('12.ABC.345/01DE-35-9')).toBe('12ABC34501DE35')
    expect(formatCPFCNPJ('12ABC34501DE35')).toBe('12.ABC.345/01DE-35')
    expect(formatCPFCNPJ('A1')).toBe('A1')
  })
  it('CPF/CNPJ escolhe pelo tamanho', () => {
    expect(formatCPFCNPJ('52998224725')).toBe('529.982.247-25')
    expect(formatCPFCNPJ('11222333000181')).toBe('11.222.333/0001-81')
  })
  it('CEP e telefone', () => {
    expect(formatCEP('01310100')).toBe('01310-100')
    expect(formatPhone('11987654321')).toBe('(11) 98765-4321')
  })
})
