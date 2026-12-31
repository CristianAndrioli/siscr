import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { municipioIbge } from '../../../src/lib/fiscal/municipios'
import { code128 } from '../../../src/lib/pdf/base'
import { gerarDanfePdf } from '../../../src/lib/pdf/danfe'
import { gerarDanfsePdf } from '../../../src/lib/pdf/danfse'
import { pdfDoXml } from '../../../src/lib/pdf/documentoAuxiliar'
import * as F from '../../../src/lib/pdf/formato'
import { textoDoPdf } from '../../helpers/pdfTexto'

const CHAVE_NFSE = '355030822146052090001930000000000000426120000123A'
const NS = 'http://www.sped.fazenda.gov.br/nfse'

function nfseXml(o: { toma?: string; extraValores?: string; ibscbs?: string; desc?: string; tribMun?: string; totTrib?: string } = {}) {
  return (
    `<NFSe versao="1.02" xmlns="${NS}"><infNFSe Id="NFS${CHAVE_NFSE}">` +
    '<xLocEmi>São Paulo</xLocEmi><xLocPrestacao>São Paulo</xLocPrestacao><nNFSe>42</nNFSe>' +
    '<cLocIncid>3550308</cLocIncid><xLocIncid>São Paulo</xLocIncid><xTribNac>Consultoria em gestão.</xTribNac>' +
    '<xNBS>Serviços de consultoria</xNBS><verAplic>Sefin</verAplic><ambGer>2</ambGer><tpEmis>1</tpEmis>' +
    '<procEmi>1</procEmi><cStat>100</cStat><dhProc>2026-12-31T10:20:30-03:00</dhProc><nDFSe>1</nDFSe>' +
    '<emit><CNPJ>14605209000193</CNPJ><xNome>EMPRESA TESTE LTDA</xNome><enderNac><xLgr>Rua A</xLgr><nro>10</nro>' +
    '<xBairro>Centro</xBairro><cMun>3550308</cMun><UF>SP</UF><CEP>01001000</CEP></enderNac><fone>1133334444</fone>' +
    '<email>fiscal@empresa.test</email></emit>' +
    `<valores>${o.extraValores ?? ''}<vLiq>970.00</vLiq></valores>` +
    (o.ibscbs ?? '') +
    '<DPS versao="1.02"><infDPS Id="DPS1"><tpAmb>2</tpAmb><dhEmi>2026-12-31T10:19:00-03:00</dhEmi>' +
    '<verAplic>SISCR</verAplic><serie>1</serie><nDPS>7</nDPS><dCompet>2026-12-31</dCompet><tpEmit>1</tpEmit>' +
    '<finNFSe>0</finNFSe><cLocEmi>3550308</cLocEmi><prest><CNPJ>14605209000193</CNPJ><regTrib><opSimpNac>3</opSimpNac>' +
    '<regApTribSN>1</regApTribSN><regEspTrib>0</regEspTrib></regTrib></prest>' +
    (o.toma ?? '<toma><CNPJ>11222333000181</CNPJ><xNome>CLIENTE EXEMPLO SA</xNome><end><endNac><cMun>4106902</cMun><CEP>81000000</CEP></endNac><xLgr>Rua B</xLgr><nro>5</nro><xBairro>Batel</xBairro></end></toma>') +
    '<indDest>0</indDest>' +
    `<serv><locPrest><cLocPrestacao>3550308</cLocPrestacao></locPrest><cServ><cTribNac>170101</cTribNac><cNBS>113011000</cNBS><xDescServ>${o.desc ?? 'Consultoria mensal'}</xDescServ></cServ></serv>` +
    '<valores><vServPrest><vServ>1000.00</vServ></vServPrest><trib>' +
    (o.tribMun ?? '<tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>2</tpRetISSQN><pAliq>3.00</pAliq></tribMun>') +
    (o.totTrib ?? '<totTrib><pTotTribSN>6.00</pTotTribSN></totTrib>') +
    '</trib></valores></infDPS></DPS></infNFSe></NFSe>'
  )
}

describe('formatação e tabelas', () => {
  it('documentos, CEP, telefone, datas e valores', () => {
    expect(F.documento('14605209000193')).toBe('14.605.209/0001-93')
    expect(F.documento('12abc34501de35')).toBe('12.ABC.345/01DE-35')
    expect(F.documento('12345678909')).toBe('123.456.789-09')
    expect(F.cep('1310200')).toBe('01.310-200')
    expect(F.telefone('11999998888')).toBe('(11) 99999-8888')
    expect(F.dataHora('2026-12-31T18:19:29-03:00')).toBe('31/12/2026 18:19:29')
    expect(F.moeda('1234.5')).toBe('R$ 1.234,50')
    expect(F.moeda('')).toBe('-')
  })

  it('município pelo código IBGE', () => {
    expect(municipioIbge('3550308')).toEqual({ nome: 'São Paulo', uf: 'SP' })
    expect(municipioIbge('4106902')).toEqual({ nome: 'Curitiba', uf: 'PR' })
    expect(municipioIbge('0000000')).toBeNull()
  })
})

