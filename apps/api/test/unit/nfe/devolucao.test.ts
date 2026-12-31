import { beforeAll, describe, expect, it } from 'vitest'
import { buildNfeXmlUnsigned, type ItemXml } from '../../../src/lib/nfe/buildNfeXml'
import {
  cfopDevolucaoCompra,
  cfopDevolucaoVenda,
  errosRegrasDevolucao,
  finalidadeProvavel,
  itemDevolvido,
  opcoesCfopDevolucao,
  opcoesDoItem,
  origemComSt,
  lerNfeOrigem,
  textoReferencia,
  valorNotaDevolucao,
} from '../../../src/lib/nfe/devolucao'
import { ajustarCfop } from '../../../src/lib/nfe/operacaoDestino'
import { signNfeXmlWithA1 } from '../../../src/lib/nfe/signNfeXml'
import { tributosDaLinha } from '../../../src/lib/nfe/tributosItem'
import { validateNfeBeforeXml } from '../../../src/lib/nfe/validateNfeBeforeXml'
import { validateNfeXmlDocumento } from '../../../src/lib/nfe/validateNfeXmlDocumento'
import { CHAVE_NFE_TESTE, nfeInput } from '../../helpers/nfeInput'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { validarXsd } from '../../helpers/xsd'

const CHAVE_ORIGEM = '35261111222333000181550010000045671000045678'

/** NF-e de compra de fornecedor do regime normal: item 1 com ICMS + ST + IPI, item 2 sem destaque. */
const XML_ORIGEM =
  `<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe versao="4.00" Id="NFe${CHAVE_ORIGEM}">` +
  '<ide><nNF>4567</nNF><serie>1</serie><dhEmi>2026-11-20T09:15:00-03:00</dhEmi></ide>' +
  '<emit><CNPJ>11222333000181</CNPJ></emit>' +
  '<det nItem="1"><prod><cProd>ABC</cProd><xProd>PARAFUSO</xProd><NCM>73181500</NCM><CFOP>5403</CFOP><uCom>CX</uCom>' +
  '<qCom>10.0000</qCom><vUnCom>12.50</vUnCom><vProd>125.00</vProd><vDesc>5.00</vDesc></prod><imposto>' +
  '<ICMS><ICMS10><orig>0</orig><CST>10</CST><modBC>3</modBC><vBC>120.00</vBC><pICMS>18.00</pICMS><vICMS>21.60</vICMS>' +
  '<modBCST>4</modBCST><pMVAST>40.00</pMVAST><vBCST>168.00</vBCST><pICMSST>18.00</pICMSST><vICMSST>8.64</vICMSST></ICMS10></ICMS>' +
  '<IPI><cEnq>999</cEnq><IPITrib><CST>50</CST><vBC>120.00</vBC><pIPI>5.00</pIPI><vIPI>6.00</vIPI></IPITrib></IPI></imposto></det>' +
  '<det nItem="2"><prod><cProd>XYZ</cProd><xProd>ARRUELA</xProd><NCM>73182200</NCM><CFOP>5102</CFOP><uCom>UN</uCom>' +
  '<qCom>4</qCom><vUnCom>2.50</vUnCom><vProd>10.00</vProd></prod><imposto><ICMS><ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102></ICMS></imposto></det>' +
  `</infNFe></NFe><protNFe><infProt><chNFe>${CHAVE_ORIGEM}</chNFe><cStat>100</cStat></infProt></protNFe></nfeProc>`

