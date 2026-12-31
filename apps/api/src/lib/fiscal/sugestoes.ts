/**
 * Sugestões fiscais a partir do NCM, com base nas tabelas oficiais geradas em ./dados:
 *  - cClassTrib/CST do IBS e da CBS: itens dos anexos da LC 214/2025 que citam o NCM → códigos da
 *    tabela de classificação tributária (Informe Técnico 2025.002) ligados àquele anexo.
 *  - CEST: Convênio ICMS 142/2018 (CEST × NCM/SH).
 *
 * São sugestões: o enquadramento depende das condições de cada item (ex.: "em conformidade com a
 * legislação específica", destinatário, finalidade). O usuário confirma; nada é preenchido sozinho.
 */
import { ITENS_ANEXOS_LC214, TITULOS_ANEXOS_LC214, type ItemAnexoLc214 } from './dados/anexosLc214'
import { CCLASSTRIB_IBS_CBS, CST_IBS_CBS, type ClassTribIbsCbs } from './dados/cclassTrib'
import { TABELA_CEST, type ItemCest } from './dados/cest'

export type DocumentoFiscal = 'nfe' | 'nfce' | 'nfse'

const ROMANO = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX']

/**
 * Anexos que a tabela cClassTrib não liga pela coluna ANEXO, mas cujo código é inequívoco.
 * Anexo XIV (medicamentos com alíquota zero) → 200009.
 */
const ANEXO_SEM_COLUNA: Record<number, string[]> = { 14: ['200009'] }

/** cClassTrib da tributação integral, oferecido sempre como alternativa. */
export const CCLASSTRIB_INTEGRAL = '000001'

export function normalizarNcm(ncm: string | null | undefined): string {
  return String(ncm ?? '').replace(/\D/g, '').slice(0, 8)
}

function vigente(c: ClassTribIbsCbs, hoje: string): boolean {
  return (!c.inicioVigencia || c.inicioVigencia <= hoje) && (!c.fimVigencia || c.fimVigencia >= hoje)
}

function aceitaDocumento(c: ClassTribIbsCbs, doc: DocumentoFiscal): boolean {
  return doc === 'nfe' ? c.nfe : doc === 'nfce' ? c.nfce : c.nfse
}

/** Maior prefixo da lista que casa com o NCM (0 = não casa). */
function casamento(ncm: string, prefixos: readonly string[]): number {
  let melhor = 0
  for (const p of prefixos) if (p && ncm.startsWith(p) && p.length > melhor) melhor = p.length
  return melhor
}

export type SugestaoClassTrib = ClassTribIbsCbs & {
  /** Por que foi sugerido (anexo e item da LC 214), ou "padrão" para a tributação integral. */
  motivo: string
  /** Texto do item do anexo, para o usuário conferir as condições. */
  condicao: string | null
  /** Quantos dígitos do NCM casaram (mais = mais específico). */
  especificidade: number
}

export function itensDoAnexoPorNcm(ncmRaw: string): { item: ItemAnexoLc214; especificidade: number }[] {
  const ncm = normalizarNcm(ncmRaw)
  if (ncm.length < 4) return []
  const achados: { item: ItemAnexoLc214; especificidade: number }[] = []
  for (const item of ITENS_ANEXOS_LC214) {
    const e = casamento(ncm, item.incluir)
    if (!e) continue
    // Exclusão mais específica que a inclusão vence ("0306.1, exceto 0306.11").
    if (casamento(ncm, item.excluir) > 0 && casamento(ncm, item.excluir) >= e) continue
    achados.push({ item, especificidade: e })
  }
  return achados.sort((a, b) => b.especificidade - a.especificidade)
}

/**
 * cClassTrib sugeridos para o NCM no documento (padrão NF-e), mais específicos primeiro.
 * A tributação integral (000001) vem sempre por último, como alternativa.
 */
