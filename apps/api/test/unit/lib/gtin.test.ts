import { describe, expect, it } from 'vitest'
import { gtinValido, normalizarGtin } from '../../../src/lib/documento'

describe('GTIN (GS1, módulo 10)', () => {
  it.each(['7891000315507', '17891000315504', '96385074', '036000291452'])('aceita %s', (g) => expect(gtinValido(g)).toBe(true))
  it.each(['7891000315508', '123', '0000000000000', '', null])('recusa %s', (g) => expect(gtinValido(g as string)).toBe(false))
  it('normaliza tirando espaços e hífens', () => {
    expect(normalizarGtin(' 789-1000-31550-7 ')).toBe('7891000315507')
    expect(gtinValido('789 1000 31550 7')).toBe(true)
  })
})
