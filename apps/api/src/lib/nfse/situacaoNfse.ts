/** Situação da NFS-e gerada pelo Sistema Nacional (infNFSe/cStat do XML devolvido pela Sefin). */

const DESCRICAO: Record<string, string> = {
  '100': 'NFS-e gerada pelo Sistema Nacional.',
  '101': 'NFS-e de substituição gerada pelo Sistema Nacional.',
  '102': 'NFS-e de decisão judicial gerada pelo Sistema Nacional.',
  '103': 'NFS-e avulsa gerada pelo Sistema Nacional.',
  '107': 'NFS-e de MEI gerada pelo Sistema Nacional.',
}

/**
 * cStat e descrição lidos do XML da NFS-e (a substituta vem com 101, não 100). Sem XML ou sem cStat,
 * o padrão (100).
 */
export function situacaoDaNfse(xml: string | null | undefined, padrao = '100'): { cStat: string; xMotivo: string } {
  const inf = String(xml ?? '').match(/<(?:[\w.-]+:)?infNFSe\b[\s\S]*?(?=<(?:[\w.-]+:)?DPS\b|<\/(?:[\w.-]+:)?infNFSe>)/)?.[0] ?? ''
  const cStat = inf.match(/<(?:[\w.-]+:)?cStat>\s*(\d{3})\s*</)?.[1] ?? padrao
  return { cStat, xMotivo: DESCRICAO[cStat] ?? `NFS-e gerada pelo Sistema Nacional (situação ${cStat}).` }
}