export function sugerirClassTribPorNcm(
  ncmRaw: string,
  opts: { documento?: DocumentoFiscal; hoje?: string } = {},
): SugestaoClassTrib[] {
  const doc = opts.documento ?? 'nfe'
  const hoje = opts.hoje ?? new Date().toISOString().slice(0, 10)
  const out = new Map<string, SugestaoClassTrib>()
  for (const { item, especificidade } of itensDoAnexoPorNcm(ncmRaw)) {
    const codigos = new Set([
      ...CCLASSTRIB_IBS_CBS.filter((c) => c.anexo === item.anexo).map((c) => c.cClassTrib),
      ...(ANEXO_SEM_COLUNA[item.anexo] ?? []),
    ])
    for (const cod of codigos) {
      const c = CCLASSTRIB_IBS_CBS.find((x) => x.cClassTrib === cod)
      if (!c || !vigente(c, hoje) || !aceitaDocumento(c, doc) || out.has(cod)) continue
      out.set(cod, {
        ...c,
        motivo: `LC 214/2025, Anexo ${ROMANO[item.anexo] ?? item.anexo}, item ${item.item}`,
        condicao: item.descricao,
        especificidade,
      })
    }
  }
  const integral = CCLASSTRIB_IBS_CBS.find((c) => c.cClassTrib === CCLASSTRIB_INTEGRAL)
  if (integral && !out.has(CCLASSTRIB_INTEGRAL)) {
    out.set(CCLASSTRIB_INTEGRAL, { ...integral, motivo: 'padrão (sem redução)', condicao: null, especificidade: 0 })
  }
  return [...out.values()].sort((a, b) => b.especificidade - a.especificidade || b.pRedIBS - a.pRedIBS)
}

/** Busca na tabela de cClassTrib por código, nome ou descrição (sem acento, sem caixa). */
export function buscarClassTrib(q: string, opts: { documento?: DocumentoFiscal; limite?: number; hoje?: string } = {}): ClassTribIbsCbs[] {
  const doc = opts.documento ?? 'nfe'
  const hoje = opts.hoje ?? new Date().toISOString().slice(0, 10)
  const termos = semAcento(q).split(/\s+/).filter(Boolean)
  return CCLASSTRIB_IBS_CBS.filter((c) => vigente(c, hoje) && aceitaDocumento(c, doc))
    .filter((c) => {
      const alvo = semAcento(`${c.cClassTrib} ${c.cst} ${c.nome} ${c.descricao}`)
      return termos.every((t) => alvo.includes(t))
    })
    .slice(0, opts.limite ?? 30)
}

export function cstIbsCbs(cst: string) {
  return CST_IBS_CBS.find((c) => c.cst === cst) ?? null
}

export function classTrib(cod: string) {
  return CCLASSTRIB_IBS_CBS.find((c) => c.cClassTrib === cod) ?? null
}

/** O cClassTrib pertence ao CST informado? (a tabela oficial amarra cada código a um CST). */
export function classTribCompativel(cst: string, cod: string): boolean {
  const c = classTrib(cod)
  return !!c && c.cst === cst
}

export type SugestaoCest = ItemCest & { especificidade: number }

/** CEST possíveis para o NCM (Convênio ICMS 142/2018), mais específicos primeiro. */
export function sugerirCestPorNcm(ncmRaw: string, limite = 20): SugestaoCest[] {
  const ncm = normalizarNcm(ncmRaw)
  if (ncm.length < 4) return []
  const out: SugestaoCest[] = []
  for (const c of TABELA_CEST) {
    const e = casamento(ncm, c.ncm)
    if (e) out.push({ ...c, especificidade: e })
  }
  return out.sort((a, b) => b.especificidade - a.especificidade || a.cest.localeCompare(b.cest)).slice(0, limite)
}

/** O CEST existe e casa com o NCM? */
export function cestCompativel(cest: string, ncmRaw: string): boolean {
  const c = TABELA_CEST.find((x) => x.cest === cest.replace(/\D/g, ''))
  return !!c && casamento(normalizarNcm(ncmRaw), c.ncm) > 0
}

export function tituloAnexo(n: number): string {
  return TITULOS_ANEXOS_LC214[n] ?? ''
}

function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}
