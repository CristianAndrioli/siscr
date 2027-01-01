/**
 * ICMS-ST do Simples Nacional como substituto tributário (CSOSN 201, 202 e 203), modalidade MVA.
 *
 *   vBCST   = valor da operação × (1 + MVA) × (1 − pRedBCST)
 *   vICMSST = vBCST × pICMSST − ICMS próprio
 *   ICMS próprio = valor da operação × alíquota interna (venda na mesma UF) ou interestadual
 *                  (Res. CGSN 140/2018, art. 28; Conv. ICMS 142/18, cláusula 13ª, § 1º)
 *   vFCPST  = vBCST × pFCPST (quando a UF de destino cobra FCP sobre a ST)
 *
 * O Simples usa a MVA das operações internas do destino, sem MVA ajustada, também nas vendas
 * interestaduais (Conv. ICMS 142/18, cláusula 11ª, § 1º). Valor da operação = vProd − vDesc: o sistema
 * não emite frete, seguro, outras despesas nem IPI, que também entrariam na base.
 *
 * Quando a operação não tem ST (venda a consumidor final, ou UF sem regra na venda interestadual),
 * o item sai pelo CSOSN equivalente sem ST: 201 → 101, 202 → 102, 203 → 103.
 */

export type RegraIcmsSt = {
  id: string
  ufDestino: string
  /** Prefixo do NCM, de 2 a 8 dígitos. */
  ncm: string
  /** Com CEST, a regra só vale para produtos com este CEST. */
  cest: string | null
  descricao?: string | null
  mva: number
  aliquotaInterna: number
  reducaoBase: number | null
  fcp: number | null
  /** Alíquota para deduzir o ICMS próprio; vazio = interna (mesma UF) ou interestadual. */
  aliquotaPropria: number | null
}

export type CalculoIcmsSt = {
  modBCST: 4
  pMVAST: number
  pRedBCST: number
  vBCST: number
  pICMSST: number
  vICMSST: number
  pFCPST: number
  vFCPST: number
  pPropria: number
  vPropria: number
}

export const CSOSN_COM_ST = new Set(['201', '202', '203'])
export const CSOSN_SEM_ST: Record<string, '101' | '102' | '103'> = { '201': '101', '202': '102', '203': '103' }

const r2 = (n: number) => Math.round(n * 100) / 100
const digitos = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

const SUL_SUDESTE_SEM_ES = new Set(['SP', 'RJ', 'MG', 'PR', 'SC', 'RS'])
const ORIGEM_IMPORTADA = new Set([1, 2, 3, 8])

/**
 * Alíquota interestadual do ICMS: 4% para importados (origem 1, 2, 3 e 8; Res. SF 13/2012);
 * 7% do Sul/Sudeste (exceto ES) para Norte, Nordeste, Centro-Oeste e ES; 12% nos demais casos
 * (Res. SF 22/1989).
 */
export function aliquotaInterestadual(ufOrigem: string, ufDestino: string, origem: number): number {
  if (ORIGEM_IMPORTADA.has(origem)) return 4
  const o = ufOrigem.trim().toUpperCase()
  const d = ufDestino.trim().toUpperCase()
  if (SUL_SUDESTE_SEM_ES.has(o) && !SUL_SUDESTE_SEM_ES.has(d)) return 7
  return 12
}

/** Regra da UF que casa com o NCM (prefixo mais longo) e, se a regra exigir, com o CEST do produto. */
export function escolherRegraSt(regras: RegraIcmsSt[], item: { ncm: string | null | undefined; cest: string | null | undefined }): RegraIcmsSt | null {
  const ncm = digitos(item.ncm)
  const cest = digitos(item.cest)
  const candidatas = regras.filter((r) => {
    const p = digitos(r.ncm)
    if (p.length < 2 || !ncm.startsWith(p)) return false
    const c = digitos(r.cest)
    return !c || c === cest
  })
  candidatas.sort((a, b) => digitos(b.ncm).length - digitos(a.ncm).length || Number(!!digitos(b.cest)) - Number(!!digitos(a.cest)))
  return candidatas[0] ?? null
}

