import { describe, expect, it } from 'vitest'
import {
  ajustarCfopSaida,
  cfopPadraoSaida,
  naturezaOperacaoParaDestino,
  normalizeUf,
  resolveIdDest,
  rotuloIdDest,
} from '../../../src/lib/nfe/operacaoDestino'
import { cUfFromSigla } from '../../../src/lib/nfe/ufIbge'
import { validateNfeBeforeXml } from '../../../src/lib/nfe/validateNfeBeforeXml'

describe('resolveIdDest', () => {
  it('interna, interestadual e exterior', () => {
    expect(resolveIdDest({ ufEmitente: 'sp', ufDestinatario: ' SP ' })).toBe('1')
    expect(resolveIdDest({ ufEmitente: 'SP', ufDestinatario: 'RJ' })).toBe('2')
    expect(resolveIdDest({ ufEmitente: 'SP', ufDestinatario: 'EX' })).toBe('3')
    expect(resolveIdDest({ ufEmitente: 'SP', ufDestinatario: 'SP', codigoPaisDestinatario: '0249' })).toBe('3')
  })

  it('sem UF conhecida assume interna', () => {
    expect(resolveIdDest({ ufEmitente: null, ufDestinatario: 'RJ' })).toBe('1')
    expect(resolveIdDest({ ufEmitente: 'SP', ufDestinatario: undefined })).toBe('1')
  })
})

describe('CFOP e natureza conforme destino', () => {
  it('ajusta só o 1º dígito e transforma CFOP de entrada em saída', () => {
    expect(ajustarCfopSaida('5102', '2')).toBe('6102')
    expect(ajustarCfopSaida('6.405', '1')).toBe('5405')
    expect(ajustarCfopSaida('1102', '3')).toBe('7102')
    expect(ajustarCfopSaida(null, '2')).toBe('6102')
    expect(ajustarCfopSaida('51', '1', '5405')).toBe('5405')
  })

  it('CFOP padrão de venda', () => {
    expect(['1', '2', '3'].map((d) => cfopPadraoSaida(d as '1'))).toEqual(['5102', '6102', '7102'])
  })

  it('troca natureza genérica e preserva a personalizada', () => {
    expect(naturezaOperacaoParaDestino('2', 'Venda')).toBe('Venda interestadual de mercadorias')
    expect(naturezaOperacaoParaDestino('3', null)).toBe('Exportação de mercadorias')
    expect(naturezaOperacaoParaDestino('1', '')).toBe('Venda de mercadorias')
    expect(naturezaOperacaoParaDestino('1', 'venda de mercadorias')).toBe('venda de mercadorias')
    expect(naturezaOperacaoParaDestino('2', 'Remessa para conserto')).toBe('Remessa para conserto')
  })

  it('rótulos e normalização', () => {
    expect([rotuloIdDest('1'), rotuloIdDest('2'), rotuloIdDest('3')]).toEqual(['interna', 'interestadual', 'com o exterior'])
    expect(normalizeUf(' rj ')).toBe('RJ')
    expect(normalizeUf(null)).toBe('')
  })
})

describe('cUfFromSigla', () => {
  it('código IBGE da UF; desconhecida cai em SP (35)', () => {
    expect(cUfFromSigla('sc')).toBe('42')
    expect(cUfFromSigla('DF')).toBe('53')
    expect(cUfFromSigla('XX')).toBe('35')
    expect(cUfFromSigla(null)).toBe('35')
  })
})

describe('validateNfeBeforeXml', () => {
  const empresa = {
    cnpj: '14.605.209/0001-93', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'São Paulo',
    uf: 'sp', cep: '01310-100', codigo_municipio: '3550308',
  }
  const pessoa = {
    cpf_cnpj: '11222333000181', logradouro: 'Av B', numero: '1', bairro: 'X', cidade: 'Rio', uf: 'RJ',
    cep: '20000000', codigo_municipio: '3304557',
  }
  const item = { cfop: '5102', ncm: '8471.30.12', quantidade: 1 }

  it('cadastro completo passa', () => {
    expect(validateNfeBeforeXml({ empresa, filial: null, pessoa, itens: [item] })).toEqual({ ok: true, errors: [] })
  })

  it('endereço da filial tem prioridade sobre o da empresa', () => {
    const r = validateNfeBeforeXml({ empresa: { ...empresa, logradouro: '' }, filial: { logradouro: 'Rua F' }, pessoa, itens: [item] })
    expect(r.ok).toBe(true)
  })

  it('aponta cada pendência do emitente, destinatário e itens', () => {
    const r = validateNfeBeforeXml({
      empresa: { cnpj: '123' },
      filial: null,
      pessoa: { cpf_cnpj: '1' },
      itens: [{ cfop: '51', ncm: '84', quantidade: 0 }],
    })
    expect(r.ok).toBe(false)
    expect(r.errors).toEqual(expect.arrayContaining([
      'CNPJ da empresa deve ter 14 dígitos.',
      'UF do emitente deve ter 2 letras.',
      'CPF (11) ou CNPJ (14) do destinatário inválido.',
      'Código IBGE do município do destinatário deve ter 7 dígitos (cadastro da pessoa).',
      'Item 1: CFOP deve ter 4 dígitos.',
      'Item 1: NCM deve ter 8 dígitos.',
      'Item 1: quantidade deve ser maior que zero.',
    ]))
  })

  it('sem destinatário e sem itens', () => {
    const r = validateNfeBeforeXml({ empresa, filial: null, pessoa: null, itens: [] })
    expect(r.errors).toEqual(['Destinatário é obrigatório para NF-e de venda.', 'A nota deve ter pelo menos um item.'])
  })

  it('destinatário no exterior dispensa UF e município', () => {
    const r = validateNfeBeforeXml({ empresa, filial: null, pessoa: { ...pessoa, uf: 'EX', codigo_municipio: '', codigo_pais: '0249' }, itens: [item] })
    expect(r.ok).toBe(true)
  })
})
