/**
 * Grupos de imposto do item da NF-e 4.00 (ICMS, PIS, COFINS) a partir do que está gravado no item.
 *
 * Não calcula imposto (isso é do motor tributário): usa CST/CSOSN, base, alíquota e valor do item;
 * quando há alíquota e falta o valor, calcula base × alíquota. Monta o grupo certo do leiaute
 * (ex.: PIS CST 01 → PISAliq, 49 → PISOutr, 07 → PISNT) e recusa, com mensagem clara, o que ainda
 * não é suportado (ST do regime normal, redução de base, PIS/COFINS por quantidade), em vez de
 * gerar um XML que a SEFAZ rejeitaria. A ST do Simples (CSOSN 201/202/203) vem calculada pelo motor
 * (../fiscal/motor/icmsSt) antes de chegar aqui.
 */

export type TributosItemInput = {
  valorTotal: number
  icmsCst?: string | null
  icmsCsosn?: string | null
  icmsModalidadeBc?: number | null
  icmsBaseCalculo?: number | null
  icmsAliquota?: number | null
  icmsValor?: number | null
  icmsCreditoAliquota?: number | null
  icmsCreditoValor?: number | null
  /** ICMS-ST: CSOSN 201/202/203 (calculado pelo motor) e CSOSN 900 / CST 90 (devolução de compra com ST). */
  icmsStModalidadeBc?: number | null
  icmsStMva?: number | null
  icmsStReducaoBase?: number | null
  icmsStBaseCalculo?: number | null
  icmsStAliquota?: number | null
  icmsStValor?: number | null
  /** FCP sobre a ST: base = vBCST. */
  icmsStFcpAliquota?: number | null
  icmsStFcpValor?: number | null
  pisCst?: string | null
  pisBaseCalculo?: number | null
  pisAliquota?: number | null
  pisValor?: number | null
  cofinsCst?: string | null
  cofinsBaseCalculo?: number | null
  cofinsAliquota?: number | null
  cofinsValor?: number | null
}

export type TributosItem = {
  icmsXml: string
  pisXml: string
  cofinsXml: string
  vBC: number
  vICMS: number
  vBCST: number
  vST: number
  vFCPST: number
  vPIS: number
  vCOFINS: number
  /** Crédito de ICMS do Simples (CSOSN 101/900), para o texto do infCpl. */
  vCredSN: number
  pCredSN: number
}

import { ehRegime, pisCofinsPadrao } from '../fiscal/regime'

/** CRT 1 (Simples), 2 (Simples, excesso de sublimite) e 4 (MEI) usam CSOSN; 3 (regime normal) usa CST. */
export function crtUsaCsosn(crt: string): boolean {
  return crt === '1' || crt === '2' || crt === '4'
}

const CSOSN_SUPORTADOS = new Set(['101', '102', '103', '300', '400', '500', '900'])
const CSOSN_ST = new Set(['201', '202', '203'])
const CST_ICMS_SUPORTADOS = new Set(['00', '40', '41', '50', '51', '60', '90'])
const CST_ICMS_ST = new Set(['10', '30', '70'])
const PIS_NT = new Set(['04', '05', '06', '07', '08', '09'])
const PIS_ALIQ = new Set(['01', '02'])
const PIS_OUTR = new Set([
  '49', '50', '51', '52', '53', '54', '55', '56', '60', '61', '62', '63', '64', '65', '66', '67',
  '70', '71', '72', '73', '74', '75', '98', '99',
])

const r2 = (n: number) => Math.round(n * 100) / 100
const dec2 = (n: number) => r2(n).toFixed(2)
/** Alíquotas: até 4 casas (TDec_0302a04), sem zeros à direita além de 2. */
const aliq = (n: number) => (Math.round(n * 10000) / 10000).toFixed(4).replace(/0{1,2}$/, '')

function codigo(raw: string | null | undefined, tamanho: 2 | 3, padrao: string): string {
  const d = String(raw ?? '').replace(/\D/g, '')
  return d ? d.slice(-tamanho).padStart(tamanho, '0') : padrao
}

const temNumero = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n)

