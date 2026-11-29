import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { normalizarCnpj, parseNfeEntradaXml } from '../../../src/lib/nfe/parseNfeEntradaXml'

const PROC = readFileSync(new URL('../../fixtures/nfe-entrada-procNFe.xml', import.meta.url), 'utf8')

describe('parseNfeEntradaXml — nfeProc de fornecedor', () => {
  const r = parseNfeEntradaXml(PROC)

  it('cabeçalho: chave, emitente, destinatário, número/série, natureza, totais', () => {
    expect(r).toMatchObject({
      chaveAcesso: '41261111222333000181550010000045671000045675',
      emitenteCnpj: '11222333000181',
      emitenteNome: 'FORNECEDOR DE PECAS LTDA',
      destinatarioDoc: '14605209000193',
      destinatarioTipo: 'CNPJ',
      destinatarioAusente: false,
      modelo: 55,
      dataEmissao: '2026-11-20',
      numero: 4567,
      serie: '1',
      naturezaOperacao: 'VENDA DE MERCADORIA',
      valorProdutos: 135,
      valorTotal: 140.5, // vírgula decimal aceita
    })
  })

  it('dados do emitente para cadastro automático do fornecedor', () => {
    expect(r).toMatchObject({
      emitIe: '9012345678',
      emitTelefone: '4133334444',
      emitCep: '81000000',
      emitLogradouro: 'RUA DAS INDUSTRIAS',
      emitNumero: '500',
      emitBairro: 'DISTRITO INDUSTRIAL',
      emitCidade: 'CURITIBA',
      emitUf: 'PR',
      emitCodigoMunicipio: '4106902',
    })
  })

  it('itens com vínculo ao pedido de compra (xPed/nItemPed) e EAN', () => {
    expect(r.itens[0]).toEqual({
      nItem: 1, cProd: 'ABC-01', cEAN: '7891234567895', descricao: 'PARAFUSO SEXTAVADO 10MM', quantidade: 10,
      valorUnitario: 12.5, valorTotal: 125, cfop: '6102', ncm: '73181500', unidade: 'CX', xPed: 'PC-2026-0042', nItemPed: 3,
    })
  })

  it('"SEM GTIN" não vira EAN e valor unitário zero é recalculado por vProd/qCom', () => {
    expect(r.itens[1]).toMatchObject({ nItem: 2, cEAN: undefined, valorUnitario: 2.5, xPed: undefined, nItemPed: undefined })
  })

  it('duplicatas válidas (ignora valor zero)', () => {
    expect(r.duplicatas).toEqual([
      { numero: '001', vencimento: '2026-12-20', valor: 70.25 },
      { numero: '002', vencimento: '2027-01-19', valor: 70.25 },
    ])
  })
})

describe('parseNfeEntradaXml — variações', () => {
  it('NF-e sem nfeProc e com prefixo de namespace', () => {
    const semProc = PROC.replace(/[\s\S]*?(<NFe )/, '$1').replace(/<protNFe[\s\S]*$/, '')
      .replace(/<(\/?)(\w)/g, '<$1nfe:$2').replace('<nfe:NFe xmlns=', '<nfe:NFe xmlns:nfe=')
    const r = parseNfeEntradaXml(semProc)
    expect(r.chaveAcesso).toBe('41261111222333000181550010000045671000045675')
    expect(r.itens).toHaveLength(2)
  })

  it('chave vem do protocolo quando o Id está fora do padrão', () => {
    const r = parseNfeEntradaXml(PROC.replace('Id="NFe41261111222333000181550010000045671000045675"', 'Id="X"'))
    expect(r.chaveAcesso).toBe('41261111222333000181550010000045671000045675')
  })

  it('NFC-e sem <dest>: destinatário ausente (confirmação manual)', () => {
    const r = parseNfeEntradaXml(PROC.replace(/<dest>[\s\S]*?<\/dest>/, '').replace('<mod>55</mod>', '<mod>65</mod>'))
    expect(r).toMatchObject({ destinatarioAusente: true, destinatarioDoc: '', modelo: 65 })
  })

  it('destinatário pessoa física', () => {
    const r = parseNfeEntradaXml(PROC.replace('<CNPJ>14605209000193</CNPJ>', '<CPF>52998224725</CPF>'))
    expect(r).toMatchObject({ destinatarioDoc: '52998224725', destinatarioTipo: 'CPF' })
  })

  it('data no leiaute antigo (dEmi) e sem cobrança', () => {
    const r = parseNfeEntradaXml(PROC.replace(/<dhEmi>.*?<\/dhEmi>/, '<dEmi>2009-05-01</dEmi>').replace(/<cobr>[\s\S]*?<\/cobr>/, ''))
    expect(r.dataEmissao).toBe('2009-05-01')
    expect(r.duplicatas).toEqual([])
  })

  it.each([
    ['<nfe><infNFe>', /malformado|NF-e/],
    ['<?xml version="1.0"?><CTe/>', /não contém NF-e/],
    ['<NFe xmlns="http://www.portalfiscal.inf.br/nfe"/>', /infNFe não encontrado/],
  ])('rejeita %s', (xml, erro) => {
    expect(() => parseNfeEntradaXml(xml)).toThrow(erro)
  })

  it('rejeita sem chave, sem CNPJ do emitente e destinatário sem documento', () => {
    const semChave = PROC.replace(/Id="NFe\d+"/, 'Id="X"').replace(/<protNFe[\s\S]*?<\/protNFe>/, '')
    expect(() => parseNfeEntradaXml(semChave)).toThrow(/chave de acesso/)
    expect(() => parseNfeEntradaXml(PROC.replace('<CNPJ>11222333000181</CNPJ>', '<CPF>52998224725</CPF>'))).toThrow(/Emitente sem CNPJ/)
    expect(() => parseNfeEntradaXml(PROC.replace('<CNPJ>14605209000193</CNPJ>', '<CNPJ>123</CNPJ>'))).toThrow(/Destinatário sem CNPJ\/CPF/)
  })

  it('normalizarCnpj', () => {
    expect(normalizarCnpj('11.222.333/0001-81')).toBe('11222333000181')
  })
})

describe('parseNfeEntradaXml — XML mínimo (campos opcionais ausentes)', () => {
  it('usa padrões quando faltam ide, endereço, totais, cProd/xProd e nItem', () => {
    const xml =
      '<NFe xmlns="http://www.portalfiscal.inf.br/nfe"><infNFe Id="NFe41261111222333000181550010000045671000045675">' +
      '<emit><CNPJ>11222333000181</CNPJ></emit>' +
      '<det><prod><qCom>0</qCom><vProd>9,90</vProd></prod></det><det><imposto/></det>' +
      '<cobr><dup><dVenc>2026-12-01</dVenc><vDup>9.90</vDup></dup></cobr></infNFe></NFe>'
    const r = parseNfeEntradaXml(xml)
    expect(r).toMatchObject({
      emitenteNome: '', serie: '1', numero: 0, naturezaOperacao: '', modelo: 55, valorTotal: 0, valorProdutos: 0,
      destinatarioAusente: true, emitIe: undefined, emitCep: undefined, emitUf: undefined, emitTelefone: undefined,
    })
    expect(r.dataEmissao).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(r.itens).toEqual([expect.objectContaining({ nItem: 1, descricao: 'Item', valorUnitario: 0, valorTotal: 9.9, cProd: undefined })])
    expect(r.duplicatas).toEqual([{ numero: undefined, vencimento: '2026-12-01', valor: 9.9 }])
  })
})
