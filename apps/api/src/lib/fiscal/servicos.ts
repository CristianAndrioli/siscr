/**
 * Busca e sugestões do cadastro de serviços (tabelas oficiais do Sistema Nacional NFS-e em ./dados):
 *  - lista de serviços nacional (cTribNac = item + subitem + desdobro da LC 116);
 *  - NBS 2.0 e a correlação oficial item × NBS × atividade do Simples × indOp × cClassTrib (Anexo VIII).
 */
import { CCLASSTRIB_IBS_CBS } from './dados/cclassTrib'
import { CORRELACAO_SERVICOS, LISTA_SERVICOS_NACIONAL, TABELA_NBS, type ServicoNacional } from './dados/servicosNacional'

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export function normalizarCTribNac(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 6)
}
export function normalizarNbs(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '').slice(0, 9)
}

export function servicoNacional(cTribNac: string): ServicoNacional | null {
  const c = normalizarCTribNac(cTribNac)
  return LISTA_SERVICOS_NACIONAL.find((s) => s.cTribNac === c) ?? null
}

export function nbsValido(raw: string): boolean {
  const n = normalizarNbs(raw)
  return TABELA_NBS.some((x) => x.nbs === n)
}

/** Busca na lista nacional por código (com ou sem pontos) ou palavras da descrição. */
export function buscarServicosNacionais(q: string, limite = 30): ServicoNacional[] {
  const digitos = q.replace(/\D/g, '')
  const termos = semAcento(q).replace(/[\d.]/g, ' ').split(/\s+/).filter((t) => t.length >= 2)
  return LISTA_SERVICOS_NACIONAL.filter((s) => {
    if (digitos && (s.cTribNac.startsWith(digitos) || s.item.replace('.', '').startsWith(digitos))) return true
    if (!termos.length) return false
    const alvo = semAcento(`${s.descricao} ${s.grupo}`)
    return termos.every((t) => alvo.includes(t))
  }).slice(0, limite)
}

export function buscarNbs(q: string, limite = 30) {
  const digitos = q.replace(/\D/g, '')
  const termos = semAcento(q).replace(/[\d.]/g, ' ').split(/\s+/).filter((t) => t.length >= 2)
  return TABELA_NBS.filter((n) => (digitos && n.nbs.startsWith(digitos)) || (termos.length > 0 && termos.every((t) => semAcento(n.descricao).includes(t)))).slice(0, limite)
}

/**
 * O que a correlação oficial diz do serviço: NBS possíveis, atividade no Simples (com o aviso de
 * atividade impeditiva), indicador de operação do IBS/CBS e cClassTrib possíveis.
 */
export function sugestoesDoServico(cTribNac: string) {
  const s = servicoNacional(cTribNac)
  if (!s) return null
  const c = CORRELACAO_SERVICOS.find((x) => x.item === s.item) ?? null
  const impeditiva = c?.atividadeSN?.codigo === 'IMP'
  return {
    servico: s,
    nbs: (c?.nbs ?? []).map((n) => TABELA_NBS.find((x) => x.nbs === n) ?? { nbs: n, formatado: n, descricao: '' }),
    atividadeSimples: c?.atividadeSN ?? null,
    impeditivaSimples: impeditiva,
    indOp: c?.indOp ?? null,
    localIncidenciaIbs: c?.localIncidencia ?? null,
    cClassTrib: (c?.cClassTrib ?? []).map((cod) => {
      const x = CCLASSTRIB_IBS_CBS.find((y) => y.cClassTrib === cod)
      return { cClassTrib: cod, cst: x?.cst ?? null, nome: x?.nome ?? '', pRedIBS: x?.pRedIBS ?? 0, pRedCBS: x?.pRedCBS ?? 0 }
    }),
  }
}
