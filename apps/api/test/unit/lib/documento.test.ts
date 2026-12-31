import { describe, expect, it } from 'vitest'
import {
  calcularDvCnpj,
  chaveDfeFormatoValido,
  chaveDfeValida,
  chaveNfseFormatoValido,
  cnpjDaChaveDfe,
  cnpjValido,
  cpfValido,
  documentoValido,
  dvModulo11Ascii,
  formatarCnpj,
  inscricaoDaChaveNfse,
  normalizarChave,
  normalizarCnpj,
  tipoDocumento,
} from '../../../src/lib/documento'
import { calcularDvNFe, montarChaveAcesso } from '../../../src/lib/nfe/chaveAcesso'

describe('CNPJ alfanumérico (IN RFB 2.229/2024)', () => {
  it('exemplo oficial da Receita: 12.ABC.345/01DE → DV 35', () => {
    expect(calcularDvCnpj('12ABC34501DE')).toBe('35')
    expect(cnpjValido('12.ABC.345/01DE-35')).toBe(true)
    expect(cnpjValido('12ABC34501DE36')).toBe(false)
  })

  it('CNPJ numérico continua com o mesmo DV de antes', () => {
    expect(cnpjValido('11.222.333/0001-81')).toBe(true)
    expect(cnpjValido('14605209000193')).toBe(true)
    expect(calcularDvCnpj('112223330001')).toBe('81')
  })

  it('normaliza: maiúsculas, sem máscara; numérico curto ganha zeros à esquerda', () => {
    expect(normalizarCnpj('12.abc.345/01de-35')).toBe('12ABC34501DE35')
    expect(normalizarCnpj('191')).toBe('00000000000191')
    expect(formatarCnpj('12abc34501de35')).toBe('12.ABC.345/01DE-35')
  })

  it('rejeita letra no DV, tamanho errado, caracteres repetidos e vazio', () => {
    expect(cnpjValido('12ABC34501DEA5')).toBe(false)
    expect(cnpjValido('12ABC345')).toBe(false)
    expect(cnpjValido('00000000000000')).toBe(false)
    expect(cnpjValido(null)).toBe(false)
    expect(() => calcularDvCnpj('123')).toThrow()
  })
})

describe('CPF e documento genérico', () => {
  it('CPF', () => {
    expect(cpfValido('529.982.247-25')).toBe(true)
    expect(cpfValido('529.982.247-24')).toBe(false)
    expect(cpfValido('111.111.111-11')).toBe(false)
  })

  it('tipo e validade pelo conteúdo', () => {
    expect(tipoDocumento('529.982.247-25')).toBe('CPF')
    expect(tipoDocumento('12.ABC.345/01DE-35')).toBe('CNPJ')
    expect(tipoDocumento('123')).toBeNull()
    expect(documentoValido('12ABC34501DE35')).toBe(true)
    expect(documentoValido('52998224725')).toBe(true)
    expect(documentoValido('x')).toBe(false)
  })
})

describe('chave de acesso de DF-e (NT Conjunta 2025.001)', () => {
  const base = { cUF: '35', aamm: '2612', mod: '55', serie: '1', nNF: '1', tpEmis: '1', cNF8: '12345678' }

  it('chave com CNPJ alfanumérico: letras só no CNPJ, DV por ASCII − 48', () => {
    const chave = montarChaveAcesso({ ...base, cnpj14: '12.ABC.345/01DE-35' })
    expect(chave).toHaveLength(44)
    expect(chave.slice(6, 20)).toBe('12ABC34501DE35')
    expect(chaveDfeFormatoValido(chave)).toBe(true)
    expect(chaveDfeValida(chave)).toBe(true)
    expect(chave[43]).toBe(String(dvModulo11Ascii(chave.slice(0, 43))))
    expect(cnpjDaChaveDfe(chave)).toBe('12ABC34501DE35')
  })

  it('para chave numérica o DV novo é igual ao antigo', () => {
    const chave = montarChaveAcesso({ ...base, cnpj14: '14605209000193' })
    expect(calcularDvNFe(chave.slice(0, 43))).toBe(chave[43])
    expect(chaveDfeValida(chave)).toBe(true)
  })

  it('rejeita letra fora do CNPJ e DV errado', () => {
    const chave = montarChaveAcesso({ ...base, cnpj14: '12ABC34501DE35' })
    expect(chaveDfeFormatoValido('A' + chave.slice(1))).toBe(false)
    const dvErrado = chave.slice(0, 43) + String((Number(chave[43]) + 1) % 10)
    expect(chaveDfeValida(dvErrado)).toBe(false)
  })

  it('normaliza prefixo e caixa', () => {
    expect(normalizarChave('NFe35261212abc34501de35')).toBe('35261212ABC34501DE35')
  })
})

describe('chave da NFS-e Nacional (NT 009 §2.17)', () => {
  // cMun + ambGer + tpInsc + inscrição(14) + nNFSe(13) + AAMM + série(5) + aleatório(4) + DV
  const nova = '3550308' + '2' + '2' + '12ABC34501DE35' + '0000000000007' + '2612' + '00001' + 'A9Z3' + '4'
  const antiga = '3550308' + '2' + '2' + '14605209000193' + '0000000000001' + '2611' + '123456789' + '0'

  it('aceita a antiga (numérica) e a nova (CNPJ e código aleatório com letras)', () => {
    expect(nova).toHaveLength(50)
    expect(chaveNfseFormatoValido(nova)).toBe(true)
    expect(chaveNfseFormatoValido(antiga)).toBe(true)
    expect(chaveNfseFormatoValido(nova.toLowerCase())).toBe(true)
    expect(chaveNfseFormatoValido(nova.slice(1))).toBe(false)
  })

  it('extrai a inscrição federal do prestador', () => {
    expect(inscricaoDaChaveNfse(nova)).toEqual({ tipo: 'CNPJ', numero: '12ABC34501DE35' })
    const cpf = '3550308' + '2' + '1' + '00052998224725' + '0000000000001' + '2612' + '00001' + '0001' + '1'
    expect(inscricaoDaChaveNfse(cpf)).toEqual({ tipo: 'CPF', numero: '52998224725' })
    expect(inscricaoDaChaveNfse('123')).toBeNull()
  })
})
