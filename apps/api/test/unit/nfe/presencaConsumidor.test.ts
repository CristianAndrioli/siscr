import { describe, expect, it } from 'vitest'
import { idDestComPresenca, indIntermedPara, resolverIndFinal, resolverIndPres } from '../../../src/lib/nfe/operacaoDestino'
import { responsavelTecnico } from '../../../src/lib/nfe/respTec'

describe('consumidor final e presença do comprador', () => {
  it('indFinal automático pelo destinatário; escolha da nota prevalece', () => {
    expect(resolverIndFinal(null, '9')).toBe('1')
    expect(resolverIndFinal(null, '1')).toBe('0') // contribuinte com IE
    expect(resolverIndFinal(1, '1')).toBe('1')
    expect(resolverIndFinal('0', '9')).toBe('0')
  })

  it('indPres: padrão por destino; 4 (só NFC-e) não é aceito na NF-e', () => {
    expect(resolverIndPres(null, '1')).toBe('1')
    expect(resolverIndPres(null, '2')).toBe('9')
    expect(resolverIndPres(2, '2')).toBe('2')
    expect(resolverIndPres(4, '1')).toBe('1')
  })

  it('venda presencial a consumidor de outra UF vira operação interna; demais casos mantêm', () => {
    expect(idDestComPresenca('2', '1', '1', '9')).toBe('1')
    expect(idDestComPresenca('2', '2', '1', '9')).toBe('2')
    expect(idDestComPresenca('2', '1', '0', '1')).toBe('2')
    expect(idDestComPresenca('3', '1', '1', '9')).toBe('3')
  })

  it('indIntermed só nas vendas não presenciais', () => {
    expect(['1', '2', '3', '5', '9'].map((p) => indIntermedPara(p as never))).toEqual([null, '0', '0', null, '0'])
  })
})

describe('responsável técnico (infRespTec)', () => {
  const cfg = { RESP_TEC_CNPJ: '11.222.333/0001-81', RESP_TEC_CONTATO: 'Equipe SISCR', RESP_TEC_EMAIL: 'suporte@siscr.com.br', RESP_TEC_FONE: '(11) 4000-1234' }

  it('configuração do Worker vence os dados do emitente', () => {
    expect(responsavelTecnico(cfg, { cnpj: '14605209000193', email: 'a@b.com', fone: '11999998888' })).toEqual({
      cnpj: '11222333000181', contato: 'Equipe SISCR', email: 'suporte@siscr.com.br', fone: '1140001234',
    })
  })

  it('sem configuração: CNPJ e telefone do emitente; sem telefone, erro claro', () => {
    expect(responsavelTecnico({}, { cnpj: '14605209000193', email: '', fone: '11 3333-4444' })).toMatchObject({
      cnpj: '14605209000193', email: 'suporte@siscr.com.br', fone: '1133334444',
    })
    expect(() => responsavelTecnico({}, { cnpj: '14605209000193', email: 'x@y.com', fone: '' })).toThrow(/telefone da empresa/)
    // configuração incompleta não é usada
    expect(responsavelTecnico({ RESP_TEC_CNPJ: '11222333000181' }, { cnpj: '14605209000193', fone: '1133334444' }).cnpj).toBe('14605209000193')
  })
})