export function calcularIcmsSt(p: {
  valorOperacao: number
  regra: Pick<RegraIcmsSt, 'mva' | 'aliquotaInterna' | 'reducaoBase' | 'fcp' | 'aliquotaPropria'>
  /** Alíquota interestadual quando a venda é para outra UF; null na venda interna. */
  aliquotaInterestadual: number | null
}): CalculoIcmsSt {
  const { regra } = p
  const valor = Math.max(0, p.valorOperacao)
  const mva = Math.max(0, regra.mva || 0)
  const red = Math.min(100, Math.max(0, regra.reducaoBase ?? 0))
  const pICMSST = Math.max(0, regra.aliquotaInterna)
  const vBCST = r2(valor * (1 + mva / 100) * (1 - red / 100))
  const pPropria = regra.aliquotaPropria != null && regra.aliquotaPropria >= 0
    ? regra.aliquotaPropria
    : p.aliquotaInterestadual ?? pICMSST
  const vPropria = r2((valor * pPropria) / 100)
  const vICMSST = Math.max(0, r2((vBCST * pICMSST) / 100 - vPropria))
  const pFCPST = Math.max(0, regra.fcp ?? 0)
  const vFCPST = pFCPST > 0 ? r2((vBCST * pFCPST) / 100) : 0
  return { modBCST: 4, pMVAST: mva, pRedBCST: red, vBCST, pICMSST, vICMSST, pFCPST, vFCPST, pPropria, vPropria }
}

export type ItemSt = {
  descricao: string
  ncm: string | null
  cest: string | null
  csosn: string
  origem: number
  /** vProd − vDesc (com o rateio do desconto global). */
  valorOperacao: number
}

export type ResultadoStItem =
  | { tipo: 'nao_se_aplica' }
  | { tipo: 'st'; regra: RegraIcmsSt; calculo: CalculoIcmsSt }
  | { tipo: 'sem_st'; csosn: '101' | '102' | '103' }

export type ContextoSt = {
  /** true no Simples/MEI (CRT 1, 2 ou 4) em nota de venda (finNFe 1). */
  aplica: boolean
  ufEmitente: string
  ufDestino: string
  /** idDest: 1 interna, 2 interestadual, 3 exterior. */
  idDest: string
  /** indFinal 1: consumidor final (não há operações seguintes a substituir). */
  indFinal: string
  regras: RegraIcmsSt[]
}

/**
 * Decide, item a item, se há ST e calcula. Erros impedem a emissão; avisos vão na mensagem da geração.
 * Sem regra na venda interna é erro (o produto está marcado com ST no cadastro); na interestadual,
 * a falta de regra significa que não há protocolo/convênio com a UF.
 */
export function resolverIcmsSt(itens: ItemSt[], ctx: ContextoSt): { itens: ResultadoStItem[]; erros: string[]; avisos: string[] } {
  const erros: string[] = []
  const avisos: string[] = []
  const uf = ctx.ufDestino.trim().toUpperCase()
  const out = itens.map((it, i): ResultadoStItem => {
    const csosn = digitos(it.csosn).slice(-3)
    if (!ctx.aplica || !CSOSN_COM_ST.has(csosn)) return { tipo: 'nao_se_aplica' }
    const rotulo = `Item ${i + 1} (${it.descricao})`
    const semSt = CSOSN_SEM_ST[csosn]!
    if (ctx.idDest === '3') {
      avisos.push(`${rotulo}: exportação não tem ICMS-ST — saiu com CSOSN ${semSt}.`)
      return { tipo: 'sem_st', csosn: semSt }
    }
    if (ctx.indFinal === '1') {
      avisos.push(`${rotulo}: venda a consumidor final não tem ICMS-ST das operações seguintes — saiu com CSOSN ${semSt}.`)
      return { tipo: 'sem_st', csosn: semSt }
    }
    const regra = escolherRegraSt(ctx.regras.filter((r) => r.ufDestino.toUpperCase() === uf), it)
    const ncm = digitos(it.ncm)
    if (!regra) {
      if (ctx.idDest === '1') {
        erros.push(
          `${rotulo}: o CSOSN ${csosn} pede ICMS-ST, mas não há regra de ST para o NCM ${ncm || '(vazio)'} em ${uf}. ` +
            'Cadastre a regra em Cadastros → Substituição tributária (ICMS-ST) ou troque o CSOSN do produto.',
        )
        return { tipo: 'nao_se_aplica' }
      }
      avisos.push(`${rotulo}: sem regra de ST para o NCM ${ncm} em ${uf} — saiu sem ST, com CSOSN ${semSt}.`)
      return { tipo: 'sem_st', csosn: semSt }
    }
    if (digitos(it.cest).length !== 7) {
      erros.push(`${rotulo}: operação com ICMS-ST exige o CEST no cadastro do produto (rejeição 806).`)
      return { tipo: 'nao_se_aplica' }
    }
    const inter = ctx.idDest === '2' ? aliquotaInterestadual(ctx.ufEmitente, uf, it.origem) : null
    return { tipo: 'st', regra, calculo: calcularIcmsSt({ valorOperacao: it.valorOperacao, regra, aliquotaInterestadual: inter }) }
  })
  return { itens: out, erros, avisos }
}
