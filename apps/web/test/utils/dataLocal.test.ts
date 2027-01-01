import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { condicaoPadrao } from '../../src/components/faturamento/NotaCicloModals'
import { diaRelativo } from '../../src/utils/caixa'
import { diaDe, hojeLocal, inicioDoMes, somarDias } from '../../src/utils/dataLocal'
import { fmtDateISO } from '../../src/utils/formatters'

describe('às 22h de Brasília (01h UTC do dia seguinte)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T01:00:00Z') })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('hoje continua sendo o dia atual', () => {
    expect(hojeLocal()).toBe('2026-11-30')
  })

  it('vencimento padrão do faturamento: 30 dias a partir de hoje', () => {
    expect(condicaoPadrao()).toEqual({ parcelas: 1, vencimento: '2026-12-30', intervalo_dias: 30 })
  })

  it('painel de caixa: o que vence hoje é "Hoje"', () => {
    expect(diaRelativo('2026-11-30')).toBe('Hoje')
    expect(diaRelativo('2026-12-01')).toBe('Amanhã')
  })
})

describe('somarDias e inicioDoMes', () => {
  it('atravessam mês e ano', () => {
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01')
    expect(inicioDoMes('2027-01-15')).toBe('2027-01-01')
    expect(inicioDoMes('2027-01-15', -1)).toBe('2026-12-01')
  })
})

describe('dia de um valor da API', () => {
  it('instante em UTC vira o dia de Brasília', () => {
    expect(diaDe('2026-12-01T01:00:00.000Z')).toBe('2026-11-30')
    expect(diaDe('2026-12-01 01:00:00')).toBe('2026-11-30') // datetime('now') do SQLite
    expect(diaDe('2026-11-30T22:00:00-03:00')).toBe('2026-11-30')
  })

  it('data pura e texto sem fuso ficam como estão', () => {
    expect(diaDe('2026-12-01')).toBe('2026-12-01')
    expect(diaDe('2026-12-01T00:30:00')).toBe('2026-12-01')
  })

  it('fmtDateISO usa o dia de Brasília para created_at', () => {
    expect(fmtDateISO('2026-12-01T01:00:00.000Z')).toBe('30/11/2026')
    expect(fmtDateISO('2026-12-01')).toBe('01/12/2026')
  })
})