/** Base, alíquota e valor: valor informado prevalece; sem valor, base × alíquota. */
function bav(base: number | null | undefined, aliquota: number | null | undefined, valor: number | null | undefined, padraoBase: number) {
  const vBC = r2(temNumero(base) ? base : padraoBase)
  const p = temNumero(aliquota) ? aliquota : 0
  const v = r2(temNumero(valor) ? valor : (vBC * p) / 100)
  return { vBC, p, v }
}

export function cstsDoItem(it: TributosItemInput, crt: string) {
  return {
    csosn: codigo(it.icmsCsosn, 3, '102'),
    cstIcms: codigo(it.icmsCst, 2, '00'),
    cstPis: codigo(it.pisCst, 2, '07'),
    cstCofins: codigo(it.cofinsCst, 2, '07'),
    simples: crtUsaCsosn(crt),
  }
}

/** Mensagens para o usuário (vazio = o item pode ir para o XML). */
export function errosTributosItem(it: TributosItemInput, crt: string): string[] {
  const { csosn, cstIcms, cstPis, cstCofins, simples } = cstsDoItem(it, crt)
  const erros: string[] = []
  if (simples) {
    if (CSOSN_ST.has(csosn) && !(temNumero(it.icmsStBaseCalculo) && it.icmsStBaseCalculo > 0)) {
      erros.push(`CSOSN ${csosn} (com substituição tributária) sem o cálculo do ICMS-ST: falta a regra de ST do NCM para a UF de destino.`)
    } else if (!CSOSN_SUPORTADOS.has(csosn) && !CSOSN_ST.has(csosn)) {
      erros.push(`CSOSN ${csosn} inválido para o Simples Nacional.`)
    } else if ((csosn === '101' || csosn === '201') && !(temNumero(it.icmsCreditoAliquota) && it.icmsCreditoAliquota > 0)) {
      erros.push(`CSOSN ${csosn} exige a alíquota de crédito do ICMS (pCredSN): informe-a na empresa (Configurações → Faturamento) ou no item.`)
    }
  } else if (!String(it.icmsCst ?? '').trim() && String(it.icmsCsosn ?? '').trim()) {
    erros.push('O item tem CSOSN (Simples Nacional), mas a empresa é do regime normal: informe o CST do ICMS no produto.')
  } else if (CST_ICMS_ST.has(cstIcms)) {
    erros.push(`CST ICMS ${cstIcms} (com substituição tributária) ainda não é suportado na emissão.`)
  } else if (cstIcms === '20') {
    erros.push('CST ICMS 20 (redução de base) ainda não é suportado na emissão.')
  } else if (!CST_ICMS_SUPORTADOS.has(cstIcms)) {
    erros.push(`CST ICMS ${cstIcms} inválido.`)
  } else if (cstIcms === '00' && !(temNumero(it.icmsAliquota) && it.icmsAliquota > 0)) {
    erros.push('CST ICMS 00 (tributada integralmente) exige a alíquota do ICMS no item.')
  }
  for (const [nome, cst] of [['PIS', cstPis], ['COFINS', cstCofins]] as const) {
    // Simples/MEI recolhem PIS/COFINS no DAS: a nota não destaca (CST tributável 01/02/03 seria crédito indevido).
    if (simples && (PIS_ALIQ.has(cst) || cst === '03')) {
      erros.push(
        `${nome} CST ${cst}: empresa do Simples Nacional não destaca ${nome} na nota — use 49 ou 99 (ou 04/06 em produto monofásico ou de alíquota zero).`,
      )
      continue
    }
    if (cst === '03') erros.push(`${nome} CST 03 (por quantidade) ainda não é suportado na emissão.`)
    else if (PIS_ALIQ.has(cst)) {
      const a = nome === 'PIS' ? it.pisAliquota : it.cofinsAliquota
      if (!(temNumero(a) && a > 0)) erros.push(`${nome} CST ${cst} (tributável) exige a alíquota no produto ou no item.`)
    }
    else if (!PIS_NT.has(cst) && !PIS_ALIQ.has(cst) && !PIS_OUTR.has(cst)) erros.push(`${nome} CST ${cst} inválido.`)
  }
  return erros
}

