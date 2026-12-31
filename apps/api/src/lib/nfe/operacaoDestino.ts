import { onlyDigits } from './xmlEscape'

/** idDest da NF-e (ide): 1 interna · 2 interestadual · 3 exterior */
export type IdDest = '1' | '2' | '3'

export function normalizeUf(uf: string | null | undefined): string {
  return (uf ?? '').trim().toUpperCase()
}

/**
 * Destino da operação a partir das UFs (e país) — mesma regra dos ERPs fiscais BR:
 * exterior se país ≠ Brasil (1058) ou UF EX; senão compara UF emitente × destinatário.
 */
export function resolveIdDest(params: {
  ufEmitente: string | null | undefined
  ufDestinatario: string | null | undefined
  codigoPaisDestinatario?: string | null
}): IdDest {
  const pais = onlyDigits(params.codigoPaisDestinatario ?? '1058', 4) || '1058'
  const ufDest = normalizeUf(params.ufDestinatario)
  if (pais !== '1058' || ufDest === 'EX') return '3'

  const ufEmit = normalizeUf(params.ufEmitente)
  if (!ufEmit || !ufDest) return '1'
  return ufEmit === ufDest ? '1' : '2'
}

/** 1º dígito do CFOP de saída conforme idDest (5 / 6 / 7). */
export function digitoCfopSaida(idDest: IdDest): '5' | '6' | '7' {
  if (idDest === '2') return '6'
  if (idDest === '3') return '7'
  return '5'
}

/**
 * Ajusta CFOP de saída para o destino: preserva os 3 últimos dígitos (tipo da operação)
 * e corrige o 1º (5 interno · 6 interestadual · 7 exterior).
 * CFOPs de entrada (1/2/3xxx) viram a família de saída correspondente.
 */
export function ajustarCfopSaida(
  cfop: string | null | undefined,
  idDest: IdDest,
  fallback = '5102',
): string {
  const raw = onlyDigits(cfop || '', 4)
  const base =
    raw.length === 4 ? raw.padStart(4, '0') : onlyDigits(fallback, 4).padStart(4, '0').slice(0, 4)
  const suffix = base.slice(1)
  return `${digitoCfopSaida(idDest)}${suffix}`
}

/** 1º dígito do CFOP de entrada conforme idDest (1 / 2 / 3). */
export function digitoCfopEntrada(idDest: IdDest): '1' | '2' | '3' {
  if (idDest === '2') return '2'
  if (idDest === '3') return '3'
  return '1'
}

/** Ajusta o 1º dígito do CFOP pela direção da nota (tpNF 0 entrada · 1 saída) e pelo destino. */
export function ajustarCfop(cfop: string | null | undefined, idDest: IdDest, tpNF: '0' | '1'): string {
  const saida = ajustarCfopSaida(cfop, idDest)
  return tpNF === '0' ? `${digitoCfopEntrada(idDest)}${saida.slice(1)}` : saida
}

/** CFOP padrão de venda de mercadoria para o destino. */
export function cfopPadraoSaida(idDest: IdDest): string {
  return `${digitoCfopSaida(idDest)}102`
}

/**
 * Sugere natureza da operação quando o texto ainda é genérico ("Venda" / "Venda de mercadorias").
 * Naturezas customizadas são preservadas.
 */
export function naturezaOperacaoParaDestino(
  idDest: IdDest,
  atual?: string | null,
): string {
  const a = (atual ?? '').trim()
  const generica = !a || /^venda(\s+de\s+mercadorias)?$/i.test(a)
  if (!generica) return a
  if (idDest === '2') return 'Venda interestadual de mercadorias'
  if (idDest === '3') return 'Exportação de mercadorias'
  return a || 'Venda de mercadorias'
}

export function rotuloIdDest(idDest: IdDest): string {
  if (idDest === '2') return 'interestadual'
  if (idDest === '3') return 'com o exterior'
  return 'interna'
}

// ─── Consumidor final e presença do comprador (ide/indFinal, ide/indPres) ─────

/** indPres válidos na NF-e modelo 55 (o 4, entrega em domicílio, é só da NFC-e). */
export const IND_PRES_NFE = ['1', '2', '3', '5', '9'] as const
export type IndPres = (typeof IND_PRES_NFE)[number]

/**
 * indFinal: escolhido na nota (0/1) ou automático pelo destinatário — contribuinte com IE
 * (indIEDest 1) normalmente compra para revenda/industrialização (0); os demais são consumidor final (1).
 */
export function resolverIndFinal(escolhido: unknown, indIeDest: string | null | undefined): '0' | '1' {
  if (escolhido === 0 || escolhido === '0') return '0'
  if (escolhido === 1 || escolhido === '1') return '1'
  return String(indIeDest ?? '9') === '1' ? '0' : '1'
}

/** indPres: escolhido na nota ou padrão — presencial na operação interna, "outros" (9) fora dela. */
export function resolverIndPres(escolhido: unknown, idDest: IdDest): IndPres {
  const e = String(escolhido ?? '')
  if ((IND_PRES_NFE as readonly string[]).includes(e)) return e as IndPres
  return idDest === '1' ? '1' : '9'
}

/**
 * Venda presencial (indPres 1) a consumidor final não contribuinte de outra UF é operação interna:
 * a mercadoria é entregue no estabelecimento (EC 87/2015; exceção da rejeição 773 da NF-e).
 */
export function idDestComPresenca(idDest: IdDest, indPres: IndPres, indFinal: '0' | '1', indIeDest: string | null | undefined): IdDest {
  if (idDest === '2' && indPres === '1' && indFinal === '1' && String(indIeDest ?? '9') === '9') return '1'
  return idDest
}

/** indIntermed (NT 2020.006): obrigatório nas vendas não presenciais; o sistema não usa marketplace (0). */
export function indIntermedPara(indPres: IndPres): '0' | null {
  return indPres === '2' || indPres === '3' || indPres === '9' ? '0' : null
}
