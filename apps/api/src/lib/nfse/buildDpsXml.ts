import { xmlEscape, onlyDigits } from '../nfe/xmlEscape'
import { normalizarCnpj, normalizarDocumento } from '../documento'

function money(v: number): string {
  return (Math.round((Number.isFinite(v) ? v : 0) * 100) / 100).toFixed(2)
}

/** opSimpNac do leiaute DPS: 1 = não optante, 2 = MEI, 3 = ME/EPP. */
export type OpSimpNac = 1 | 2 | 3

export function opSimpNacFromRegime(regime: string | null | undefined, crt: string | null | undefined): OpSimpNac {
  // O regime informado manda; sem ele, o CRT (1/2 Simples, 4 MEI, 3 regime normal).
  const r = String(regime ?? '').toLowerCase()
  if (r === 'mei') return 2
  if (r === 'simples_nacional' || r === 'simples_excesso') return 3
  if (r === 'lucro_presumido' || r === 'lucro_real') return 1
  const c = String(crt ?? '')
  if (c === '4') return 2
  return c === '1' || c === '2' ? 3 : 1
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

/** Grupo subst (TCSubstituicao): chSubstda, cMotivo e, no motivo 99, xMotivo (15 a 255). */
function substXml(s: BuildDpsInput['subst']): string {
  if (!s) return ''
  const cMotivo = String(s.cMotivo ?? '').replace(/\D/g, '').padStart(2, '0').slice(-2)
  const x = String(s.xMotivo ?? '').replace(/\s+/g, ' ').trim().slice(0, 255)
  return (
    `<subst><chSubstda>${xmlEscape(String(s.chave).trim())}</chSubstda><cMotivo>${cMotivo}</cMotivo>` +
    (x ? `<xMotivo>${xmlEscape(x)}</xMotivo>` : '') +
    `</subst>`
  )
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
  /** Código de tributação municipal (3 dígitos), se o município usar. */
  cTribMun?: string | null
  /** NBS 2.0 (9 dígitos). */
  nbs?: string | null
  /** ISS retido pelo tomador (tpRetISSQN 2). */
  issRetido?: boolean
  descricaoServico: string
  valorServico: number
  aliquotaIss: number
  /** ME/EPP do Simples: alíquota efetiva do Simples (%), em pTotTribSN. */
  aliquotaSimples?: number | null
  /** Competência (AAAA-MM-DD). Vazio = data da emissão. Na substituição, a da NFS-e original. */
  dCompet?: string | null
  /** Substituição de NFS-e (grupo subst): chave da substituída e motivo (cMotivo 99 exige xMotivo). */
  subst?: { chave: string; cMotivo: string; xMotivo?: string | null } | null
}

/** Id do infDPS: "DPS" + cMun(7) + tpInsc(1: 1=CPF, 2=CNPJ) + inscrição(14) + série(5) + nDPS(15). */
export function buildDpsId(cMun: string, cnpj: string, serie: string, nDps: number): string {
  return (
    'DPS' +
    onlyDigits(cMun).slice(0, 7) +
    '2' +
    normalizarCnpj(cnpj) +
    normalizeSerie(serie).padStart(5, '0') +
    String(Math.max(1, Math.floor(nDps))).padStart(15, '0')
  )
}

function normalizeSerie(serie: string): string {
  return String(serie || '1').replace(/\D/g, '').replace(/^0+(?=\d)/, '').slice(0, 5) || '1'
}

/**
 * Leiaute da DPS e dos eventos. Desde 08/12/2026 a NT 009 (leiaute 1.02, com finNFSe e indDest)
 * é aceita em produção só no Ambiente 2 da Sefin (/v2) e em produção restrita só com versao="1.02".
 * O Ambiente 1 de produção (/SefinNacional) segue no 1.01 sem a NT 009 e sem CNPJ alfanumérico.
 */
export const LEIAUTE_NFSE = '1.02'

/**
 * Monta a DPS (Declaração de Prestação de Serviço) do Sistema Nacional NFS-e, leiaute 1.02 (NT 009).
 * A ordem dos elementos segue o XSD (xs:sequence).
 */
export function buildDpsXml(input: BuildDpsInput): string {
  const cnpj = normalizarCnpj(input.cnpjPrestador)
  const tomDoc = normalizarDocumento(input.cpfCnpjTomador)
  const isCpf = /^\d{11}$/.test(tomDoc)
  const serie = normalizeSerie(input.serie)
  const nDps = String(Math.max(1, Math.floor(input.nDps)))
  const cMun = onlyDigits(input.cMun).slice(0, 7)
  const id = buildDpsId(cMun, cnpj, serie, input.nDps)
  const simplesMeEpp = input.opSimpNac === 3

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

  // ME/EPP recolhe ISS no DAS: a alíquota vem da parametrização do município e indTotTrib é proibido
  // (E0712). Com ISS retido pelo tomador, a alíquota do Simples (faixa do DAS) vai na nota.
  const retido = !!input.issRetido
  const informaAliq = input.aliquotaIss > 0 && (!simplesMeEpp || retido)
  const tribMun =
    `<tribMun>` +
    `<tribISSQN>1</tribISSQN>` +
    `<tpRetISSQN>${retido ? 2 : 1}</tpRetISSQN>` +
    (informaAliq ? `<pAliq>${money(input.aliquotaIss)}</pAliq>` : '') +
    `</tribMun>`
  const cTribMun = onlyDigits(input.cTribMun ?? '', 3)
  const nbs = onlyDigits(input.nbs ?? '', 9)

  const totTrib = simplesMeEpp
    ? `<totTrib><pTotTribSN>${money(input.aliquotaSimples ?? 0)}</pTotTribSN></totTrib>`
    : `<totTrib><indTotTrib>0</indTotTrib></totTrib>`

  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${LEIAUTE_NFSE}">` +
    `<infDPS Id="${id}">` +
    `<tpAmb>${input.tpAmb}</tpAmb>` +
    `<dhEmi>${xmlEscape(input.dhEmi)}</dhEmi>` +
    `<verAplic>SISCR1.0</verAplic>` +
    `<serie>${serie}</serie>` +
    `<nDPS>${nDps}</nDPS>` +
    `<dCompet>${xmlEscape(/^\d{4}-\d{2}-\d{2}$/.test(input.dCompet ?? '') ? input.dCompet! : input.dhEmi.slice(0, 10))}</dCompet>` +
    `<tpEmit>1</tpEmit>` +
    `<finNFSe>0</finNFSe>` +
    `<cLocEmi>${cMun}</cLocEmi>` +
    substXml(input.subst) +
    `<prest>` +
    `<CNPJ>${cnpj}</CNPJ>` +
    (input.imPrestador.trim() ? `<IM>${xmlEscape(input.imPrestador.trim())}</IM>` : '') +
    regTrib +
    `</prest>` +
    tomadorXml +
    `<indDest>0</indDest>` +
    `<serv>` +
    `<locPrest><cLocPrestacao>${cMun}</cLocPrestacao></locPrest>` +
    `<cServ>` +
    `<cTribNac>${input.cTribNac}</cTribNac>` +
    (cTribMun.length === 3 ? `<cTribMun>${cTribMun}</cTribMun>` : '') +
    (nbs.length === 9 ? `<cNBS>${nbs}</cNBS>` : '') +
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
