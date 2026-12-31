import { describe, expect, it } from 'vitest'
import { CCLASSTRIB_IBS_CBS, CST_IBS_CBS } from '../../../src/lib/fiscal/dados/cclassTrib'
import { ITENS_ANEXOS_LC214 } from '../../../src/lib/fiscal/dados/anexosLc214'
import { TABELA_CEST } from '../../../src/lib/fiscal/dados/cest'
import {
  buscarClassTrib,
  cestCompativel,
  classTribCompativel,
  itensDoAnexoPorNcm,
  sugerirCestPorNcm,
  sugerirClassTribPorNcm,
} from '../../../src/lib/fiscal/sugestoes'
import { padraoLike, palavrasChave } from '../../../src/lib/fiscal/sugerirNcm'

const HOJE = '2026-12-31'
const codigos = (ncm: string) => sugerirClassTribPorNcm(ncm, { hoje: HOJE }).map((s) => s.cClassTrib)

describe('tabelas oficiais geradas', () => {
  it('cClassTrib e CST do Informe Técnico 2025.002 (cada cClassTrib aponta para um CST da tabela)', () => {
    expect(CCLASSTRIB_IBS_CBS.length).toBeGreaterThan(150)
    const csts = new Set(CST_IBS_CBS.map((c) => c.cst))
    expect(CCLASSTRIB_IBS_CBS.every((c) => csts.has(c.cst) && /^\d{6}$/.test(c.cClassTrib))).toBe(true)
    expect(CCLASSTRIB_IBS_CBS.find((c) => c.cClassTrib === '000001')).toMatchObject({ cst: '000', pRedIBS: 0 })
  })

  it('anexos da LC 214 com NCM e CEST do Convênio 142/18', () => {
    expect(new Set(ITENS_ANEXOS_LC214.map((i) => i.anexo))).toEqual(new Set([1, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]))
    expect(TABELA_CEST.length).toBeGreaterThan(900)
    expect(TABELA_CEST.every((c) => /^\d{7}$/.test(c.cest))).toBe(true)
  })
})

describe('cClassTrib sugerido pelo NCM (LC 214/2025)', () => {
  it('arroz (Anexo I, cesta básica) → redução de 100%', () => {
    const s = sugerirClassTribPorNcm('1006.30.21', { hoje: HOJE })
    expect(s[0]).toMatchObject({ cClassTrib: '200003', cst: '200', pRedIBS: 100, motivo: 'LC 214/2025, Anexo I, item 1' })
    expect(s[0]!.condicao).toMatch(/Arroz/)
    expect(s.at(-1)!.cClassTrib).toBe('000001') // tributação integral sempre como alternativa
  })

  it('farinha de trigo: Anexo I (zero) vem antes do Anexo VII (60%), que a ressalva', () => {
    const c = codigos('11010010')
    expect(c.indexOf('200003')).toBeLessThan(c.indexOf('200034'))
  })

  it('hortícolas do Anexo XV, menos cogumelos (exceção do item)', () => {
    expect(codigos('07020000')).toContain('200014')
    expect(codigos('07095100')).not.toContain('200014')
    expect(itensDoAnexoPorNcm('07108000').some((x) => x.item.anexo === 15)).toBe(false)
  })

  it('crustáceos: inclui 0306.1, mas não a exceção 0306.11 (lagosta)', () => {
    expect(itensDoAnexoPorNcm('03061700').some((x) => x.item.anexo === 7)).toBe(true)
    expect(itensDoAnexoPorNcm('03061100').some((x) => x.item.anexo === 7)).toBe(false)
  })

  it('medicamento do Anexo XIV → 200009; produto comum só tem a tributação integral', () => {
    expect(codigos('30049069')).toContain('200009')
    expect(codigos('84713012')).toEqual(['000001'])
    expect(codigos('12')).toEqual(['000001'])
  })

  it('busca por texto e compatibilidade CST × cClassTrib', () => {
    expect(buscarClassTrib('higiene pessoal', { hoje: HOJE }).map((c) => c.cClassTrib)).toContain('200035')
    expect(buscarClassTrib('200034', { hoje: HOJE })).toHaveLength(1)
    expect(classTribCompativel('200', '200034')).toBe(true)
    expect(classTribCompativel('000', '200034')).toBe(false)
  })
})

