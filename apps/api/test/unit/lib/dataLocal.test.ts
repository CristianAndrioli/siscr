import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { diaBrasiliaSql, hojeBrasilia, somarDias } from '../../../src/lib/dataLocal'
import { defaultVencimentoTitulo } from '../../../src/lib/pedidoEstoqueFinanceiro'

describe('às 22h de Brasília (01h UTC do dia seguinte)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-01T01:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('hoje continua sendo o dia atual, inclusive na virada do ano', () => {
    expect(hojeBrasilia()).toBe('2026-12-31')
  })

  it('vencimento padrão do título conta a partir de hoje', () => {
    expect(defaultVencimentoTitulo()).toBe('2027-01-30')
    expect(defaultVencimentoTitulo(1)).toBe('2027-01-01')
  })
})

describe('hojeBrasilia', () => {
  it('o dia vira às 03:00 UTC', () => {
    expect(hojeBrasilia(new Date('2026-11-30T02:59:59Z'))).toBe('2026-11-29')
    expect(hojeBrasilia(new Date('2026-11-30T03:00:00Z'))).toBe('2026-11-30')
  })
})

describe('somarDias', () => {
  it('atravessa mês, ano e fevereiro', () => {
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01')
    expect(somarDias('2028-02-28', 1)).toBe('2028-02-29')
    expect(somarDias('2027-03-01', -1)).toBe('2027-02-28')
  })
})

it('diaBrasiliaSql desloca o instante em UTC para Brasília', () => {
  expect(diaBrasiliaSql('n.created_at')).toBe("date(n.created_at, '-3 hours')")
})
