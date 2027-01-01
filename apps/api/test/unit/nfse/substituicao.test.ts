import { beforeAll, describe, expect, it } from 'vitest'
import { buildDpsId, buildDpsXml, type BuildDpsInput } from '../../../src/lib/nfse/buildDpsXml'
import { signXmlEnvelopedWithA1 } from '../../../src/lib/nfse/signNfseXml'
import { camposTravados, errosMotivoSubstituicao, lerNfseOriginal } from '../../../src/lib/nfse/substituicao'
import { situacaoDaNfse } from '../../../src/lib/nfse/situacaoNfse'
import { pdfDoXml } from '../../../src/lib/pdf/documentoAuxiliar'
import { makeTestPfx, type TestPfx } from '../../helpers/pfx'
import { textoDoPdf } from '../../helpers/pdfTexto'
import { validarXsd } from '../../helpers/xsd'

const CHAVE = '35503082214605209000193' + '0000000000042261212345' + 'AB1C7' // formato TSChaveNFSe (50)
const base: BuildDpsInput = {
  tpAmb: 2, serie: '1', nDps: 8, dhEmi: '2027-01-05T10:00:00-03:00', cMun: '3550308', cnpjPrestador: '14605209000193',
  imPrestador: '', opSimpNac: 3, cpfCnpjTomador: '11222333000181', nomeTomador: 'Cliente', cTribNac: '010101',
  descricaoServico: 'Desenvolvimento de sistemas', valorServico: 1500, aliquotaIss: 2,
}

describe('regras da substituição (Anexo I, RN DPS_NFS-e 1.02)', () => {
  it('Simples que continua no Simples: competência, tomador e valor travados; não optante: código e local', () => {
    expect(camposTravados(3, 3)).toEqual(['competencia', 'tomador', 'valor'])
    expect(camposTravados(2, 3)).toEqual(['competencia', 'tomador', 'valor'])
    expect(camposTravados(1, 3)).toEqual(['competencia', 'tomador', 'valor'])
    expect(camposTravados(1, 1)).toEqual(['competencia', 'codigoServico', 'localPrestacao'])
    expect(camposTravados(3, 1)).toEqual(['competencia', 'codigoServico', 'localPrestacao'])
  })

  it('motivo válido; "Outros" (99) exige descrição de 15 a 255 caracteres', () => {
    expect(errosMotivoSubstituicao('01')).toEqual([])
    expect(errosMotivoSubstituicao('06')[0]).toMatch(/inválido/)
    expect(errosMotivoSubstituicao('99', 'curto')[0]).toMatch(/E0078/)
    expect(errosMotivoSubstituicao('99', 'Descrição do serviço corrigida')).toEqual([])
  })
})

describe('DPS da substituta × XSD oficial', () => {
  let pfx: TestPfx
  beforeAll(() => {
    pfx = makeTestPfx()
  })

  it('grupo subst depois de cLocEmi e a competência da original', async () => {
    const i: BuildDpsInput = { ...base, dCompet: '2026-12-29', subst: { chave: CHAVE, cMotivo: '99', xMotivo: '  Descrição   do serviço corrigida ' } }
    const xml = buildDpsXml(i)
    expect(xml).toContain('<dCompet>2026-12-29</dCompet>')
    expect(xml).toContain(`<cLocEmi>3550308</cLocEmi><subst><chSubstda>${CHAVE}</chSubstda><cMotivo>99</cMotivo><xMotivo>Descrição do serviço corrigida</xMotivo></subst><prest>`)
    const assinado = await signXmlEnvelopedWithA1(xml, buildDpsId(i.cMun, i.cnpjPrestador, i.serie, i.nDps), pfx.pfxBytes, pfx.password)
    expect(await validarXsd(assinado, 'nfse-1.02', 'DPS_v1.02.xsd')).toEqual([])
    // Motivo com código: sem xMotivo.
    expect(buildDpsXml({ ...base, subst: { chave: CHAVE, cMotivo: '1' } })).toContain('<cMotivo>01</cMotivo></subst>')
    // Sem substituição, competência = data da emissão.
    expect(buildDpsXml(base)).toContain('<dCompet>2027-01-05</dCompet>')
  })
})

describe('NFS-e original e DANFSe', () => {
  const dps = buildDpsXml({ ...base, dCompet: '2026-12-29', issRetido: true }).replace(/^<\?xml[^?]*\?>/, '')
  const nfse = `<NFSe versao="1.02" xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}"><nNFSe>15</nNFSe><cStat>100</cStat>${dps}</infNFSe></NFSe>`

  it('lê competência, opção do Simples, valor, tomador e serviço do XML autorizado', () => {
    expect(lerNfseOriginal(nfse)).toMatchObject({
      chave: CHAVE, nNFSe: '15', dCompet: '2026-12-29', opSimpNac: 3, vServ: 1500, tomadorDoc: '11222333000181',
      cTribNac: '010101', xDescServ: 'Desenvolvimento de sistemas', pAliq: 2, issRetido: true,
    })
    expect(() => lerNfseOriginal('<DPS/>')).toThrow(/não é de uma NFS-e autorizada/)
  })

  it('NFS-e substituída sai com a marca d\'água SUBSTITUÍDA (não CANCELADA)', async () => {
    const r = await pdfDoXml({ tipo: 'nfse', status: 'cancelada', numero: 15, substituida_por_id: 'x' }, nfse)
    expect(r.ok).toBe(true)
    const [texto] = await textoDoPdf((r as { pdf: Uint8Array }).pdf)
    expect(texto).toContain('SUBSTITUÍDA')
    expect(texto).not.toContain('CANCELADA')
  })
})

describe('situação da NFS-e pelo XML devolvido', () => {
  it('lê o cStat do infNFSe (101 na substituta), ignora o da DPS e cai no padrão sem XML', () => {
    const xml = (c: string) => `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${CHAVE}"><nNFSe>5</nNFSe><cStat>${c}</cStat><DPS><infDPS><cStat>999</cStat></infDPS></DPS></infNFSe></NFSe>`
    expect(situacaoDaNfse(xml('101'))).toEqual({ cStat: '101', xMotivo: 'NFS-e de substituição gerada pelo Sistema Nacional.' })
    expect(situacaoDaNfse(xml('100')).cStat).toBe('100')
    expect(situacaoDaNfse(xml('107')).xMotivo).toMatch(/MEI/)
    expect(situacaoDaNfse(null)).toEqual({ cStat: '100', xMotivo: 'NFS-e gerada pelo Sistema Nacional.' })
    expect(situacaoDaNfse('<NFSe><infNFSe/></NFSe>').cStat).toBe('100')
  })
})
