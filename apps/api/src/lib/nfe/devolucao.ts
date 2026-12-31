/**
 * Devolução de mercadoria na NF-e (finNFe = 4): regras da Sefaz, CFOP sugerido, leitura da nota de
 * origem e o item devolvido com os tributos proporcionais.
 *
 * - Devolução de compra: NF-e de saída ao fornecedor (CFOP 5/6/7 2xx/4xx/5xx), referenciando a NF-e de
 *   compra. No Simples, CSOSN 900 com o ICMS (e a ST) proporcional destacado nos campos próprios
 *   quando o fornecedor não é optante (Res. CGSN 140/2018, art. 59, § 9º); o IPI volta em impostoDevol.
 * - Devolução de venda: NF-e de entrada (tpNF = 0, CFOP 1/2/3 2xx) emitida pelo próprio vendedor
 *   quando o cliente não emite nota (consumidor/não contribuinte), referenciando a NF-e de venda.
 */
import { lerXml, el, primeiroFilho, todos, tx } from '../xmlLeitura'
import type { IdDest } from './operacaoDestino'
import { onlyDigits } from './xmlEscape'

// ─── CFOP ─────────────────────────────────────────────────────────────────────

/** CFOPs de devolução de mercadoria (Tabela CFOP do Portal da NF-e, indDevol = 1). */
const SUFIXOS_DEVOLUCAO: Record<string, string[]> = {
  '1': ['201', '202', '203', '204', '208', '209', '410', '411', '503', '504', '505', '506', '553', '660', '661', '662', '918', '919'],
  '2': ['201', '202', '203', '204', '208', '209', '410', '411', '503', '504', '505', '506', '553', '660', '661', '662', '918', '919'],
  '3': ['201', '202', '211', '503', '553'],
  '5': ['201', '202', '208', '209', '210', '410', '411', '412', '413', '503', '553', '555', '556', '660', '661', '662', '918', '919'],
  '6': ['201', '202', '208', '209', '210', '410', '411', '412', '413', '503', '553', '555', '556', '660', '661', '662', '918', '919'],
  '7': ['201', '202', '210', '211', '553', '556'],
}
export const CFOP_DEVOLUCAO: ReadonlySet<string> = new Set(
  Object.entries(SUFIXOS_DEVOLUCAO).flatMap(([d, sufixos]) => sufixos.map((s) => `${d}${s}`)),
)
/** Na devolução, o MEI só pode usar estes CFOPs (rejeição 1179, NT 2025.002). */
export const CFOP_DEVOLUCAO_MEI: ReadonlySet<string> = new Set(['1202', '1553', '2202', '2553', '5202', '6202'])
/** Aceitos também na devolução (exceção 1 da regra 327, NT 2026.009). */
const CFOP_DEVOLUCAO_OUTRAS = new Set(['1949', '2949'])

const digitoEntrada = (d: IdDest) => (d === '2' ? '2' : d === '3' ? '3' : '1')
const digitoSaida = (d: IdDest) => (d === '2' ? '6' : d === '3' ? '7' : '5')

/** CFOP da devolução de compra (saída) pelo CFOP da venda do fornecedor. */
export function cfopDevolucaoCompra(cfopFornecedor: string, idDest: IdDest, crt: string): string {
  const s = onlyDigits(cfopFornecedor, 4).slice(1)
  let sufixo = '202' // compra para comercialização
  if (crt !== '4') {
    if (['401', '403', '404', '405'].includes(s)) sufixo = '411' // compra para comercialização com ST
    else if (s === '551') sufixo = '553' // ativo imobilizado
    else if (s === '556' || s === '557') sufixo = '556' // uso e consumo
  }
  const d = digitoSaida(idDest)
  return d === '7' && !SUFIXOS_DEVOLUCAO['7']!.includes(sufixo) ? '7202' : `${d}${sufixo}`
}

/** CFOP da devolução de venda (entrada) pelo CFOP da venda original. */
export function cfopDevolucaoVenda(cfopVenda: string, idDest: IdDest, crt: string): string {
  const s = onlyDigits(cfopVenda, 4).slice(1)
  let sufixo = '202' // venda de mercadoria adquirida de terceiros
  if (crt !== '4') {
    if (s === '101') sufixo = '201' // venda de produção do estabelecimento
    else if (s === '401') sufixo = '410'
    else if (s === '403' || s === '405') sufixo = '411'
    else if (s === '551') sufixo = '553'
  }
  const d = digitoEntrada(idDest)
  return d === '3' && !SUFIXOS_DEVOLUCAO['3']!.includes(sufixo) ? '3202' : `${d}${sufixo}`
}

export function naturezaDevolucao(tipo: 'compra' | 'venda'): string {
  return tipo === 'compra' ? 'Devolução de compra' : 'Devolução de venda'
}

// ─── Regras da Sefaz conferidas antes de gerar o XML ─────────────────────────