describe('Code 128', () => {
  it('"1234" em 128C: start C, 12, 34, verificador 82 e stop', () => {
    // (105 + 12×1 + 34×2) mod 103 = 82
    const larguras = code128('1234')
    expect(larguras.reduce((s, w) => s + w, 0)).toBe(11 * 4 + 13)
    expect(larguras.slice(0, 6).join('')).toBe('211232') // START C
    expect(larguras.slice(-7).join('')).toBe('2331112') // STOP
    expect(larguras.slice(6, 12).join('')).toBe('112232') // 12
    expect(larguras.slice(12, 18).join('')).toBe('131123') // 34
    expect(larguras.slice(18, 24).join('')).toBe('121241') // 82 (conferido com o JsBarcode)
  })

  it('chave com CNPJ alfanumérico mistura 128C e 128A sem perder caracteres', () => {
    const chave = '3526121AB2CD3E000148550010000000131398584629'
    const l = code128(chave)
    // toda largura é de 1 a 4 módulos e o total fecha em símbolos de 11 + stop de 13
    expect(l.every((w) => w >= 1 && w <= 4)).toBe(true)
    expect((l.reduce((s, w) => s + w, 0) - 13) % 11).toBe(0)
    expect(code128(chave).length).toBeLessThan(code128(chave.replace(/\d/g, 'A')).length)
  })
})

