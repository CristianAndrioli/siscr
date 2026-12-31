/**
 * Motor do IBS e da CBS por item (LC 214/2025; NF-e conforme NT 2025.002-RTC v1.62).
 *
 * Calcula a partir do CST e do cClassTrib (tabela oficial em ../dados/cclassTrib):
 *   pAliqEfet = p × (1 − pRed/100)   (4 casas, só quando o CST exige redução: ind_gRed)
 *   v         = vBC × (pAliqEfet ou p) / 100
 *
 * Base (vBC): valor da operação sem os tributos que ainda coexistem na transição —
 *   vProd − vDesc − vICMS − vPIS − vCOFINS (fórmula da antiga regra UB16-10; a NT v1.62 deixou de
 *   validar a base, mas manteve a definição da LC). Frete, seguro e outras despesas não são emitidos
 *   pelo sistema ainda, por isso não entram.
 *
 * Período de teste: até 28/02/2027 os valores de IBS/CBS não compõem o total da nota nem são cobrados
 * (NT 2025.002 v1.62, observações 1 e 2). Simples Nacional e MEI só passam a ter IBS/CBS em 2027
 * (art. 348 da LC 214), com regras em NT futura — o motor só é usado no regime normal (CRT 3).
 */
import { CCLASSTRIB_IBS_CBS, CST_IBS_CBS, type ClassTribIbsCbs, type CstIbsCbs } from '../dados/cclassTrib'

export type AliquotasIbsCbs = { ibsUf: number; ibsMun: number; cbs: number; fonte: string }

/**
 * Alíquotas de referência pela data de emissão (NT 2025.002 v1.62, obs. 1; LC 214 arts. 343 e 344).
 * Com a implantação adiada para 01/03/2027, a produção aceita as de 2026 até 28/02/2027.
 */
export function aliquotasVigentes(dataEmissao: string): AliquotasIbsCbs {
  const d = dataEmissao.slice(0, 10)
  if (d < '2027-03-01') return { ibsUf: 0.1, ibsMun: 0, cbs: 0.9, fonte: '2026 (teste, art. 343 da LC 214/2025)' }
  return { ibsUf: 0.05, ibsMun: 0.05, cbs: 10.4, fonte: '2027 (arts. 344 e 345 da LC 214/2025; valores da NT 2025.002 v1.62)' }
}

/** Até 28/02/2027 os valores são só informativos: não somam no vItem/vNFTot. */
export function ibsCbsCompoeTotal(dataEmissao: string): boolean {
  return dataEmissao.slice(0, 10) >= '2027-03-01'
}

export const CST_PADRAO = '000'
export const CCLASSTRIB_PADRAO = '000001'

const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000

function vigente(c: ClassTribIbsCbs, d: string) {
  return (!c.inicioVigencia || c.inicioVigencia <= d) && (!c.fimVigencia || c.fimVigencia >= d)
}

export type EsferaIbsCbs = { p: number; red: { pRedAliq: number; pAliqEfet: number } | null; v: number }
export type IbsCbsItem = {
  cst: string
  cClassTrib: string
  /** null quando o CST não leva o grupo de valores (ex.: 410, imunidade e não incidência). */
  grupo: { vBC: number; uf: EsferaIbsCbs; mun: EsferaIbsCbs; vIBS: number; cbs: EsferaIbsCbs } | null
}