export type DadosRegrasDevolucao = {
  finalidade: number
  /** tpNF: 0 entrada · 1 saída */
  tipoOperacao: number
  chaveReferenciada?: string | null
  crt: string
  cfops: string[]
}

/** Mensagens das regras de devolução (vazio = ok). */
export function errosRegrasDevolucao(p: DadosRegrasDevolucao): string[] {
  const erros: string[] = []
  const cfops = p.cfops.map((c) => onlyDigits(c, 4))
  const devolucao = p.finalidade === 4
  if (devolucao && onlyDigits(p.chaveReferenciada ?? '', 44).length !== 44) {
    erros.push('NF-e de devolução precisa da chave da NF-e de origem (rejeição 321).')
  }
  for (const c of new Set(cfops)) {
    const entrada = /^[123]/.test(c)
    if (p.tipoOperacao === 0 && !entrada) erros.push(`CFOP ${c} é de saída, mas a nota é de entrada.`)
    if (p.tipoOperacao === 1 && entrada) erros.push(`CFOP ${c} é de entrada, mas a nota é de saída.`)
    if (devolucao) {
      if (!CFOP_DEVOLUCAO.has(c) && !CFOP_DEVOLUCAO_OUTRAS.has(c)) {
        erros.push(`CFOP ${c} não é de devolução: na NF-e de devolução use um CFOP de devolução (rejeição 327).`)
      } else if (p.crt === '4' && !CFOP_DEVOLUCAO_MEI.has(c)) {
        erros.push(`MEI na devolução só pode usar os CFOP 1202, 2202, 5202, 6202, 1553 e 2553; o item tem ${c} (rejeição 1179).`)
      }
    } else if (CFOP_DEVOLUCAO.has(c)) {
      erros.push(`CFOP ${c} é de devolução: use a opção de devolução, que referencia a nota de origem (rejeição 328).`)
    }
  }
  return erros
}

// ─── Nota de origem ───────────────────────────────────────────────────────────

export type IcmsOrigem = {
  cst: string
  csosn: string
  modBC: number | null
  vBC: number
  pICMS: number
  vICMS: number
  modBCST: number | null
  pMVAST: number | null
  vBCST: number
  pICMSST: number
  vICMSST: number
}

export type ItemOrigem = {
  nItem: number
  cProd: string
  xProd: string
  ncm: string
  cest: string
  cfop: string
  uCom: string
  qCom: number
  vUnCom: number
  vProd: number
  vDesc: number
  orig: number
  icms: IcmsOrigem
  vIPI: number
}

export type NfeOrigem = {
  chave: string
  nNF: string
  serie: string
  dhEmi: string
  emitCnpj: string
  itens: ItemOrigem[]
}

const num = (v: string): number => {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}
const numOuNull = (v: string): number | null => (v === '' ? null : num(v))

/** Itens (com os tributos) de uma NF-e — nfeProc ou NFe. */
export function lerNfeOrigem(xml: string): NfeOrigem {
  const raiz = lerXml(xml).documentElement
  const nfe = raiz?.localName === 'NFe' ? raiz : el(raiz, 'NFe')
  const inf = el(nfe, 'infNFe')
  if (!inf) throw new Error('XML da nota de origem não é uma NF-e.')
  const chave = onlyDigits((inf.getAttribute('Id') ?? '').replace(/^NFe/, ''), 44) || onlyDigits(tx(raiz, 'protNFe/infProt/chNFe'), 44)
  const itens = todos(inf, 'det').map((det): ItemOrigem => {
    const prod = el(det, 'prod')
    const g = primeiroFilho(el(det, 'imposto/ICMS'))
    return {
      nItem: Number(det.getAttribute('nItem')) || 0,
      cProd: tx(prod, 'cProd'),
      xProd: tx(prod, 'xProd'),
      ncm: tx(prod, 'NCM'),
      cest: tx(prod, 'CEST'),
      cfop: tx(prod, 'CFOP'),
      uCom: tx(prod, 'uCom'),
      qCom: num(tx(prod, 'qCom')),
      vUnCom: num(tx(prod, 'vUnCom')),
      vProd: num(tx(prod, 'vProd')),
      vDesc: num(tx(prod, 'vDesc')),
      orig: num(tx(g, 'orig')),
      icms: {
        cst: tx(g, 'CST'),
        csosn: tx(g, 'CSOSN'),
        modBC: numOuNull(tx(g, 'modBC')),
        vBC: num(tx(g, 'vBC')),
        pICMS: num(tx(g, 'pICMS')),
        vICMS: num(tx(g, 'vICMS')),
        modBCST: numOuNull(tx(g, 'modBCST')),
        pMVAST: numOuNull(tx(g, 'pMVAST')),
        vBCST: num(tx(g, 'vBCST')),
        pICMSST: num(tx(g, 'pICMSST')),
        vICMSST: num(tx(g, 'vICMSST')),
      },
      vIPI: num(tx(det, 'imposto/IPI/IPITrib/vIPI')),
    }
  })
  return {
    chave,
    nNF: tx(inf, 'ide/nNF'),
    serie: tx(inf, 'ide/serie'),
    dhEmi: tx(inf, 'ide/dhEmi'),
    emitCnpj: tx(inf, 'emit/CNPJ') || tx(inf, 'emit/CPF'),
    itens,
  }
}