describe('DANFSe (NT 008)', () => {
  it('uma página com cabeçalho, chave, participantes, ISSQN retido e Simples', async () => {
    const pdf = await gerarDanfsePdf(nfseXml())
    const [pag, ...resto] = await textoDoPdf(pdf)
    expect(resto).toHaveLength(0)
    for (const t of [
      'DANFSe v2.1',
      'Documento Auxiliar da NFS-e',
      'NFS-e SEM VALIDADE JURÍDICA',
      'Município: São Paulo / SP',
      CHAVE_NFSE,
      'Prestador',
      'NFS-e Gerada',
      '14.605.209/0001-93',
      'EMPRESA TESTE LTDA',
      'Optante - Microempresa', // descrição longa sai com reticências (2.4.5)
      'CLIENTE EXEMPLO SA',
      'Curitiba / PR',
      '4106902 / 81.000-000',
      'O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO',
      'INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e',
      '17.01.01',
      '1.1301.10.00',
      'Retido pelo Tomador',
      '3,00%',
      'R$ 1.000,00',
      'R$ 970,00',
      'Alíquota no Simples Nacional: 6,00%',
    ]) {
      expect(pag, t).toContain(t)
    }
    expect(pag).not.toContain('CANCELADA')
  })

  it('sem tomador, sem ISSQN, com IBS/CBS e totais aproximados em R$', async () => {
    const ibscbs =
      '<IBSCBS><cLocalidadeIncid>3550308</cLocalidadeIncid><xLocalidadeIncid>São Paulo</xLocalidadeIncid>' +
      '<valores><vBC>1000.00</vBC><uf><pIBSUF>0.10</pIBSUF><pAliqEfetUF>0.10</pAliqEfetUF></uf><mun><pIBSMun>0.00</pIBSMun><pAliqEfetMun>0.00</pAliqEfetMun></mun>' +
      '<fed><pCBS>0.90</pCBS><pAliqEfetCBS>0.90</pAliqEfetCBS></fed></valores>' +
      '<totCIBS><vTotNF>1010.00</vTotNF><gIBS><vIBSTot>1.00</vIBSTot><gIBSUFTot><vDifUF>0</vDifUF><vIBSUF>1.00</vIBSUF></gIBSUFTot>' +
      '<gIBSMunTot><vDifMun>0</vDifMun><vIBSMun>0.00</vIBSMun></gIBSMunTot></gIBS><gCBS><vDifCBS>0</vDifCBS><vCBS>9.00</vCBS></gCBS></totCIBS></IBSCBS>'
    const xml = nfseXml({
      toma: '',
      ibscbs,
      tribMun: '',
      totTrib: '<totTrib><vTotTrib><vTotTribFed>10.00</vTotTribFed><vTotTribEst>0.00</vTotTribEst><vTotTribMun>20.00</vTotTribMun></vTotTrib></totTrib>',
    })
    const [pag] = await textoDoPdf(await gerarDanfsePdf(xml))
    expect(pag).toContain('TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
    expect(pag).toContain('DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e')
    expect(pag).toContain('TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN')
    expect(pag).toContain('R$ 9,00') // CBS
    expect(pag).toContain('R$ 10,00') // total IBS/CBS
    expect(pag).toContain('R$ 1.010,00') // líquido + IBS/CBS
    expect(pag).toContain('Federais: R$ 10,00; Estaduais: R$ 0,00; Municipais: R$ 20,00')
  })

  it('descrição enorme continua em uma única página (item 2.2) e cortada com reticências', async () => {
    const pags = await textoDoPdf(await gerarDanfsePdf(nfseXml({ desc: 'Serviço detalhado '.repeat(600) })))
    expect(pags).toHaveLength(1)
    expect(pags[0]).toContain('...')
  })

  it('cancelada leva a marca d\'água; XML de DPS não gera DANFSe; NFS-e mínima não quebra', async () => {
    expect((await textoDoPdf(await gerarDanfsePdf(nfseXml(), { cancelada: true })))[0]).toContain('CANCELADA')
    await expect(gerarDanfsePdf(`<DPS xmlns="${NS}"><infDPS/></DPS>`)).rejects.toThrow(/NFS-e autorizada/)
    const [min] = await textoDoPdf(await gerarDanfsePdf(`<NFSe><infNFSe Id="NFS${CHAVE_NFSE}"/></NFSe>`))
    expect(min).toContain(CHAVE_NFSE)
  })
})

describe('nome do arquivo', () => {
  it('DANFSe pelo número da NFS-e (não o da DPS); DANFE pela chave', async () => {
    const r = await pdfDoXml({ tipo: 'nfse', numero: 15 }, nfseXml())
    expect(r).toMatchObject({ ok: true, filename: 'DANFSe-000042.pdf' })
    const proc = readFileSync(new URL('../../fixtures/nfe-entrada-procNFe.xml', import.meta.url), 'utf8')
    expect(await pdfDoXml({ tipo: 'nfe', numero: 4567, chave_acesso: '4126' }, proc)).toMatchObject({ ok: true, filename: 'DANFE-4126.pdf' })
    expect(await pdfDoXml({ tipo: 'nfse', numero: 1 }, '<DPS/>')).toMatchObject({ ok: false, status: 400 })
  })
})

describe('DANFE', () => {
  const proc = readFileSync(new URL('../../fixtures/nfe-entrada-procNFe.xml', import.meta.url), 'utf8')

  it('nfeProc autorizado: protocolo, chave em blocos, duplicatas e folha 1/1', async () => {
    const [pag, ...resto] = await textoDoPdf(await gerarDanfePdf(proc))
    expect(resto).toHaveLength(0)
    for (const t of ['DANFE', 'FOLHA 1/1', 'Nº 000.004.567', 'SÉRIE 001', '141260000123456', 'FORNECEDOR DE PECAS LTDA', 'PARAFUSO SEXTAVADO 10MM', 'Num.: 001', 'Venc.: 20/12/2026', '11.222.333/0001-81']) {
      expect(pag, t).toContain(t)
    }
    expect(pag).toContain('4126 1111 2223 3300 0181 5500 1000 0045 6710 0004')
    expect(pag).not.toContain('SEM VALOR FISCAL')
  })

  it('NF-e sem protocolo sai como prévia sem valor fiscal; muitos itens viram mais folhas', async () => {
    const nfe = /<NFe[\s\S]*<\/NFe>/.exec(proc)![0]
    const det = /<det nItem="1">[\s\S]*?<\/det>/.exec(nfe)![0]
    const muitos = nfe.replace(det, Array.from({ length: 90 }, (_, i) => det.replace('nItem="1"', `nItem="${i + 1}"`)).join(''))
    const pags = await textoDoPdf(await gerarDanfePdf(muitos))
    expect(pags.length).toBeGreaterThan(1)
    expect(pags[0]).toContain('SEM PROTOCOLO (PRÉ-VISUALIZAÇÃO)')
    expect(pags[0]).toContain('SEM VALOR FISCAL')
    expect(pags[1]).toContain(`FOLHA 2/${pags.length}`)
    const itens = pags.join('').split('PARAFUSO SEXTAVADO 10MM').length - 1
    expect(itens).toBe(90)
  })

  it('cancelada leva a marca d\'água', async () => {
    expect((await textoDoPdf(await gerarDanfePdf(proc, { cancelada: true })))[0]).toContain('CANCELADA')
  })
})