/**
 * Grupo do ICMS-ST (modBCST, pMVAST?, pRedBCST?, vBCST, pICMSST, vICMSST, FCP-ST?) quando o item traz
 * ST: no CSOSN 201/202/203, o cálculo do motor; na devolução, os valores proporcionais da nota de
 * origem. Sem base nem valor de ST, vazio.
 */
function grupoSt(it: TributosItemInput): { xml: string; vBCST: number; vST: number; vFCPST: number } {
  const vBCST = r2(temNumero(it.icmsStBaseCalculo) ? it.icmsStBaseCalculo : 0)
  const vST = r2(temNumero(it.icmsStValor) ? it.icmsStValor : 0)
  if (vBCST <= 0 && vST <= 0) return { xml: '', vBCST: 0, vST: 0, vFCPST: 0 }
  const mod = String(temNumero(it.icmsStModalidadeBc) ? it.icmsStModalidadeBc : 4)
  const mva = temNumero(it.icmsStMva) && it.icmsStMva > 0 ? `<pMVAST>${aliq(it.icmsStMva)}</pMVAST>` : ''
  const red = temNumero(it.icmsStReducaoBase) && it.icmsStReducaoBase > 0 ? `<pRedBCST>${aliq(it.icmsStReducaoBase)}</pRedBCST>` : ''
  const p = temNumero(it.icmsStAliquota) ? it.icmsStAliquota : 0
  const pFcp = temNumero(it.icmsStFcpAliquota) ? it.icmsStFcpAliquota : 0
  const vFCPST = pFcp > 0 ? r2(temNumero(it.icmsStFcpValor) ? it.icmsStFcpValor : (vBCST * pFcp) / 100) : 0
  const fcp = pFcp > 0 ? `<vBCFCPST>${dec2(vBCST)}</vBCFCPST><pFCPST>${aliq(pFcp)}</pFCPST><vFCPST>${dec2(vFCPST)}</vFCPST>` : ''
  return {
    xml: `<modBCST>${mod}</modBCST>${mva}${red}<vBCST>${dec2(vBCST)}</vBCST><pICMSST>${aliq(p)}</pICMSST><vICMSST>${dec2(vST)}</vICMSST>${fcp}`,
    vBCST,
    vST,
    vFCPST,
  }
}

/** Crédito de ICMS do Simples (pCredSN/vCredICMSSN) sobre o valor do item. */
function creditoSn(it: TributosItemInput): { pCred: number; vCred: number; xml: string } {
  const pCred = it.icmsCreditoAliquota ?? 0
  const vCred = r2(temNumero(it.icmsCreditoValor) ? it.icmsCreditoValor : (it.valorTotal * pCred) / 100)
  return { pCred, vCred, xml: `<pCredSN>${aliq(pCred)}</pCredSN><vCredICMSSN>${dec2(vCred)}</vCredICMSSN>` }
}