// ─── Item devolvido ───────────────────────────────────────────────────────────

const r2 = (n: number) => Math.round(n * 100) / 100

/** Colunas de nota_fiscal_itens do item devolvido (tributos proporcionais à quantidade). */
export type ItemDevolvido = {
  origem_n_item: number
  descricao: string
  quantidade: number
  valor_unitario: number
  desconto: number
  valor_total: number
  cfop: string
  ncm: string
  unidade: string
  origem: number
  icms_cst: string | null
  icms_csosn: string | null
  icms_modalidade_bc: number | null
  icms_base_calculo: number | null
  icms_aliquota: number | null
  icms_valor: number | null
  icms_st_modalidade_bc: number | null
  icms_st_mva: number | null
  icms_st_base_calculo: number | null
  icms_st_aliquota: number | null
  icms_st_valor: number | null
  pis_cst: string
  cofins_cst: string
  devolucao_percentual: number
  ipi_devolvido_valor: number | null
}

/**
 * Item devolvido a partir do item de origem: mesmo valor unitário, desconto e tributos na proporção
 * da quantidade (quantidade inteira = valores da origem, sem arredondar de novo).
 */
export function itemDevolvido(o: ItemOrigem, quantidade: number, opts: { crt: string; cfop: string; tipoOperacao: number }): ItemDevolvido {
  const total = quantidade >= o.qCom
  const f = o.qCom > 0 ? Math.min(1, quantidade / o.qCom) : 0
  const prop = (v: number) => (total ? r2(v) : r2(v * f))
  const desconto = prop(o.vDesc)
  const simples = opts.crt === '1' || opts.crt === '2' || opts.crt === '4'
  const temIcms = o.icms.vICMS > 0
  const temSt = o.icms.vICMSST > 0 || o.icms.vBCST > 0
  const ipi = prop(o.vIPI)
  return {
    origem_n_item: o.nItem,
    descricao: o.xProd,
    quantidade,
    valor_unitario: o.vUnCom,
    desconto,
    valor_total: r2((total ? o.vProd : r2(quantidade * o.vUnCom)) - desconto),
    cfop: opts.cfop,
    ncm: o.ncm,
    unidade: o.uCom || 'UN',
    origem: o.orig,
    // Simples: CSOSN 900 (destaca só o que a origem destacou); regime normal: CST 90.
    icms_cst: simples ? null : '90',
    icms_csosn: simples ? '900' : null,
    icms_modalidade_bc: temIcms ? (o.icms.modBC ?? 3) : null,
    icms_base_calculo: temIcms ? prop(o.icms.vBC) : null,
    icms_aliquota: temIcms ? o.icms.pICMS : null,
    icms_valor: temIcms ? prop(o.icms.vICMS) : null,
    icms_st_modalidade_bc: temSt ? (o.icms.modBCST ?? 4) : null,
    icms_st_mva: temSt ? o.icms.pMVAST : null,
    icms_st_base_calculo: temSt ? prop(o.icms.vBCST) : null,
    icms_st_aliquota: temSt ? o.icms.pICMSST : null,
    icms_st_valor: temSt ? prop(o.icms.vICMSST) : null,
    // PIS/COFINS sem destaque: 49 (outras saídas) ou 98 (outras entradas).
    pis_cst: opts.tipoOperacao === 0 ? '98' : '49',
    cofins_cst: opts.tipoOperacao === 0 ? '98' : '49',
    devolucao_percentual: r2(Math.max(0.01, f * 100)),
    ipi_devolvido_valor: ipi > 0 ? ipi : null,
  }
}

/** Valor da nota de devolução: itens líquidos + ST + IPI devolvido (o vNF do XML). */
export function valorNotaDevolucao(itens: Pick<ItemDevolvido, 'valor_total' | 'icms_st_valor' | 'ipi_devolvido_valor'>[]): number {
  return r2(itens.reduce((s, i) => s + i.valor_total + (i.icms_st_valor ?? 0) + (i.ipi_devolvido_valor ?? 0), 0))
}

/** Texto do infCpl que identifica a nota de origem. */
export function textoReferencia(o: Pick<NfeOrigem, 'chave' | 'nNF' | 'serie' | 'dhEmi'>): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(o.dhEmi)
  const data = m ? ` de ${m[3]}/${m[2]}/${m[1]}` : ''
  return `Devolução referente à NF-e nº ${o.nNF}, série ${o.serie}${data}, chave ${o.chave}.`
}
