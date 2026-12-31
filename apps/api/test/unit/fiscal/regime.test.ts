import { describe, expect, it } from 'vitest'
import { conciliarRegimeCrt, crtDoRegime, pisCofinsPadrao, regimeDoCrt, regimeUsaCsosn } from '../../../src/lib/fiscal/regime'
import { opSimpNacFromRegime } from '../../../src/lib/nfse/buildDpsXml'
import { errosTributosItem, mesclarPadroesNoItem } from '../../../src/lib/nfe/tributosItem'

describe('regime tributário × CRT', () => {
  it('CRT derivado do regime e regime implícito no CRT', () => {
    expect(['simples_nacional', 'simples_excesso', 'mei', 'lucro_presumido', 'lucro_real'].map((r) => crtDoRegime(r as never))).toEqual(['1', '2', '4', '3', '3'])
    expect([regimeDoCrt('1'), regimeDoCrt('2'), regimeDoCrt('4'), regimeDoCrt('3')]).toEqual(['simples_nacional', 'simples_excesso', 'mei', null])
    expect(regimeUsaCsosn('mei')).toBe(true)
    expect(regimeUsaCsosn(null, '3')).toBe(false)
  })

  it('conciliação: regime manda; só CRT 3 mantém Presumido/Real e limpa Simples', () => {
    expect(conciliarRegimeCrt({ regimeTributario: 'lucro_real', crt: '1' })).toEqual({ regimeTributario: 'lucro_real', crt: '3' })
    expect(conciliarRegimeCrt({ crt: '4' })).toEqual({ regimeTributario: 'mei', crt: '4' })
    expect(conciliarRegimeCrt({ crt: '3' }, 'lucro_presumido')).toEqual({ regimeTributario: 'lucro_presumido', crt: '3' })
    expect(conciliarRegimeCrt({ crt: '3' }, 'simples_nacional')).toEqual({ regimeTributario: null, crt: '3' })
    expect(conciliarRegimeCrt({})).toEqual({})
  })

  it('NFS-e: opSimpNac pelo regime (antes, "simples_nacional" padrão vencia o CRT 3)', () => {
    expect(opSimpNacFromRegime('simples_nacional', '3')).toBe(3)
    expect(opSimpNacFromRegime('lucro_presumido', '1')).toBe(1)
    expect(opSimpNacFromRegime('simples_excesso', null)).toBe(3)
    expect(opSimpNacFromRegime(null, '4')).toBe(2)
    expect(opSimpNacFromRegime(null, '3')).toBe(1)
  })
})

describe('PIS/COFINS padrão por regime na emissão', () => {
  it('padrões', () => {
    expect(pisCofinsPadrao('simples_nacional')).toEqual({ cst: '49', pis: null, cofins: null })
    expect(pisCofinsPadrao('lucro_presumido')).toEqual({ cst: '01', pis: 0.65, cofins: 3 })
    expect(pisCofinsPadrao('lucro_real')).toEqual({ cst: '01', pis: 1.65, cofins: 7.6 })
  })

  it('item sem CST nem no produto recebe o padrão; o que veio prevalece', () => {
    expect(mesclarPadroesNoItem({}, { regime_tributario: 'lucro_presumido', crt: '3' })).toMatchObject({
      pis_cst: '01', pis_aliquota: 0.65, cofins_cst: '01', cofins_aliquota: 3,
    })
    expect(mesclarPadroesNoItem({}, { regime_tributario: 'simples_nacional', crt: '1' })).toMatchObject({ pis_cst: '49', cofins_cst: '49' })
    const m = mesclarPadroesNoItem({ pis_cst: '04', produto_cofins_cst: '04' }, { regime_tributario: 'lucro_real', crt: '3' })
    expect([m.pis_cst, m.cofins_cst, m.pis_aliquota]).toEqual(['04', '04', undefined])
  })

  it('validações: CST 01 sem alíquota e CSOSN em empresa do regime normal', () => {
    expect(errosTributosItem({ valorTotal: 10, icmsCst: '40', pisCst: '01', cofinsCst: '49' }, '3')).toEqual([
      'PIS CST 01 (tributável) exige a alíquota no produto ou no item.',
    ])
    expect(errosTributosItem({ valorTotal: 10, icmsCsosn: '102' }, '3')[0]).toMatch(/regime normal: informe o CST/)
  })
})
