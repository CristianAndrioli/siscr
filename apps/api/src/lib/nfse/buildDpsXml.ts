import { xmlEscape, onlyDigits } from '../nfe/xmlEscape'

function money(v: number): string {
  return (Math.round((Number.isFinite(v) ? v : 0) * 100) / 100).toFixed(2)
}

/** opSimpNac do leiaute DPS: 1 = não optante, 2 = MEI, 3 = ME/EPP. */
export type OpSimpNac = 1 | 2 | 3

export function opSimpNacFromRegime(regime: string | null | undefined, crt: string | null | undefined): OpSimpNac {
  const r = String(regime ?? '').toLowerCase()
  if (r === 'mei') return 2
  if (r === 'simples_nacional' || String(crt ?? '') === '1') return 3
  return 1
}

/**
 * Código de Tributação Nacional (cTribNac): item(2) + subitem(2) + desdobro(2) da lista da LC 116.
 * Aceita "010101" ou "01.01.01"; códigos municipais (ex. 5 dígitos da Paulistana) não servem.
 */
export function normalizeCTribNac(raw: string): string | null {
  const d = onlyDigits(raw)
  if (d.length !== 6 || d.startsWith('00')) return null
  return d
}

export type BuildDpsInput = {
  tpAmb: 1 | 2
  serie: string
  nDps: number
  dhEmi: string
  cMun: string
  cnpjPrestador: string
  /** Vazio omite a tag: só pode ir quando o município tem registro complementar no CNC (E0116/E0120). */
  imPrestador: string
  opSimpNac: OpSimpNac
  cpfCnpjTomador: string
  nomeTomador: string
  cTribNac: string
  descricaoServico: string
  valorServico: number
  aliquotaIss: number
}

/** Id do infDPS: "DPS" + cMun(7) + tpInsc(1: 1=CPF, 2=CNPJ) + inscrição(14) + série(5) + nDPS(15). */
export function buildDpsId(cMun: string, cnpj: string, serie: string, nDps: number): string {
  return (
    'DPS' +
    onlyDigits(cMun).slice(0, 7) +
    '2' +
    onlyDigits(cnpj).padStart(14, '0') +
    normalizeSerie(serie).padStart(5, '0') +
    String(Math.max(1, Math.floor(nDps))).padStart(15, '0')
  )
}

function normalizeSerie(serie: string): string {
  return String(serie || '1').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 5) || '1'
}

/** NT 009 (finNFSe, indDest no infDPS): produção restrita desde 20/10/2026, produção a partir de 07/12/2026. */
const NT009_PRODUCAO_DESDE = '2026-12-07'

/**
 * Monta a DPS (Declaração de Prestação de Serviço) do Sistema Nacional NFS-e, leiaute 1.01.
 * A ordem dos elementos segue o XSD (xs:sequence).
 */
export function buildDpsXml(input: BuildDpsInput): string {
  const cnpj = onlyDigits(input.cnpjPrestador)
  const tomDoc = onlyDigits(input.cpfCnpjTomador)
  const isCpf = tomDoc.length === 11
  const serie = normalizeSerie(input.serie)
  const nDps = String(Math.max(1, Math.floor(input.nDps)))
  const cMun = onlyDigits(input.cMun).slice(0, 7)
  const id = buildDpsId(cMun, cnpj, serie, input.nDps)
  const simplesMeEpp = input.opSimpNac === 3
  const nt009 = input.tpAmb === 2 || input.dhEmi.slice(0, 10) >= NT009_PRODUCAO_DESDE

  const regTrib =
    `<regTrib>` +
    `<opSimpNac>${input.opSimpNac}</opSimpNac>` +
    (simplesMeEpp ? `<regApTribSN>1</regApTribSN>` : '') +
    `<regEspTrib>0</regEspTrib>` +
    `</regTrib>`

  const tomadorXml = tomDoc
    ? `<toma>` +
      (isCpf ? `<CPF>${tomDoc}</CPF>` : `<CNPJ>${tomDoc}</CNPJ>`) +
      `<xNome>${xmlEscape(input.nomeTomador || 'TOMADOR')}</xNome>` +
      `</toma>`
    : ''

  // ME/EPP recolhe ISS no DAS: alíquota vem da parametrização do município e indTotTrib é proibido (E0712).
  const tribMun =
    `<tribMun>` +
    `<tribISSQN>1</tribISSQN>` +
    `<tpRetISSQN>1</tpRetISSQN>` +
    (!simplesMeEpp && input.aliquotaIss > 0 ? `<pAliq>${money(input.aliquotaIss)}</pAliq>` : '') +
    `</tribMun>`

  const totTrib = simplesMeEpp
    ? `<totTrib><pTotTribSN>${money(input.aliquotaIss)}</pTotTribSN></totTrib>`
    : `<totTrib><indTotTrib>0</indTotTrib></totTrib>`

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">` +
    `<infDPS Id="${id}">` +
    `<tpAmb>${input.tpAmb}</tpAmb>` +
    `<dhEmi>${xmlEscape(input.dhEmi)}</dhEmi>` +
    `<verAplic>SISCR1.0</verAplic>` +
    `<serie>${serie}</serie>` +
    `<nDPS>${nDps}</nDPS>` +
    `<dCompet>${xmlEscape(input.dhEmi.slice(0, 10))}</dCompet>` +
    `<tpEmit>1</tpEmit>` +
    (nt009 ? `<finNFSe>0</finNFSe>` : '') +
    `<cLocEmi>${cMun}</cLocEmi>` +
    `<prest>` +
    `<CNPJ>${cnpj}</CNPJ>` +
    (input.imPrestador.trim() ? `<IM>${xmlEscape(input.imPrestador.trim())}</IM>` : '') +
    regTrib +
    `</prest>` +
    tomadorXml +
    (nt009 ? `<indDest>0</indDest>` : '') +
    `<serv>` +
    `<locPrest><cLocPrestacao>${cMun}</cLocPrestacao></locPrest>` +
    `<cServ>` +
    `<cTribNac>${input.cTribNac}</cTribNac>` +
    `<xDescServ>${xmlEscape(input.descricaoServico.slice(0, 2000))}</xDescServ>` +
    `</cServ>` +
    `</serv>` +
    `<valores>` +
    `<vServPrest>` +
    `<vServ>${money(input.valorServico)}</vServ>` +
    `</vServPrest>` +
    `<trib>` +
    tribMun +
    totTrib +
    `</trib>` +
    `</valores>` +
    `</infDPS>` +
    `</DPS>`
  )
}
