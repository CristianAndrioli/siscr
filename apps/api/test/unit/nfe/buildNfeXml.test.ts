import { describe, expect, it } from 'vitest'
import { buildNfeXmlUnsigned, type BuildNfeXmlInput } from '../../../src/lib/nfe/buildNfeXml'
import {
  formatNfeXmlValidationErrors,
  validateNfeXmlDocumento,
} from '../../../src/lib/nfe/validateNfeXmlDocumento'

const CHAVE = '35261114605209000193550010000000121000000123'

export function nfeInput(over: Partial<BuildNfeXmlInput> = {}): BuildNfeXmlInput {
  return {
    chave44: CHAVE,
    ide: {
      cUF: '35', cNF: '00000012', natOp: 'Venda de mercadorias', mod: '55', serie: '1', nNF: '12',
      dhEmi: '2026-11-29T10:00:00-03:00', tpNF: '1', idDest: '1', cMunFG: '3550308', tpImp: '1',
      tpEmis: '1', cDV: '3', tpAmb: '2', finNFe: '1', indFinal: '1', indPres: '1', verProc: 'SISCR1.0',
    },
    emit: {
      cnpj: '14.605.209/0001-93', razaoSocial: 'Empresa Teste LTDA', nomeFantasia: 'Empresa Teste', ie: '123.456.789.110',
      crt: '1', logradouro: 'Rua A', numero: '10', bairro: 'Centro', codigoMunicipio: '3550308',
      cidade: 'São Paulo', uf: 'sp', cep: '01310-100',
    },
    dest: {
      tipo: 'PJ', nome: 'Cliente & Cia', cpfCnpj: '11.222.333/0001-81', indIeDest: '9', logradouro: 'Av B',
      numero: '200', bairro: 'Bela Vista', codigoMunicipio: '3550308', cidade: 'São Paulo', uf: 'SP', cep: '01310200',
    },
    itens: [
      { nItem: 1, cProd: 'P1', descricao: 'Produto 1', ncm: '8471.30.12', cfop: '5102', unidade: 'UN', quantidade: 2,
        valorUnitario: 50, desconto: 0, valorTotal: 100, origem: 0, icmsCsosn: '102', pisCst: '07', cofinsCst: '07' },
      { nItem: 2, cProd: 'P2', descricao: 'Produto 2', ncm: '84713012', cfop: '5102', unidade: 'CX', quantidade: 1,
        valorUnitario: 30, desconto: 5, valorTotal: 25, origem: 1 },
    ],
    modFrete: 9,
    formaPagamento: '1',
    valorTotalNota: 125,
    valorDescontoGlobal: 0,
    ...over,
  }
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

describe('buildNfeXmlUnsigned', () => {
  const xml = buildNfeXmlUnsigned(nfeInput())

  it('o XML gerado passa na validação local do leiaute 4.00', () => {
    const r = validateNfeXmlDocumento(xml)
    expect(r.errors).toEqual([])
    expect(r.ok).toBe(true)
  })

  it('infNFe 4.00 com Id = NFe + chave', () => {
    expect(xml).toContain(`<infNFe versao="4.00" Id="NFe${CHAVE}">`)
    expect(xml).toContain('<NFe xmlns="http://www.portalfiscal.inf.br/nfe">')
  })

  it('emitente: CNPJ/IE só dígitos, UF maiúscula, CEP 8 dígitos, xFant opcional', () => {
    expect(tag(xml, 'IE')).toBe('123456789110')
    expect(xml).toContain('<CNPJ>14605209000193</CNPJ><xNome>Empresa Teste LTDA</xNome><xFant>Empresa Teste</xFant>')
    expect(xml).toContain('<UF>SP</UF><CEP>01310100</CEP>')
    expect(buildNfeXmlUnsigned(nfeInput({ emit: { ...nfeInput().emit, nomeFantasia: null } }))).not.toContain('<xFant>')
  })

  it('emitente sem IE vira ISENTO; endereço vazio usa defaults do leiaute', () => {
    const x = buildNfeXmlUnsigned(nfeInput({ emit: { cnpj: '14605209000193', razaoSocial: 'X', crt: '1' } }))
    expect(x).toContain('<IE>ISENTO</IE>')
    expect(x).toContain('<xLgr>NAO INFORMADO</xLgr><nro>S/N</nro><xBairro>CENTRO</xBairro><cMun>3550308</cMun>')
  })

  it('destinatário PJ/PF, escape e país exterior', () => {
    expect(xml).toContain('<dest><CNPJ>11222333000181</CNPJ><xNome>Cliente &amp; Cia</xNome>')
    const pf = buildNfeXmlUnsigned(nfeInput({ dest: { ...nfeInput().dest!, tipo: 'PF', cpfCnpj: '529.982.247-25' } }))
    expect(pf).toContain('<CPF>52998224725</CPF>')
    const ex = buildNfeXmlUnsigned(nfeInput({ dest: { ...nfeInput().dest!, codigoPais: '0249' } }))
    expect(ex).toContain('<cPais>0249</cPais><xPais>Exterior</xPais>')
    expect(buildNfeXmlUnsigned(nfeInput({ dest: null }))).not.toContain('<dest>')
  })

  it('itens: quantidades com 4 casas, NCM limpo, desconto só quando > 0, CSOSN no Simples', () => {
    expect(xml).toContain('<NCM>84713012</NCM>')
    expect(xml).toContain('<qCom>2.0000</qCom><vUnCom>50.00</vUnCom><vProd>100.00</vProd>')
    const det1 = xml.match(/<det nItem="1">.*?<\/det>/)![0]
    const det2 = xml.match(/<det nItem="2">.*?<\/det>/)![0]
    expect(det1).not.toContain('<vDesc>')
    expect(det2).toContain('<vDesc>5.00</vDesc>')
    expect(det1).toContain('<ICMSSN102><orig>0</orig><CSOSN>102</CSOSN></ICMSSN102>')
    expect(det2).toContain('<orig>1</orig>')
  })

  it('CSOSN fora da tabela cai para 102; CRT 3 usa ICMS00', () => {
    const it0 = nfeInput().itens[0]!
    const x = buildNfeXmlUnsigned(nfeInput({ itens: [{ ...it0, icmsCsosn: '999' }] }))
    expect(x).toContain('<ICMSSN102>')
    const normal = buildNfeXmlUnsigned(nfeInput({ emit: { ...nfeInput().emit, crt: '3' } }))
    expect(normal).toContain('<ICMS00><orig>0</orig><CST>00</CST>')
    expect(validateNfeXmlDocumento(normal).ok).toBe(true)
  })

  it('totais: vProd = soma dos itens, vNF = total da nota, desconto global', () => {
    const x = buildNfeXmlUnsigned(nfeInput({ valorTotalNota: 115, valorDescontoGlobal: 10 }))
    const tot = x.match(/<ICMSTot>.*<\/ICMSTot>/)![0]
    expect(tag(tot, 'vProd')).toBe('125.00')
    expect(tag(tot, 'vDesc')).toBe('10.00')
    expect(tag(tot, 'vNF')).toBe('115.00')
  })

  it('pagamento: tPag com 2 dígitos; tPag 99 exige xPag', () => {
    expect(xml).toContain('<pag><detPag><tPag>01</tPag><vPag>125.00</vPag></detPag></pag>')
    const outros = buildNfeXmlUnsigned(nfeInput({ formaPagamento: '99' }))
    expect(outros).toContain('<tPag>99</tPag><xPag>Outros</xPag>')
    expect(validateNfeXmlDocumento(outros).ok).toBe(true)
  })

  it('textos: remove controles, colapsa espaços e trunca sem espaço final (rejeição 225)', () => {
    const it0 = nfeInput().itens[0]!
    const longo = 'A'.repeat(119) + ' BCDEF' // corte em 120 cai no espaço
    const x = buildNfeXmlUnsigned(nfeInput({ itens: [{ ...it0, descricao: `  Item\u0007  com\n quebra  ` }, { ...it0, nItem: 2, descricao: longo }] }))
    expect(x).toContain('<xProd>Item com quebra</xProd>')
    expect(x).toContain(`<xProd>${'A'.repeat(119)}</xProd>`)
    expect(validateNfeXmlDocumento(x).ok).toBe(true)
  })

  it('responsável técnico obrigatório', () => {
    expect(xml).toContain('<infRespTec><CNPJ>14605209000193</CNPJ>')
  })
})

describe('validateNfeXmlDocumento — rejeições locais', () => {
  const ok = buildNfeXmlUnsigned(nfeInput())
  const erros = (xml: string) => validateNfeXmlDocumento(xml).errors.map((e) => e.path)

  it('vazio, malformado, raiz errada, sem infNFe', () => {
    expect(validateNfeXmlDocumento('').errors[0]!.message).toBe('XML vazio.')
    expect(validateNfeXmlDocumento('<NFe><infNFe>').ok).toBe(false)
    expect(erros('<NotaFiscal/>')).toEqual(['/'])
    expect(erros('<NFe xmlns="http://www.portalfiscal.inf.br/nfe"/>')).toEqual(['/NFe'])
  })

  it('namespace e versão', () => {
    expect(erros(ok.replace('xmlns="http://www.portalfiscal.inf.br/nfe"', 'xmlns="urn:outro"'))).toContain('/NFe')
    expect(erros(ok.replace('versao="4.00"', 'versao="3.10"'))).toContain('/NFe/infNFe/@versao')
    expect(erros(ok.replace(`Id="NFe${CHAVE}"`, 'Id="NFe123"'))).toContain('/NFe/infNFe/@Id')
  })

  it.each([
    ['<serie>1</serie>', '<serie>001</serie>', '/NFe/infNFe/ide/serie'],
    ['<cNF>00000012</cNF>', '<cNF>12</cNF>', '/NFe/infNFe/ide/cNF'],
    ['<mod>55</mod>', '<mod>57</mod>', '/NFe/infNFe/ide/mod'],
    ['<tpAmb>2</tpAmb>', '<tpAmb>3</tpAmb>', '/NFe/infNFe/ide/tpAmb'],
    ['<CRT>1</CRT>', '<CRT>4</CRT>', '/NFe/infNFe/emit/CRT'],
    ['<cMun>3550308</cMun><xMun>São Paulo</xMun><UF>SP</UF><CEP>01310100</CEP>', '<cMun>355</cMun><xMun>São Paulo</xMun><UF>SP</UF><CEP>0131</CEP>', '/NFe/infNFe/emit/enderEmit/cMun'],
    ['<NCM>84713012</NCM>', '<NCM>847</NCM>', '/NFe/infNFe/det[1]/prod/NCM'],
    ['<CFOP>5102</CFOP>', '<CFOP>51</CFOP>', '/NFe/infNFe/det[1]/prod/CFOP'],
    ['<email>suporte@siscr.com.br</email>', '<email>sem-arroba</email>', '/NFe/infNFe/infRespTec/email'],
    ['<fone>1130000000</fone>', '<fone>12</fone>', '/NFe/infNFe/infRespTec/fone'],
  ])('troca %s por %s → erro em %s', (de, para, caminho) => {
    expect(erros(ok.replace(de, para))).toContain(caminho)
  })

  it('TString: texto com espaço nas pontas ou acima do tamanho', () => {
    expect(erros(ok.replace('<xNome>Empresa Teste LTDA</xNome>', '<xNome> Empresa</xNome>'))).toContain('/NFe/infNFe/emit/xNome')
    expect(erros(ok.replace('<natOp>Venda de mercadorias</natOp>', `<natOp>${'x'.repeat(61)}</natOp>`))).toContain('/NFe/infNFe/ide/natOp')
  })

  it('Simples exige ICMSSN*; grupo ICMS102 antigo é apontado', () => {
    const antigo = ok.replace(/ICMSSN102/g, 'ICMS102')
    const paths = erros(antigo)
    expect(paths).toContain('/NFe/infNFe/det/imposto/ICMS')
    expect(paths).toContain('/NFe/infNFe/det[1]/imposto/ICMS/ICMS102')
  })

  it('regime normal rejeita grupo desconhecido', () => {
    const normal = buildNfeXmlUnsigned(nfeInput({ emit: { ...nfeInput().emit, crt: '3' } }))
    expect(erros(normal.replace(/ICMS00/g, 'ICMS99'))).toContain('/NFe/infNFe/det[1]/imposto/ICMS/ICMS99')
  })

  it('sem itens, sem cEAN e sem ICMS', () => {
    const semItens = ok.replace(/<det nItem.*?<\/det>/g, '')
    expect(erros(semItens)).toContain('/NFe/infNFe')
    expect(erros(ok.replace('<cEAN>SEM GTIN</cEAN>', ''))).toContain('/NFe/infNFe/det[1]/prod/cEAN')
    expect(erros(ok.replace(/<ICMS>.*?<\/ICMS>/, ''))).toContain('/NFe/infNFe/det[1]/imposto/ICMS')
  })

  it('xPag só com tPag 99', () => {
    expect(erros(ok.replace('<tPag>01</tPag>', '<tPag>01</tPag><xPag>Cartão</xPag>'))).toContain('/NFe/infNFe/pag/detPag/xPag')
    expect(erros(ok.replace('<tPag>01</tPag>', '<tPag>99</tPag>'))).toContain('/NFe/infNFe/pag/detPag/xPag')
  })

  it('infRespTec ausente', () => {
    expect(erros(ok.replace(/<infRespTec>.*<\/infRespTec>/, ''))).toContain('/NFe/infNFe/infRespTec')
  })

  it('assinatura deve referenciar o Id e trazer o certificado', () => {
    const sig = (uri: string, cert = '<X509Data><X509Certificate>AAA</X509Certificate></X509Data>') =>
      ok.replace('</NFe>', `<Signature xmlns="http://www.w3.org/2000/09/xmldsig#"><SignedInfo><Reference URI="${uri}"/></SignedInfo><KeyInfo>${cert}</KeyInfo></Signature></NFe>`)
    expect(validateNfeXmlDocumento(sig(`#NFe${CHAVE}`)).ok).toBe(true)
    expect(erros(sig('#outro'))).toContain('/NFe/Signature/SignedInfo/Reference/@URI')
    expect(erros(sig(`#NFe${CHAVE}`, ''))).toContain('/NFe/Signature/KeyInfo')
  })

  it('acumula todos os erros e formata para mensagem única', () => {
    const r = validateNfeXmlDocumento(ok.replace('<mod>55</mod>', '<mod>1</mod>').replace('<tpAmb>2</tpAmb>', '<tpAmb>9</tpAmb>'))
    expect(r.errors).toHaveLength(2)
    expect(formatNfeXmlValidationErrors(r.errors)).toMatch(/^\/NFe\/infNFe\/ide\/mod: .* \| \/NFe\/infNFe\/ide\/tpAmb: /)
  })
})