function icmsXml(it: TributosItemInput, orig: string, crt: string) {
  const { csosn, cstIcms, simples } = cstsDoItem(it, crt)
  const modBC = String(temNumero(it.icmsModalidadeBc) ? it.icmsModalidadeBc : 3)
  const base = { vBC: 0, vICMS: 0, vBCST: 0, vST: 0, vFCPST: 0, vCredSN: 0, pCredSN: 0 }

  if (simples) {
    if (csosn === '101') {
      const c = creditoSn(it)
      return { ...base, vCredSN: c.vCred, pCredSN: c.pCred, xml: `<ICMSSN101><orig>${orig}</orig><CSOSN>101</CSOSN>${c.xml}</ICMSSN101>` }
    }
    if (csosn === '201') {
      const st = grupoSt(it)
      const c = creditoSn(it)
      return {
        ...base, vBCST: st.vBCST, vST: st.vST, vFCPST: st.vFCPST, vCredSN: c.vCred, pCredSN: c.pCred,
        xml: `<ICMSSN201><orig>${orig}</orig><CSOSN>201</CSOSN>${st.xml}${c.xml}</ICMSSN201>`,
      }
    }
    // 202 e 203 compartilham o grupo ICMSSN202 (sem crédito).
    if (csosn === '202' || csosn === '203') {
      const st = grupoSt(it)
      return { ...base, vBCST: st.vBCST, vST: st.vST, vFCPST: st.vFCPST, xml: `<ICMSSN202><orig>${orig}</orig><CSOSN>${csosn}</CSOSN>${st.xml}</ICMSSN202>` }
    }
    if (csosn === '500') return { ...base, xml: `<ICMSSN500><orig>${orig}</orig><CSOSN>500</CSOSN></ICMSSN500>` }
    if (csosn === '900') {
      let corpo = ''
      let out = { ...base }
      if (temNumero(it.icmsAliquota) && it.icmsAliquota > 0) {
        const { vBC, p, v } = bav(it.icmsBaseCalculo, it.icmsAliquota, it.icmsValor, it.valorTotal)
        corpo += `<modBC>${modBC}</modBC><vBC>${dec2(vBC)}</vBC><pICMS>${aliq(p)}</pICMS><vICMS>${dec2(v)}</vICMS>`
        out = { ...out, vBC, vICMS: v }
      }
      const st = grupoSt(it)
      corpo += st.xml
      out = { ...out, vBCST: st.vBCST, vST: st.vST, vFCPST: st.vFCPST }
      if (temNumero(it.icmsCreditoAliquota) && it.icmsCreditoAliquota > 0) {
        const c = creditoSn(it)
        corpo += c.xml
        out = { ...out, vCredSN: c.vCred, pCredSN: c.pCred }
      }
      return { ...out, xml: `<ICMSSN900><orig>${orig}</orig><CSOSN>900</CSOSN>${corpo}</ICMSSN900>` }
    }
    // 102, 103, 300 e 400 compartilham o grupo ICMSSN102.
    return { ...base, xml: `<ICMSSN102><orig>${orig}</orig><CSOSN>${csosn}</CSOSN></ICMSSN102>` }
  }

  if (cstIcms === '00') {
    const { vBC, p, v } = bav(it.icmsBaseCalculo, it.icmsAliquota, it.icmsValor, it.valorTotal)
    return {
      ...base, vBC, vICMS: v,
      xml: `<ICMS00><orig>${orig}</orig><CST>00</CST><modBC>${modBC}</modBC><vBC>${dec2(vBC)}</vBC><pICMS>${aliq(p)}</pICMS><vICMS>${dec2(v)}</vICMS></ICMS00>`,
    }
  }
  if (cstIcms === '40' || cstIcms === '41' || cstIcms === '50') {
    return { ...base, xml: `<ICMS40><orig>${orig}</orig><CST>${cstIcms}</CST></ICMS40>` }
  }
  if (cstIcms === '51') return { ...base, xml: `<ICMS51><orig>${orig}</orig><CST>51</CST></ICMS51>` }
  if (cstIcms === '60') return { ...base, xml: `<ICMS60><orig>${orig}</orig><CST>60</CST></ICMS60>` }
  // 90 — outras: com alíquota, informa a operação própria; com ST (devolução), o grupo da ST.
  const st = grupoSt(it)
  if (temNumero(it.icmsAliquota) && it.icmsAliquota > 0) {
    const { vBC, p, v } = bav(it.icmsBaseCalculo, it.icmsAliquota, it.icmsValor, it.valorTotal)
    return {
      ...base, vBC, vICMS: v, vBCST: st.vBCST, vST: st.vST, vFCPST: st.vFCPST,
      xml: `<ICMS90><orig>${orig}</orig><CST>90</CST><modBC>${modBC}</modBC><vBC>${dec2(vBC)}</vBC><pICMS>${aliq(p)}</pICMS><vICMS>${dec2(v)}</vICMS>${st.xml}</ICMS90>`,
    }
  }
  return { ...base, vBCST: st.vBCST, vST: st.vST, vFCPST: st.vFCPST, xml: `<ICMS90><orig>${orig}</orig><CST>90</CST>${st.xml}</ICMS90>` }
}