describe('regras da Sefaz para a devolução', () => {
  const ok = { finalidade: 4, tipoOperacao: 1, chaveReferenciada: CHAVE_ORIGEM, crt: '1', cfops: ['5202', '5411'] }
  it('devolução com chave e CFOP de devolução passa', () => {
    expect(errosRegrasDevolucao(ok)).toEqual([])
    expect(errosRegrasDevolucao({ ...ok, tipoOperacao: 0, cfops: ['1202', '2949'] })).toEqual([])
  })
  it('sem nota referenciada (321), CFOP que não é de devolução (327) e direção trocada', () => {
    expect(errosRegrasDevolucao({ ...ok, chaveReferenciada: null })[0]).toMatch(/321/)
    expect(errosRegrasDevolucao({ ...ok, cfops: ['5102'] })[0]).toMatch(/327/)
    expect(errosRegrasDevolucao({ ...ok, cfops: ['1202'] }).join(' ')).toMatch(/de entrada, mas a nota é de saída/)
  })
  it('MEI só usa 1202/2202/5202/6202/1553/2553 (1179); nota normal não usa CFOP de devolução (328)', () => {
    expect(errosRegrasDevolucao({ ...ok, crt: '4', cfops: ['5411'] })[0]).toMatch(/1179/)
    expect(errosRegrasDevolucao({ ...ok, crt: '4', cfops: ['5202'] })).toEqual([])
    expect(errosRegrasDevolucao({ finalidade: 1, tipoOperacao: 1, crt: '1', cfops: ['5202'] })[0]).toMatch(/328/)
    expect(errosRegrasDevolucao({ finalidade: 1, tipoOperacao: 1, crt: '1', cfops: ['5102'] })).toEqual([])
  })
})

describe('CFOP sugerido', () => {
  const semSt = (cfop: string) => ({ cfop, icms: { cst: '00', vICMSST: 0 } })
  it('devolução de compra espelha a finalidade da compra (o CFOP do fornecedor não decide)', () => {
    expect(cfopDevolucaoCompra(semSt('5102'), '1', '1')).toBe('5202') // padrão: revenda
    expect(cfopDevolucaoCompra(semSt('5101'), '1', '1', 'revenda')).toBe('5202')
    expect(cfopDevolucaoCompra(semSt('5101'), '1', '1', 'industrializacao')).toBe('5201')
    expect(cfopDevolucaoCompra(semSt('5102'), '2', '1', 'uso_consumo')).toBe('6556')
    expect(cfopDevolucaoCompra(semSt('5102'), '1', '1', 'ativo')).toBe('5553')
    expect(cfopDevolucaoCompra(semSt('5551'), '1', '1')).toBe('5553') // fornecedor indicou ativo
    expect(cfopDevolucaoCompra(semSt('5102'), '3', '1', 'industrializacao')).toBe('7201')
  })
  it('com ST na origem usa a variante com ST, inclusive quando só o ICMS do XML mostra a ST', () => {
    expect(cfopDevolucaoCompra({ cfop: '6403' }, '2', '1')).toBe('6411')
    expect(cfopDevolucaoCompra({ cfop: '5102', icms: { cst: '60' } }, '1', '1')).toBe('5411')
    expect(cfopDevolucaoCompra({ cfop: '5102', icms: { csosn: '500' } }, '1', '1', 'uso_consumo')).toBe('5413')
    expect(cfopDevolucaoCompra({ cfop: '5102', icms: { cst: '90', vICMSST: 3 } }, '1', '1', 'industrializacao')).toBe('5410')
    expect(cfopDevolucaoCompra({ cfop: '5403' }, '1', '1', 'ativo')).toBe('5412')
    expect(cfopDevolucaoCompra({ cfop: '5403' }, '3', '1')).toBe('7202') // exterior não tem variante com ST
    expect(origemComSt(semSt('5102'))).toBe(false)
  })
  it('MEI: sempre x202', () => {
    expect(cfopDevolucaoCompra({ cfop: '6403' }, '2', '4', 'uso_consumo')).toBe('6202')
  })
  it('finalidade provável pelo CFOP do fornecedor', () => {
    expect([finalidadeProvavel('5102'), finalidadeProvavel('6551'), finalidadeProvavel('5556')]).toEqual(['revenda', 'ativo', 'uso_consumo'])
  })
  it('devolução de venda (entrada) pelo CFOP e pelo ICMS da venda', () => {
    expect(cfopDevolucaoVenda(semSt('5102'), '1', '1')).toBe('1202')
    expect(cfopDevolucaoVenda(semSt('5101'), '1', '1')).toBe('1201')
    expect(cfopDevolucaoVenda(semSt('6102'), '2', '1')).toBe('2202')
    expect(cfopDevolucaoVenda({ cfop: '5405', icms: { csosn: '500' } }, '1', '1')).toBe('1411')
    expect(cfopDevolucaoVenda({ cfop: '5401' }, '1', '1')).toBe('1410')
    expect(cfopDevolucaoVenda(semSt('5101'), '1', '4')).toBe('1202')
  })
  it('opções da tela: só CFOPs válidos para o destino, com descrição; MEI só x202', () => {
    const interna = opcoesCfopDevolucao('compra', '1', '1')
    expect(interna.map((o) => o.cfop)).toEqual(['5202', '5411', '5201', '5410', '5556', '5413', '5553', '5412'])
    expect(interna.find((o) => o.cfop === '5556')).toEqual({ cfop: '5556', rotulo: 'Uso e consumo', descricao: 'Devolução de compra de material de uso ou consumo', st: false })
    expect(opcoesCfopDevolucao('compra', '3', '1').map((o) => o.cfop)).toEqual(['7202', '7201', '7556', '7553'])
    expect(opcoesCfopDevolucao('compra', '2', '4').map((o) => o.cfop)).toEqual(['6202'])
    expect(opcoesCfopDevolucao('venda', '2', '4').map((o) => o.cfop)).toEqual(['2202', '2553'])
    // Cada item só vê a família que combina com ele (com ou sem ST na compra).
    expect(opcoesDoItem(interna, true).map((o) => o.cfop)).toEqual(['5411', '5410', '5413', '5412'])
    expect(opcoesDoItem(interna, false).map((o) => o.cfop)).toEqual(['5202', '5201', '5556', '5553'])
    // Exterior e MEI não têm variante com ST: valem todas as opções.
    expect(opcoesDoItem(opcoesCfopDevolucao('compra', '3', '1'), true).map((o) => o.cfop)).toEqual(['7202', '7201', '7556', '7553'])
    expect(opcoesDoItem(opcoesCfopDevolucao('compra', '1', '4'), true).map((o) => o.cfop)).toEqual(['5202'])
    // Toda opção oferecida passa nas regras de devolução da Sefaz.
    for (const o of [...interna, ...opcoesCfopDevolucao('venda', '1', '1')]) {
      expect(errosRegrasDevolucao({ finalidade: 4, tipoOperacao: o.cfop.startsWith('5') ? 1 : 0, chaveReferenciada: CHAVE_ORIGEM, crt: '1', cfops: [o.cfop] })).toEqual([])
    }
  })
  it('ajuste do 1º dígito pela direção da nota', () => {
    expect(ajustarCfop('5202', '2', '1')).toBe('6202')
    expect(ajustarCfop('5202', '1', '0')).toBe('1202')
    expect(ajustarCfop('1202', '2', '0')).toBe('2202')
  })
})

