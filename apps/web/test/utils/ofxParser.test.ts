import { describe, expect, it } from 'vitest'
import { OFXParseError, ofxSummary, parseOFX } from '../../src/utils/ofxParser'

const OFX1 = [
  'OFXHEADER:100',
  'DATA:OFXSGML',
  'VERSION:102',
  '',
  '<OFX>',
  '<BANKMSGSRSV1><STMTTRNRS><STMTRS>',
  '<CURDEF>BRL',
  '<BANKACCTFROM><BANKID>0341',
  '<ACCTID>12345-6',
  '<ACCTTYPE>CHECKING',
  '</BANKACCTFROM>',
  '<BANKTRANLIST>',
  '<DTSTART>20261101000000[-03:BRT]',
  '<DTEND>20261130235959[-03:BRT]',
  '<STMTTRN>',
  '<TRNTYPE>CREDIT',
  '<DTPOSTED>20261105120000[-03:BRT]',
  '<TRNAMT>1500,00',
  '<FITID>A1',
  '<MEMO>PIX RECEBIDO CLIENTE',
  '</STMTTRN>',
  '<STMTTRN>',
  '<TRNTYPE>DEBIT',
  '<DTPOSTED>20261110',
  '<TRNAMT>-89.90',
  '<FITID>A2',
  '<NAME>TARIFA',
  '</STMTTRN>',
  '<STMTTRN>',
  '<TRNTYPE>DEBIT',
  '<DTPOSTED>20261111',
  '<TRNAMT>0',
  '<FITID>A3',
  '<MEMO>ZERADO',
  '</STMTTRN>',
  '</BANKTRANLIST>',
  '<LEDGERBAL><BALAMT>5410,10',
  '<DTASOF>20261130',
  '</LEDGERBAL>',
  '</STMTRS></STMTTRNRS></BANKMSGSRSV1>',
  '</OFX>',
].join('\n')

describe('parseOFX — OFX 1.x (SGML, bancos brasileiros)', () => {
  const r = parseOFX(OFX1)

  it('lê banco, período e saldo (vírgula decimal)', () => {
    expect(r.bank).toEqual({ bankid: '0341', acctid: '12345-6', accttype: 'CHECKING' })
    expect(r.dateStart).toBe('2026-11-01')
    expect(r.dateEnd).toBe('2026-11-30')
    expect(r.balAmount).toBeCloseTo(5410.1)
    expect(r.currency).toBe('BRL')
  })

  it('converte transações (tipo, valor absoluto, data ISO, MEMO ou NAME) e ignora valor zero', () => {
    expect(r.transactions.map((t) => [t.fitid, t.tipo, t.valor, t.data, t.descricao])).toEqual([
      ['A1', 'credito', 1500, '2026-11-05', 'PIX RECEBIDO CLIENTE'],
      ['A2', 'debito', 89.9, '2026-11-10', 'TARIFA'],
    ])
  })

  it('resumo considera créditos e débitos', () => {
    expect(JSON.stringify(ofxSummary(r))).toContain('1500')
  })
})

describe('parseOFX — OFX 2.x (XML)', () => {
  it('lê transações do XML', () => {
    const xml =
      '<?xml version="1.0"?><OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKACCTFROM><BANKID>001</BANKID><ACCTID>9</ACCTID></BANKACCTFROM>' +
      '<BANKTRANLIST><STMTTRN><TRNTYPE>DEP</TRNTYPE><DTPOSTED>20261201</DTPOSTED><TRNAMT>10.5</TRNAMT><FITID>X</FITID><NAME>DEPOSITO</NAME></STMTTRN></BANKTRANLIST>' +
      '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>'
    const r = parseOFX(xml)
    expect(r.bank.bankid).toBe('001')
    expect(r.transactions).toMatchObject([{ fitid: 'X', tipo: 'credito', valor: 10.5, data: '2026-12-01', descricao: 'DEPOSITO' }])
  })
})

describe('parseOFX — erros', () => {
  it('sem bloco <OFX>', () => {
    expect(() => parseOFX('qualquer coisa')).toThrow(OFXParseError)
  })
  it('sem transações válidas', () => {
    expect(() => parseOFX('<OFX><BANKTRANLIST></BANKTRANLIST></OFX>')).toThrow(/Nenhuma transação/)
  })
})