function pisCofinsXml(
  tag: 'PIS' | 'COFINS',
  cst: string,
  baseInf: number | null | undefined,
  aliqInf: number | null | undefined,
  valorInf: number | null | undefined,
  valorItem: number,
): { xml: string; v: number } {
  const p = tag === 'PIS' ? 'pPIS' : 'pCOFINS'
  const vt = tag === 'PIS' ? 'vPIS' : 'vCOFINS'
  if (PIS_NT.has(cst)) return { xml: `<${tag}><${tag}NT><CST>${cst}</CST></${tag}NT></${tag}>`, v: 0 }
  const { vBC, p: pa, v } = bav(baseInf, aliqInf, valorInf, PIS_ALIQ.has(cst) ? valorItem : temNumero(aliqInf) && aliqInf > 0 ? valorItem : 0)
  const grupo = PIS_ALIQ.has(cst) ? `${tag}Aliq` : `${tag}Outr`
  return {
    xml: `<${tag}><${grupo}><CST>${cst}</CST><vBC>${dec2(vBC)}</vBC><${p}>${aliq(pa)}</${p}><${vt}>${dec2(v)}</${vt}></${grupo}></${tag}>`,
    v,
  }
}

/** Monta os grupos de imposto do item. Lança erro se o item tiver tributação não suportada. */
export function montarTributosItem(it: TributosItemInput, orig: string, crt: string): TributosItem {
  const erros = errosTributosItem(it, crt)
  if (erros.length) throw new Error(erros.join(' '))
  const { cstPis, cstCofins } = cstsDoItem(it, crt)
  const icms = icmsXml(it, orig, crt)
  const pis = pisCofinsXml('PIS', cstPis, it.pisBaseCalculo, it.pisAliquota, it.pisValor, it.valorTotal)
  const cofins = pisCofinsXml('COFINS', cstCofins, it.cofinsBaseCalculo, it.cofinsAliquota, it.cofinsValor, it.valorTotal)
  return {
    icmsXml: `<ICMS>${icms.xml}</ICMS>`,
    pisXml: pis.xml,
    cofinsXml: cofins.xml,
    vBC: icms.vBC,
    vICMS: icms.vICMS,
    vBCST: icms.vBCST,
    vST: icms.vST,
    vFCPST: icms.vFCPST,
    vPIS: pis.v,
    vCOFINS: cofins.v,
    vCredSN: icms.vCredSN,
    pCredSN: icms.pCredSN,
  }
}

/**
 * Itens com ICMS-ST exigem o CEST (rejeição 806, NT 2015.003): CST 10, 30, 60, 70 e CSOSN 201, 202,
 * 203 e 500; CST 90 e CSOSN 900 só quando informam vICMSST.
 */
export function exigeCest(it: TributosItemInput, crt: string): boolean {
  const { csosn, cstIcms, simples } = cstsDoItem(it, crt)
  const comSt = temNumero(it.icmsStValor) && it.icmsStValor > 0
  if (simples) return CSOSN_ST.has(csosn) || csosn === '500' || (csosn === '900' && comSt)
  return CST_ICMS_ST.has(cstIcms) || cstIcms === '60' || (cstIcms === '90' && comSt)
}

const brl = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

/**
 * Texto obrigatório do Simples Nacional no infCpl (LC 123/2006, art. 23; Res. CGSN 140/2018, art. 59).
 * Com crédito de ICMS (CSOSN 101/900), informa valor e alíquota do crédito.
 */
export function textoSimplesNacional(crt: string, itens: Pick<TributosItem, 'vCredSN' | 'pCredSN'>[]): string {
  if (!crtUsaCsosn(crt)) return ''
  let t = 'DOCUMENTO EMITIDO POR ME OU EPP OPTANTE PELO SIMPLES NACIONAL. NAO GERA DIREITO A CREDITO FISCAL DE IPI.'
  const comCredito = itens.filter((i) => i.vCredSN > 0)
  if (comCredito.length) {
    const total = r2(comCredito.reduce((s, i) => s + i.vCredSN, 0))
    const aliquotas = [...new Set(comCredito.map((i) => i.pCredSN))]
    const pTxt = aliquotas.length === 1 ? `${brl(aliquotas[0]!)}%` : 'indicada em cada item'
    t += ` PERMITE O APROVEITAMENTO DO CREDITO DE ICMS NO VALOR DE R$ ${brl(total)}; CORRESPONDENTE A ALIQUOTA DE ${pTxt}, NOS TERMOS DO ART. 23 DA LC 123/2006.`
  }
  return t
}