describe('nota de origem e item devolvido', () => {
  const origem = lerNfeOrigem(XML_ORIGEM)

  it('lê chave, número, série e os tributos de cada item', () => {
    expect(origem).toMatchObject({ chave: CHAVE_ORIGEM, nNF: '4567', serie: '1', emitCnpj: '11222333000181' })
    expect(origem.itens[0]).toMatchObject({ nItem: 1, qCom: 10, vUnCom: 12.5, vDesc: 5, vIPI: 6, icms: { cst: '10', vICMS: 21.6, vBCST: 168, vICMSST: 8.64, pMVAST: 40 } })
    expect(origem.itens[1]!.icms).toMatchObject({ csosn: '102', vICMS: 0 })
    expect(textoReferencia(origem)).toBe(`Devolução referente à NF-e nº 4567, série 1 de 20/11/2026, chave ${CHAVE_ORIGEM}.`)
  })

  it('devolução parcial: valores e tributos na proporção da quantidade (Simples: CSOSN 900 com destaque)', () => {
    const it = itemDevolvido(origem.itens[0]!, 4, { crt: '1', cfop: '5411', tipoOperacao: 1 })
    expect(it).toMatchObject({
      quantidade: 4, valor_unitario: 12.5, desconto: 2, valor_total: 48, cfop: '5411',
      icms_csosn: '900', icms_cst: null, icms_base_calculo: 48, icms_aliquota: 18, icms_valor: 8.64,
      icms_st_base_calculo: 67.2, icms_st_valor: 3.46, icms_st_mva: 40,
      ipi_devolvido_valor: 2.4, devolucao_percentual: 40, pis_cst: '49', origem_n_item: 1,
    })
    expect(valorNotaDevolucao([it])).toBe(53.86) // 48 + ST 3,46 + IPI 2,40
  })

  it('devolução total usa os valores da origem; fornecedor do Simples não tem destaque', () => {
    const total = itemDevolvido(origem.itens[0]!, 10, { crt: '1', cfop: '5411', tipoOperacao: 1 })
    expect(total).toMatchObject({ valor_total: 120, icms_valor: 21.6, icms_st_valor: 8.64, ipi_devolvido_valor: 6, devolucao_percentual: 100 })
    const simples = itemDevolvido(origem.itens[1]!, 4, { crt: '1', cfop: '5202', tipoOperacao: 1 })
    expect(simples).toMatchObject({ icms_csosn: '900', icms_valor: null, icms_st_valor: null, ipi_devolvido_valor: null })
    expect(itemDevolvido(origem.itens[1]!, 1, { crt: '3', cfop: '1202', tipoOperacao: 0 })).toMatchObject({ icms_cst: '90', icms_csosn: null, pis_cst: '98' })
  })
})

