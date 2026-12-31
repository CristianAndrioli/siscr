import { describe, expect, it } from 'vitest'
import { camposPorRegime, crtDoRegime, pisCofinsPadrao, regimeDoCrt, rotuloRegime } from '../../src/utils/regimeTributario'

describe('regime tributário na tela', () => {
  it('CRT e rótulos', () => {
    expect(crtDoRegime('lucro_real')).toBe('3')
    expect(regimeDoCrt('3')).toBe('')
    expect(rotuloRegime(null, '3')).toMatch(/não informado/)
  })

  it('campos do produto conforme as empresas', () => {
    const simples = camposPorRegime([{ id: '1', crt: '1', regime_tributario: 'simples_nacional' }])
    expect(simples).toMatchObject({ csosn: true, cst: false, aliqPisCofins: false, padrao: { cst: '49' } })
    const real = camposPorRegime([{ id: '2', crt: '3', regime_tributario: 'lucro_real' }])
    expect(real).toMatchObject({ csosn: false, cst: true, aliqPisCofins: true, padrao: { cst: '01', pis: '1,65', cofins: '7,6' } })
    const misto = camposPorRegime([{ id: '1', crt: '1', regime_tributario: 'simples_nacional' }, { id: '2', crt: '3', regime_tributario: 'lucro_presumido' }])
    expect(misto).toMatchObject({ csosn: true, cst: true, padrao: null })
    expect(camposPorRegime([])).toMatchObject({ csosn: true, cst: true, aliqPisCofins: true })
    expect(pisCofinsPadrao('lucro_presumido')).toEqual({ cst: '01', pis: '0,65', cofins: '3' })
  })
})
