import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  assertImportacaoEntradaPermitida,
  assertPreviewDestinatarioPermitido,
  classificarNfeEntradaKind,
  cnpjDestinatarioParaGravacao,
  detectarFamiliaXmlFiscal,
  erroSeFamiliaNaoSuportadaEntrada,
  familyParaLabel,
  parseNfseEntradaXmlNaoImplementado,
} from '../../src/lib/fiscal-import'
import { parseNfeEntradaXml } from '../../src/lib/nfe/parseNfeEntradaXml'

const PROC = readFileSync(new URL('../fixtures/nfe-entrada-procNFe.xml', import.meta.url), 'utf8')

/** D1 mínimo: responde `SELECT … FROM empresas` com a empresa informada (ou nada). */
function dbComEmpresa(empresa: { id: string; cnpj: string } | null) {
  return {
    prepare: () => ({ bind: () => ({ first: async () => empresa }) }),
  } as unknown as D1Database
}

describe('detectarFamiliaXmlFiscal', () => {
  it('NF-e/NFC-e pelo infNFe ou pelo namespace', () => {
    expect(detectarFamiliaXmlFiscal(PROC).family).toBe('nfe_icms')
    expect(detectarFamiliaXmlFiscal('<resNFe xmlns="http://www.portalfiscal.inf.br/nfe"><chNFe>1</chNFe></resNFe>').family).toBe('nfe_icms')
  })

  it('NFS-e nacional e municipal', () => {
    expect(detectarFamiliaXmlFiscal('<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe/></NFSe>').family).toBe('nfse')
    expect(detectarFamiliaXmlFiscal('<CompNfse><Nfse><InfNfse/></Nfse></CompNfse>').family).toBe('nfse')
  })

  it('desconhecido: não-XML, sem raiz ou outro documento', () => {
    expect(detectarFamiliaXmlFiscal('{"json": true}')).toMatchObject({ family: 'desconhecido', motivo: expect.stringMatching(/não parece XML/) })
    expect(detectarFamiliaXmlFiscal('<CTe><infCte/></CTe>').family).toBe('desconhecido')
  })

  it('mensagens de família não suportada e rótulos', () => {
    expect(erroSeFamiliaNaoSuportadaEntrada({ family: 'nfe_icms' })).toBeNull()
    expect(erroSeFamiliaNaoSuportadaEntrada({ family: 'nfse' })).toMatch(/NFS-e/)
    expect(erroSeFamiliaNaoSuportadaEntrada({ family: 'desconhecido', motivo: 'x' })).toBe('x')
    expect([familyParaLabel('nfe_icms'), familyParaLabel('nfse'), familyParaLabel('desconhecido')]).toEqual([
      'NF-e / NFC-e (ICMS)', 'NFS-e (ISS)', 'Desconhecido',
    ])
    expect(() => parseNfseEntradaXmlNaoImplementado('<x/>')).toThrow(/ainda não está disponível/)
  })
})

describe('políticas de destinatário na importação de entrada', () => {
  const nfe = parseNfeEntradaXml(PROC)
  const nfce = parseNfeEntradaXml(PROC.replace(/<dest>[\s\S]*?<\/dest>/, '').replace('<mod>55</mod>', '<mod>65</mod>'))
  const empresa = { id: 'e1', cnpj: '14.605.209/0001-93' }

  it('classifica NF-e × NFC-e pelo modelo', () => {
    expect(classificarNfeEntradaKind(nfe)).toBe('nfe')
    expect(classificarNfeEntradaKind(nfce)).toBe('nfce')
  })

  it('destinatário do XML precisa ser a empresa escolhida', async () => {
    await expect(assertPreviewDestinatarioPermitido(dbComEmpresa(empresa), 't', 'e1', nfe)).resolves.toBeUndefined()
    await expect(
      assertImportacaoEntradaPermitida(dbComEmpresa({ id: 'e1', cnpj: '11222333000181' }), 't', 'e1', nfe, false),
    ).rejects.toThrow(/não corresponde ao CNPJ/)
    await expect(assertPreviewDestinatarioPermitido(dbComEmpresa(null), 't', 'e1', nfe)).rejects.toThrow(/Empresa não encontrada/)
  })

  it('destinatário CPF não entra como compra de PJ', async () => {
    const pf = parseNfeEntradaXml(PROC.replace('<CNPJ>14605209000193</CNPJ>', '<CPF>52998224725</CPF>'))
    await expect(assertImportacaoEntradaPermitida(dbComEmpresa(empresa), 't', 'e1', pf, false)).rejects.toThrow(/CPF/)
  })

  it('NFC-e sem destinatário: prévia livre, gravação exige confirmação', async () => {
    await expect(assertPreviewDestinatarioPermitido(dbComEmpresa(empresa), 't', 'e1', nfce)).resolves.toBeUndefined()
    await expect(assertImportacaoEntradaPermitida(dbComEmpresa(empresa), 't', 'e1', nfce, false)).rejects.toThrow(/NFC-e não identifica/)
    await expect(assertImportacaoEntradaPermitida(dbComEmpresa(empresa), 't', 'e1', nfce, true)).resolves.toBeUndefined()
    await expect(assertImportacaoEntradaPermitida(dbComEmpresa(null), 't', 'e1', nfce, true)).rejects.toThrow(/Empresa não encontrada/)
  })

  it('CNPJ gravado: o do XML ou, sem destinatário, o da empresa', async () => {
    expect(await cnpjDestinatarioParaGravacao(dbComEmpresa(empresa), 't', 'e1', nfe)).toBe('14605209000193')
    expect(await cnpjDestinatarioParaGravacao(dbComEmpresa(empresa), 't', 'e1', nfce)).toBe('14605209000193')
    await expect(cnpjDestinatarioParaGravacao(dbComEmpresa(null), 't', 'e1', nfce)).rejects.toThrow(/Empresa não encontrada/)
  })
})