describe('IE do destinatário', () => {
  const pessoa = { tipo: 'PJ', cpf_cnpj: '11222333000181', logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', cep: '01001000', codigo_municipio: '3550308' }
  const empresa = { cnpj: '14605209000193', logradouro: 'Rua A', numero: '1', bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', cep: '01001000', codigo_municipio: '3550308' }
  const itens = [{ cfop: '5102', ncm: '84713012', quantidade: 1, valor_unitario: 10, icms_csosn: '102', pis_cst: '49', cofins_cst: '49' }]

  it('contribuinte (indIEDest 1) leva a IE só com dígitos; isento e não contribuinte não levam', () => {
    const base = nfeInput()
    const xml = (indIeDest: string, ie: string | null) => buildNfeXmlUnsigned({ ...base, dest: { ...base.dest!, indIeDest, ie } })
    expect(xml('1', '110.042.490.114')).toContain('<indIEDest>1</indIEDest><IE>110042490114</IE></dest>')
    expect(xml('2', null)).toContain('<indIEDest>2</indIEDest></dest>')
    expect(xml('9', '123')).toContain('<indIEDest>9</indIEDest></dest>')
  })

  it('contribuinte sem IE no cadastro é recusado antes de gerar o XML', () => {
    const r = validateNfeBeforeXml({ empresa, filial: null, pessoa: { ...pessoa, ind_ie_dest: '1', inscricao_estadual: '' }, itens })
    expect(r.ok).toBe(false)
    expect(r.ok ? [] : r.errors.join(' ')).toMatch(/contribuinte do ICMS sem Inscrição Estadual/)
    const ok = validateNfeBeforeXml({ empresa, filial: null, pessoa: { ...pessoa, ind_ie_dest: '1', inscricao_estadual: '110.042.490.114' }, itens })
    expect(ok.ok ? [] : ok.errors.filter((e) => /Inscrição Estadual/.test(e))).toEqual([])
  })
})

describe('XML da devolução × XSD oficial (PL 010i)', () => {
  let pfx: TestPfx
  beforeAll(() => {
    pfx = makeTestPfx()
  })

  const comoItemXml = (linha: ReturnType<typeof itemDevolvido>, nItem: number): ItemXml => ({
    nItem, cProd: `P${nItem}`, descricao: linha.descricao, ncm: linha.ncm, cfop: linha.cfop, unidade: linha.unidade,
    quantidade: linha.quantidade, valorUnitario: linha.valor_unitario, desconto: linha.desconto, origem: linha.origem,
    ipiDevolvido: linha.ipi_devolvido_valor ? { pDevol: linha.devolucao_percentual, vIPIDevol: linha.ipi_devolvido_valor } : null,
    ...tributosDaLinha(linha as unknown as Record<string, unknown>, linha.valor_total),
  })

  async function validar(xml: string) {
    const assinado = await signNfeXmlWithA1(xml, CHAVE_NFE_TESTE, pfx.pfxBytes, pfx.password)
    return { xsd: await validarXsd(assinado, 'nfe', 'nfe_v4.00.xsd'), local: validateNfeXmlDocumento(xml).errors }
  }

  it('devolução de compra: NFref, CSOSN 900 com ICMS e ST, impostoDevol, totais e sem pagamento', async () => {
    const origem = lerNfeOrigem(XML_ORIGEM)
    const linhas = [itemDevolvido(origem.itens[0]!, 4, { crt: '1', cfop: '5411', tipoOperacao: 1 }), itemDevolvido(origem.itens[1]!, 2, { crt: '1', cfop: '5202', tipoOperacao: 1 })]
    const base = nfeInput()
    const xml = buildNfeXmlUnsigned({
      ...base,
      ide: { ...base.ide, natOp: 'Devolução de compra', finNFe: '4', tpNF: '1', indFinal: '0', indPres: '9', indIntermed: '0', refNFe: CHAVE_ORIGEM },
      dest: { ...base.dest!, ie: '110042490114', indIeDest: '1' },
      itens: linhas.map((l, i) => comoItemXml(l, i + 1)),
      formaPagamento: '1',
      valorTotalNota: valorNotaDevolucao(linhas),
    })
    expect(xml).toContain(`<verProc>SISCR1.0</verProc><NFref><refNFe>${CHAVE_ORIGEM}</refNFe></NFref></ide>`)
    expect(xml).toContain('<finNFe>4</finNFe>')
    // Fornecedor contribuinte leva a IE (sem ela, rejeição 232).
    expect(xml).toContain('<indIEDest>1</indIEDest><IE>110042490114</IE></dest>')
    expect(xml).toContain('<ICMSSN900><orig>0</orig><CSOSN>900</CSOSN><modBC>3</modBC><vBC>48.00</vBC><pICMS>18.00</pICMS><vICMS>8.64</vICMS><modBCST>4</modBCST><pMVAST>40.00</pMVAST><vBCST>67.20</vBCST><pICMSST>18.00</pICMSST><vICMSST>3.46</vICMSST></ICMSSN900>')
    expect(xml).toContain('<impostoDevol><pDevol>40.00</pDevol><IPI><vIPIDevol>2.40</vIPIDevol></IPI></impostoDevol>')
    expect(xml).toContain('<vBCST>67.20</vBCST><vST>3.46</vST>')
    expect(xml).toContain('<vIPIDevol>2.40</vIPIDevol><vPIS>0.00</vPIS>')
    expect(xml).toContain('<vNF>58.86</vNF>') // 48 + 5 (2 arruelas) + ST 3,46 + IPI 2,40
    expect(xml).toContain('<pag><detPag><tPag>90</tPag><vPag>0.00</vPag></detPag></pag>')
    const r = await validar(xml)
    expect(r.xsd).toEqual([])
    expect(r.local).toEqual([])
  })

  it('devolução de venda: NF-e de entrada (tpNF 0) com CFOP 1202 e PIS/COFINS 98', async () => {
    const origem = lerNfeOrigem(XML_ORIGEM)
    const linha = itemDevolvido(origem.itens[1]!, 1, { crt: '1', cfop: '1202', tipoOperacao: 0 })
    const base = nfeInput()
    const xml = buildNfeXmlUnsigned({
      ...base,
      ide: { ...base.ide, natOp: 'Devolução de venda', finNFe: '4', tpNF: '0', refNFe: CHAVE_ORIGEM },
      itens: [comoItemXml(linha, 1)],
      valorTotalNota: linha.valor_total,
    })
    expect(xml).toContain('<tpNF>0</tpNF>')
    expect(xml).toContain('<CFOP>1202</CFOP>')
    expect(xml).toContain('<ICMSSN900><orig>0</orig><CSOSN>900</CSOSN></ICMSSN900>')
    expect(xml).toContain('<PISOutr><CST>98</CST>')
    const r = await validar(xml)
    expect(r.xsd).toEqual([])
    expect(r.local).toEqual([])
  })
})