describe('CEST pelo NCM (Convênio ICMS 142/2018)', () => {
  it('catalisador automotivo → CEST de autopeças; mais específico primeiro', () => {
    const s = sugerirCestPorNcm('38151210')
    expect(s[0]).toMatchObject({ cest: '0100100', segmento: 'AUTOPEÇAS' })
    expect(s.every((x, i) => i === 0 || x.especificidade <= s[i - 1]!.especificidade)).toBe(true)
    expect(cestCompativel('01.001.00', '38151210')).toBe(true)
    expect(cestCompativel('0100100', '84713012')).toBe(false)
  })

  it('NCM curto ou sem CEST não sugere nada', () => {
    expect(sugerirCestPorNcm('38')).toEqual([])
  })
})

describe('preparação da busca de NCM', () => {
  it('palavras-chave sem acento, sem medidas e sem plural simples', () => {
    expect(palavrasChave('Parafusos sextavados de aço inox 10 un')).toEqual(['parafuso', 'sextavado', 'aco', 'inox'])
  })

  it('padrão LIKE tolera acento e cedilha', () => {
    expect(padraoLike('maquina')).toBe('m_q__n')
    expect(padraoLike('parafuso')).toBe('p_r_f_s')
    expect(padraoLike('aco')).toBeNull()
  })
})

describe('consulta de GTIN (NT 2022.001)', () => {
  it('envelope SOAP com consGTIN válido no XSD oficial', async () => {
    const { envelopeConsGtin, montarConsGtin } = await import('../../../src/lib/nfe/consultaGtin')
    const { validarXsd } = await import('../../helpers/xsd')
    expect(envelopeConsGtin('789 1000 31550 7')).toContain('<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin">')
    expect(await validarXsd(montarConsGtin('7891000315507'), 'nfe-gtin', 'consGTIN_v1.00.xsd')).toEqual([])
  })

  it('retorno com mais de um CEST, NCM inválido e resposta sem retConsGTIN', async () => {
    const { parseRetConsGtin } = await import('../../../src/lib/nfe/consultaGtin')
    const r = parseRetConsGtin('<retConsGTIN versao="1.00"><cStat>9498</cStat><xMotivo>NCM invalido</xMotivo><xProd>X</xProd><NCM>1234</NCM><CEST>1700100</CEST><CEST>1700200</CEST></retConsGTIN>', '7891000315507')
    expect(r).toMatchObject({ encontrado: true, ncm: null, cest: ['1700100', '1700200'], gtin: '7891000315507' })
    expect(parseRetConsGtin('<html>erro</html>', '7891000315507')).toMatchObject({ cStat: '', encontrado: false })
  })
})

describe('retorno real do SVRS (retConsGTIN escapado no ccgConsGTINResult)', () => {
  it('lê o resultado escapado e em CDATA', async () => {
    const { parseRetConsGtin } = await import('../../../src/lib/nfe/consultaGtin')
    const ret = '<retConsGTIN versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><verAplic>RS20220511</verAplic><cStat>9490</cStat><xMotivo>Consulta realizada com sucesso</xMotivo><dhResp>2026-12-31T15:40:12-03:00</dhResp><GTIN>7891150081321</GTIN><tpGTIN>13</tpGTIN><xProd>SABAO EM PO &amp; AMACIANTE</xProd><NCM>34022000</NCM></retConsGTIN>'
    const escapado = ret.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const soap = (corpo: string) =>
      `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><ccgConsGTINResponse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin"><ccgConsGTINResult>${corpo}</ccgConsGTINResult></ccgConsGTINResponse></soap:Body></soap:Envelope>`
    for (const corpo of [escapado, `<![CDATA[${ret}]]>`]) {
      expect(parseRetConsGtin(soap(corpo), '7891150081321')).toMatchObject({
        cStat: '9490', encontrado: true, gtin: '7891150081321', ncm: '34022000', descricao: 'SABAO EM PO & AMACIANTE', cest: [],
      })
    }
  })
})

describe('peso das palavras na busca de NCM', () => {
  it('primeira palavra pesa mais; embalagem pesa pouco', async () => {
    const { pesoPalavra } = await import('../../../src/lib/fiscal/sugerirNcm')
    expect(pesoPalavra('desodorante', 0)).toBe(3)
    expect(pesoPalavra('rexona', 1)).toBe(1)
    expect(pesoPalavra('aerossol', 4)).toBe(0.5)
    expect(pesoPalavra('lata', 0)).toBe(0.5)
  })
})