/** Lê os campos de tributo de uma linha de nota_fiscal_itens (D1). */
export function tributosDaLinha(ni: Record<string, unknown>, valorTotal: number): TributosItemInput {
  const n = (k: string) => {
    const v = ni[k]
    if (v == null || v === '') return null
    const x = Number(v)
    return Number.isFinite(x) ? x : null
  }
  const s = (k: string) => (ni[k] == null || ni[k] === '' ? null : String(ni[k]))
  return {
    valorTotal,
    icmsCst: s('icms_cst'),
    icmsCsosn: s('icms_csosn'),
    icmsModalidadeBc: n('icms_modalidade_bc'),
    icmsBaseCalculo: n('icms_base_calculo'),
    icmsAliquota: n('icms_aliquota'),
    icmsValor: n('icms_valor'),
    icmsCreditoAliquota: n('icms_credito_aliquota'),
    icmsCreditoValor: n('icms_credito_valor'),
    icmsStModalidadeBc: n('icms_st_modalidade_bc'),
    icmsStMva: n('icms_st_mva'),
    icmsStReducaoBase: n('icms_st_reducao_base'),
    icmsStBaseCalculo: n('icms_st_base_calculo'),
    icmsStAliquota: n('icms_st_aliquota'),
    icmsStValor: n('icms_st_valor'),
    icmsStFcpAliquota: n('icms_st_fcp_aliquota'),
    icmsStFcpValor: n('icms_st_fcp_valor'),
    pisCst: s('pis_cst'),
    pisBaseCalculo: n('pis_base_calculo'),
    pisAliquota: n('pis_aliquota'),
    pisValor: n('pis_valor'),
    cofinsCst: s('cofins_cst'),
    cofinsBaseCalculo: n('cofins_base_calculo'),
    cofinsAliquota: n('cofins_aliquota'),
    cofinsValor: n('cofins_valor'),
  }
}

/** Colunas do produto (prefixo "produto_" no SELECT) que servem de padrão para o item. */
export const COLUNAS_PADRAO_PRODUTO = [
  'icms_cst', 'icms_csosn', 'icms_aliquota', 'pis_cst', 'pis_aliquota', 'cofins_cst', 'cofins_aliquota',
  'ibs_cbs_cst', 'c_class_trib',
] as const

/**
 * Item da nota com os padrões do cadastro: o que o item não trouxe vem do produto
 * (CST/CSOSN e alíquotas) e, no CSOSN 101/201, a alíquota de crédito vem da empresa (pCredSN).
 */
export function mesclarPadroesNoItem(ni: Record<string, unknown>, empresa: Record<string, unknown>): Record<string, unknown> {
  const vazio = (v: unknown) => v == null || v === ''
  const out: Record<string, unknown> = { ...ni }
  for (const c of COLUNAS_PADRAO_PRODUTO) {
    if (vazio(out[c]) && !vazio(ni[`produto_${c}`])) out[c] = ni[`produto_${c}`]
  }
  // PIS/COFINS sem CST nem no item nem no produto: padrão do regime da empresa (Simples 49; Presumido
  // 01 com 0,65%/3%; Real 01 com 1,65%/7,6%). Alíquota só é completada para CST 01/02.
  const regime = ehRegime(empresa.regime_tributario) ? empresa.regime_tributario : null
  const crt = String(empresa.crt ?? '').trim() || null
  const padrao = pisCofinsPadrao(regime, crt)
  for (const [cst, aliq, v] of [['pis_cst', 'pis_aliquota', padrao.pis], ['cofins_cst', 'cofins_aliquota', padrao.cofins]] as const) {
    if (vazio(out[cst])) out[cst] = padrao.cst
    const c = String(out[cst]).replace(/\D/g, '').slice(-2).padStart(2, '0')
    if ((c === '01' || c === '02') && vazio(out[aliq]) && v != null) out[aliq] = v
  }
  const csosn = String(out.icms_csosn ?? '').replace(/\D/g, '').slice(-3)
  if ((csosn === '101' || csosn === '201') && vazio(out.icms_credito_aliquota) && !vazio(empresa.icms_credito_sn_aliquota)) {
    out.icms_credito_aliquota = empresa.icms_credito_sn_aliquota
  }
  return out
}