/** Mensagens para o usuário (vazio = o item pode ir para o XML). */
export function errosIbsCbs(cstRaw: string | null | undefined, cClassTribRaw: string | null | undefined, dataEmissao: string): string[] {
  const cst = String(cstRaw || CST_PADRAO).replace(/\D/g, '').padStart(3, '0')
  const cod = String(cClassTribRaw || CCLASSTRIB_PADRAO).replace(/\D/g, '').padStart(6, '0')
  const c = CST_IBS_CBS.find((x) => x.cst === cst)
  const cl = CCLASSTRIB_IBS_CBS.find((x) => x.cClassTrib === cod)
  if (!c) return [`CST do IBS/CBS ${cst} não existe na tabela oficial.`]
  if (!cl) return [`cClassTrib ${cod} não existe na tabela oficial.`]
  if (cl.cst !== cst) return [`cClassTrib ${cod} é do CST ${cl.cst}, não do ${cst}.`]
  if (!cl.nfe) return [`cClassTrib ${cod} não é aceito na NF-e.`]
  if (!vigente(cl, dataEmissao.slice(0, 10))) return [`cClassTrib ${cod} não está vigente na data da emissão.`]
  const naoSuportado = naoSuportadoCst(c)
  if (naoSuportado) return [`IBS/CBS com ${naoSuportado} (CST ${cst}) ainda não é suportado na emissão.`]
  if (cl.exige.length) return [`cClassTrib ${cod} exige grupo(s) ${cl.exige.join(', ')}, ainda não suportado(s) na emissão.`]
  return []
}

function naoSuportadoCst(c: CstIbsCbs): string | null {
  if (c.diferimento) return 'diferimento'
  if (c.monofasica) return 'tributação monofásica'
  if (c.transfCred) return 'transferência de crédito'
  if (c.ajusteCompet) return 'ajuste de competência'
  if (c.credPresZFM) return 'crédito presumido da ZFM'
  return null
}

/** Base do IBS/CBS do item (ver cabeçalho). */
export function baseIbsCbs(v: { vProd: number; vDesc: number; vICMS: number; vPIS: number; vCOFINS: number }): number {
  return Math.max(0, r2(v.vProd - v.vDesc - v.vICMS - v.vPIS - v.vCOFINS))
}

/** IBS/CBS do item. Lança erro se o CST/cClassTrib não for suportado (ver errosIbsCbs). */
export function calcularIbsCbsItem(params: {
  cst?: string | null
  cClassTrib?: string | null
  vBC: number
  dataEmissao: string
}): IbsCbsItem {
  const erros = errosIbsCbs(params.cst, params.cClassTrib, params.dataEmissao)
  if (erros.length) throw new Error(erros.join(' '))
  const cst = String(params.cst || CST_PADRAO).replace(/\D/g, '').padStart(3, '0')
  const cod = String(params.cClassTrib || CCLASSTRIB_PADRAO).replace(/\D/g, '').padStart(6, '0')
  const c = CST_IBS_CBS.find((x) => x.cst === cst)!
  const cl = CCLASSTRIB_IBS_CBS.find((x) => x.cClassTrib === cod)!
  if (!c.grupoIBSCBS) return { cst, cClassTrib: cod, grupo: null }

  const a = aliquotasVigentes(params.dataEmissao)
  const vBC = r2(params.vBC)
  const esfera = (p: number, pRed: number): EsferaIbsCbs => {
    const red = c.reducao ? { pRedAliq: pRed, pAliqEfet: r4(p * (1 - pRed / 100)) } : null
    return { p, red, v: r2((vBC * (red ? red.pAliqEfet : p)) / 100) }
  }
  const uf = esfera(a.ibsUf, cl.pRedIBS)
  const mun = esfera(a.ibsMun, cl.pRedIBS)
  const cbs = esfera(a.cbs, cl.pRedCBS)
  return { cst, cClassTrib: cod, grupo: { vBC, uf, mun, vIBS: r2(uf.v + mun.v), cbs } }
}

export type TotaisIbsCbs = { vBC: number; vIBSUF: number; vIBSMun: number; vIBS: number; vCBS: number }

export function somarIbsCbs(itens: IbsCbsItem[]): TotaisIbsCbs {
  const t = { vBC: 0, vIBSUF: 0, vIBSMun: 0, vIBS: 0, vCBS: 0 }
  for (const i of itens) {
    if (!i.grupo) continue
    t.vBC += i.grupo.vBC
    t.vIBSUF += i.grupo.uf.v
    t.vIBSMun += i.grupo.mun.v
    t.vIBS += i.grupo.vIBS
    t.vCBS += i.grupo.cbs.v
  }
  return { vBC: r2(t.vBC), vIBSUF: r2(t.vIBSUF), vIBSMun: r2(t.vIBSMun), vIBS: r2(t.vIBS), vCBS: r2(t.vCBS) }
}
