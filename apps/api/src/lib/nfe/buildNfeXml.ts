import { xmlEscape, onlyDigits } from './xmlEscape'
import { gtinValido, normalizarCnpj, normalizarGtin } from '../documento'
import type { RespTec } from './respTec'
import {
  baseIbsCbs,
  calcularIbsCbsItem,
  ibsCbsCompoeTotal,
  somarIbsCbs,
  type EsferaIbsCbs,
  type IbsCbsItem,
  type TotaisIbsCbs,
} from '../fiscal/motor/ibsCbs'
import { montarTributosItem, textoSimplesNacional, type TributosItem, type TributosItemInput } from './tributosItem'

const NS = 'http://www.portalfiscal.inf.br/nfe'

/**
 * Limita string ao tamanho máximo do leiaute NF-e (TString / rejeição 225).
 * XSD TString: não pode começar/terminar com espaço — após truncar, trimEnd.
 */
function lim(s: string, max: number): string {
  let t = (s || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/[ \t\r\n]+/g, ' ')
    .trim()
  if (t.length > max) t = t.slice(0, max).trimEnd()
  return t
}

export type EmitenteXml = {
  cnpj: string
  razaoSocial: string
  nomeFantasia?: string | null
  ie?: string | null
  /** IE de substituto tributário na UF de destino (só na venda interestadual com ST retida). */
  iest?: string | null
  crt: string
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  codigoMunicipio?: string | null
  cidade?: string | null
  uf?: string | null
  cep?: string | null
}

export type DestinatarioXml = {
  tipo: 'PJ' | 'PF'
  nome: string
  cpfCnpj: string
  ie?: string | null
  indIeDest?: string | null
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  codigoMunicipio?: string | null
  cidade?: string | null
  uf?: string | null
  cep?: string | null
  /** Código Bacen do país (1058 = Brasil). */
  codigoPais?: string | null
}

export type ItemXml = {
  nItem: number
  cProd: string
  descricao: string
  ncm: string
  cfop: string
  unidade: string
  quantidade: number
  valorUnitario: number
  desconto: number
  valorTotal: number
  origem: number
  /** CEST (7 dígitos), do cadastro do produto. */
  cest?: string | null
  /** Do cadastro do produto (NF-e grupo prod e transp/vol). */
  gtin?: string | null
  gtinTributavel?: string | null
  unidadeTributavel?: string | null
  fatorTributavel?: number | null
  cBenef?: string | null
  pesoLiquido?: number | null
  pesoBruto?: number | null
  /** IBS/CBS (regime normal): CST e cClassTrib do produto; vazio = 000 / 000001 (tributação integral). */
  ibsCbsCst?: string | null
  cClassTrib?: string | null
  /** Devolução: IPI devolvido (grupo impostoDevol), proporcional à nota de origem. */
  ipiDevolvido?: { pDevol: number; vIPIDevol: number } | null
} & Omit<TributosItemInput, 'valorTotal'>

export type IdeXml = {
  cUF: string
  cNF: string
  natOp: string
  mod: string
  serie: string
  nNF: string
  dhEmi: string
  tpNF: string
  idDest: string
  cMunFG: string
  tpImp: string
  tpEmis: string
  cDV: string
  tpAmb: string
  finNFe: string
  indFinal: string
  indPres: string
  /** Indicador de intermediador (NT 2020.006): só nas vendas não presenciais. */
  indIntermed?: string | null
  verProc: string
  /** Contingência (tpEmis ≠ 1): data/hora de entrada e justificativa (15 a 256). */
  dhCont?: string | null
  xJust?: string | null
  /** NF-e referenciada (NFref/refNFe): a nota de origem na devolução (uma só, no cabeçalho). */
  refNFe?: string | null
}

function enderEmit(e: EmitenteXml): string {
  const cmun = onlyDigits(e.codigoMunicipio ?? '', 7) || '3550308'
  const cep = onlyDigits(e.cep ?? '', 8).padStart(8, '0')
  const xCpl = e.complemento ? lim(e.complemento, 60) : ''
  return (
    `<enderEmit>` +
    `<xLgr>${xmlEscape(lim(e.logradouro || 'NAO INFORMADO', 60))}</xLgr>` +
    `<nro>${xmlEscape(lim(e.numero || 'S/N', 60))}</nro>` +
    `${xCpl ? `<xCpl>${xmlEscape(xCpl)}</xCpl>` : ''}` +
    `<xBairro>${xmlEscape(lim(e.bairro || 'CENTRO', 60))}</xBairro>` +
    `<cMun>${cmun}</cMun>` +
    `<xMun>${xmlEscape(lim(e.cidade || 'NAO INFORMADO', 60))}</xMun>` +
    `<UF>${xmlEscape((e.uf || 'SP').toUpperCase())}</UF>` +
    `<CEP>${cep}</CEP>` +
    `<cPais>1058</cPais>` +
    `<xPais>Brasil</xPais>` +
    `</enderEmit>`
  )
}

function emitBlock(e: EmitenteXml): string {
  const cnpj = normalizarCnpj(e.cnpj)
  const ieTxt = onlyDigits(e.ie ?? '', 14) || 'ISENTO'
  return (
    `<emit>` +
    `<CNPJ>${cnpj}</CNPJ>` +
    `<xNome>${xmlEscape(lim(e.razaoSocial, 60))}</xNome>` +
    `${e.nomeFantasia ? `<xFant>${xmlEscape(lim(e.nomeFantasia, 60))}</xFant>` : ''}` +
    `${enderEmit(e)}` +
    `<IE>${xmlEscape(ieTxt)}</IE>` +
    `${onlyDigits(e.iest ?? '', 14) ? `<IEST>${onlyDigits(e.iest ?? '', 14)}</IEST>` : ''}` +
    `<CRT>${xmlEscape(e.crt || '1')}</CRT>` +
    `</emit>`
  )
}

function enderDest(d: DestinatarioXml): string {
  const cmun = onlyDigits(d.codigoMunicipio ?? '', 7) || '3550308'
  const cep = onlyDigits(d.cep ?? '', 8).padStart(8, '0')
  const cPais = onlyDigits(d.codigoPais ?? '1058', 4) || '1058'
  const xPais = cPais === '1058' ? 'Brasil' : 'Exterior'
  const xCpl = d.complemento ? lim(d.complemento, 60) : ''
  return (
    `<enderDest>` +
    `<xLgr>${xmlEscape(lim(d.logradouro || 'NAO INFORMADO', 60))}</xLgr>` +
    `<nro>${xmlEscape(lim(d.numero || 'S/N', 60))}</nro>` +
    `${xCpl ? `<xCpl>${xmlEscape(xCpl)}</xCpl>` : ''}` +
    `<xBairro>${xmlEscape(lim(d.bairro || 'CENTRO', 60))}</xBairro>` +
    `<cMun>${cmun}</cMun>` +
    `<xMun>${xmlEscape(lim(d.cidade || 'NAO INFORMADO', 60))}</xMun>` +
    `<UF>${xmlEscape((d.uf || 'SP').toUpperCase())}</UF>` +
    `<CEP>${cep}</CEP>` +
    `<cPais>${cPais}</cPais>` +
    `<xPais>${xPais}</xPais>` +
    `</enderDest>`
  )
}

function destBlock(d: DestinatarioXml): string {
  const doc =
    d.tipo === 'PF'
      ? `<CPF>${onlyDigits(d.cpfCnpj, 11).padStart(11, '0')}</CPF>`
      : `<CNPJ>${normalizarCnpj(d.cpfCnpj)}</CNPJ>`
  const indIe = d.indIeDest || '9'
  // Contribuinte (indIEDest 1) leva a IE só com dígitos (TIeDestNaoIsento); sem ela, rejeição 232.
  // Isento (2) não informa IE; não contribuinte (9) também não.
  const ie = indIe === '1' ? onlyDigits(d.ie ?? '', 14) : ''
  return (
    `<dest>${doc}<xNome>${xmlEscape(lim(d.nome, 60))}</xNome>${enderDest(d)}` +
    `<indIEDest>${indIe}</indIEDest>${ie ? `<IE>${ie}</IE>` : ''}</dest>`
  )
}

const r2 = (n: number) => Math.round(n * 100) / 100
/** Decimal com até `max` casas, sem zeros à direita além de `min` (TDec_1104v / TDec_1110v). */
function decVar(n: number, min: number, max: number): string {
  const t = n.toFixed(max)
  const [i, d = ''] = t.split('.')
  const dd = d.replace(/0+$/, '').padEnd(min, '0')
  return dd ? `${i}.${dd}` : i!
}

/** Valores do item já consolidados: bruto (qCom × vUnCom), desconto (do item + rateio do global) e líquido. */
type ValoresItem = { vProd: number; vDesc: number; liquido: number }

function detItemFixed(it: ItemXml, trib: TributosItem, v: ValoresItem, ibs: { xml: string; vItem: number } | null): string {
  const q = decVar(it.quantidade, 4, 4)
  const vu = decVar(it.valorUnitario, 2, 10)
  const ncm = onlyDigits(it.ncm || '99999999', 8).padStart(8, '0')
  const cfop = onlyDigits(it.cfop || '5102', 4).padStart(4, '0')
  const cest = onlyDigits(it.cest ?? '', 7)
  const cestXml = cest.length === 7 ? `<CEST>${cest}</CEST>` : ''
  const cBenef = String(it.cBenef ?? '').trim().toUpperCase()
  const cBenefXml = /^([!-ÿ]{8}|[!-ÿ]{10}|SEM CBENEF)$/.test(cBenef) ? `<cBenef>${xmlEscape(cBenef)}</cBenef>` : ''

  // GTIN: código de barras válido ou "SEM GTIN" (NT 2021.003); o tributável cai no comercial.
  const cEAN = gtinValido(it.gtin) ? normalizarGtin(it.gtin) : 'SEM GTIN'
  const cEANTrib = gtinValido(it.gtinTributavel) ? normalizarGtin(it.gtinTributavel) : cEAN
  // Unidade tributável: qTrib = qCom × fator; vUnTrib = vProd / qTrib.
  const uCom = lim(it.unidade || 'UN', 6)
  const fator = it.fatorTributavel && it.fatorTributavel > 0 ? it.fatorTributavel : 1
  const uTrib = lim(String(it.unidadeTributavel ?? '').trim() || uCom, 6)
  const qTribN = it.quantidade * fator
  const qTrib = decVar(qTribN, 4, 4)
  const vUnTrib = fator === 1 ? vu : decVar(qTribN > 0 ? v.vProd / qTribN : 0, 2, 10)

  // Ordem prod (leiaute 4.00): cProd, cEAN, xProd, NCM, CEST?, cBenef?, CFOP, uCom, qCom, vUnCom, vProd,
  // cEANTrib, uTrib, qTrib, vUnTrib, vFrete?, vSeg?, vDesc?, vOutro?, indTot
  const vDescXml = v.vDesc > 0 ? `<vDesc>${v.vDesc.toFixed(2)}</vDesc>` : ''
  return (
    `<det nItem="${it.nItem}"><prod><cProd>${xmlEscape(lim(it.cProd, 60))}</cProd><cEAN>${cEAN}</cEAN>` +
    `<xProd>${xmlEscape(lim(it.descricao, 120))}</xProd><NCM>${ncm}</NCM>${cestXml}${cBenefXml}<CFOP>${cfop}</CFOP>` +
    `<uCom>${xmlEscape(uCom)}</uCom><qCom>${q}</qCom><vUnCom>${vu}</vUnCom><vProd>${v.vProd.toFixed(2)}</vProd>` +
    `<cEANTrib>${cEANTrib}</cEANTrib><uTrib>${xmlEscape(uTrib)}</uTrib><qTrib>${qTrib}</qTrib><vUnTrib>${vUnTrib}</vUnTrib>` +
    `${vDescXml}<indTot>1</indTot></prod><imposto>${trib.icmsXml}${trib.pisXml}${trib.cofinsXml}${ibs?.xml ?? ''}</imposto>` +
    impostoDevolXml(it.ipiDevolvido) +
    (ibs ? `<vItem>${ibs.vItem.toFixed(2)}</vItem>` : '') +
    `</det>`
  )
}

/** Grupo impostoDevol: percentual devolvido e o IPI que volta ao fornecedor. */
function impostoDevolXml(d: ItemXml['ipiDevolvido']): string {
  if (!d || !(d.vIPIDevol > 0)) return ''
  const p = Math.min(100, Math.max(0.01, d.pDevol))
  return `<impostoDevol><pDevol>${p.toFixed(2)}</pDevol><IPI><vIPIDevol>${d.vIPIDevol.toFixed(2)}</vIPIDevol></IPI></impostoDevol>`
}

/**
 * vProd = qCom × vUnCom (regra 629) e o desconto global rateado entre os itens pelo valor líquido,
 * para que ICMSTot.vDesc seja a soma dos vDesc dos itens. O último item recebe a sobra do arredondamento.
 */
export function consolidarValoresItens(itens: Pick<ItemXml, 'quantidade' | 'valorUnitario' | 'desconto'>[], descontoGlobal: number): ValoresItem[] {
  const base = itens.map((it) => {
    const vProd = r2(it.quantidade * it.valorUnitario)
    const vDesc = Math.min(vProd, r2(Math.max(0, it.desconto || 0)))
    return { vProd, vDesc }
  })
  const liquidoAntes = base.reduce((s, x) => s + (x.vProd - x.vDesc), 0)
  const global = Math.min(r2(Math.max(0, descontoGlobal || 0)), r2(liquidoAntes))
  let restante = global
  return base.map((x, i) => {
    const liq = x.vProd - x.vDesc
    const parte = i === base.length - 1 ? r2(restante) : liquidoAntes > 0 ? r2((global * liq) / liquidoAntes) : 0
    restante = r2(restante - parte)
    const vDesc = r2(x.vDesc + parte)
    return { vProd: x.vProd, vDesc, liquido: r2(x.vProd - vDesc) }
  })
}

function ideBlock(i: IdeXml): string {
  return (
    `<ide>` +
    `<cUF>${i.cUF}</cUF>` +
    `<cNF>${i.cNF}</cNF>` +
    `<natOp>${xmlEscape(lim(i.natOp, 60))}</natOp>` +
    `<mod>${i.mod}</mod>` +
    `<serie>${i.serie}</serie>` +
    `<nNF>${i.nNF}</nNF>` +
    `<dhEmi>${i.dhEmi}</dhEmi>` +
    `<tpNF>${i.tpNF}</tpNF>` +
    `<idDest>${i.idDest}</idDest>` +
    `<cMunFG>${i.cMunFG}</cMunFG>` +
    `<tpImp>${i.tpImp}</tpImp>` +
    `<tpEmis>${i.tpEmis}</tpEmis>` +
    `<cDV>${i.cDV}</cDV>` +
    `<tpAmb>${i.tpAmb}</tpAmb>` +
    `<finNFe>${i.finNFe}</finNFe>` +
    `<indFinal>${i.indFinal}</indFinal>` +
    `<indPres>${i.indPres}</indPres>` +
    (i.indIntermed != null ? `<indIntermed>${i.indIntermed}</indIntermed>` : '') +
    `<procEmi>0</procEmi>` +
    `<verProc>${xmlEscape(lim(i.verProc, 20))}</verProc>` +
    (i.tpEmis !== '1' && i.dhCont && i.xJust ? `<dhCont>${i.dhCont}</dhCont><xJust>${xmlEscape(lim(i.xJust, 256))}</xJust>` : '') +
    (i.refNFe ? `<NFref><refNFe>${onlyDigits(i.refNFe, 44)}</refNFe></NFref>` : '') +
    `</ide>`
  )
}

type TotaisTrib = { vBC: number; vICMS: number; vBCST: number; vST: number; vFCPST: number; vIPIDevol: number; vPIS: number; vCOFINS: number }

/** Alíquota IBS/CBS: 2 a 4 casas (TDec_0302_04RTC). */
const pRtc = (n: number) => decVar(n, 2, 4)

function esferaXml(tag: 'IBSUF' | 'IBSMun' | 'CBS', e: EsferaIbsCbs): string {
  const red = e.red ? `<gRed><pRedAliq>${pRtc(e.red.pRedAliq)}</pRedAliq><pAliqEfet>${pRtc(e.red.pAliqEfet)}</pAliqEfet></gRed>` : ''
  return `<g${tag}><p${tag}>${pRtc(e.p)}</p${tag}>${red}<v${tag}>${e.v.toFixed(2)}</v${tag}></g${tag}>`
}

/** Grupo IBSCBS do item (NT 2025.002-RTC): CST, cClassTrib e, se o CST pedir, gIBSCBS. */
function ibsCbsItemXml(i: IbsCbsItem): string {
  const g = i.grupo
  const grupo = g
    ? `<gIBSCBS><vBC>${g.vBC.toFixed(2)}</vBC>${esferaXml('IBSUF', g.uf)}${esferaXml('IBSMun', g.mun)}<vIBS>${g.vIBS.toFixed(2)}</vIBS>${esferaXml('CBS', g.cbs)}</gIBSCBS>`
    : ''
  return `<IBSCBS><CST>${i.cst}</CST><cClassTrib>${i.cClassTrib}</cClassTrib>${grupo}</IBSCBS>`
}

function ibsCbsTotXml(t: TotaisIbsCbs, vNFTot: number): string {
  const z = '0.00'
  return (
    `<IBSCBSTot><vBCIBSCBS>${t.vBC.toFixed(2)}</vBCIBSCBS>` +
    `<gIBS><gIBSUF><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vIBSUF>${t.vIBSUF.toFixed(2)}</vIBSUF></gIBSUF>` +
    `<gIBSMun><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vIBSMun>${t.vIBSMun.toFixed(2)}</vIBSMun></gIBSMun>` +
    `<vIBS>${t.vIBS.toFixed(2)}</vIBS><vCredPres>${z}</vCredPres><vCredPresCondSus>${z}</vCredPresCondSus></gIBS>` +
    `<gCBS><vDif>${z}</vDif><vDevTrib>${z}</vDevTrib><vCBS>${t.vCBS.toFixed(2)}</vCBS><vCredPres>${z}</vCredPres><vCredPresCondSus>${z}</vCredPresCondSus></gCBS>` +
    `</IBSCBSTot><vNFTot>${vNFTot.toFixed(2)}</vNFTot>`
  )
}

function totalBlock(vProd: string, vNF: string, vDesc: string, t: TotaisTrib, ibsTot = ''): string {
  const z = '0.00'
  return `<total><ICMSTot><vBC>${t.vBC.toFixed(2)}</vBC><vICMS>${t.vICMS.toFixed(2)}</vICMS><vICMSDeson>${z}</vICMSDeson><vFCP>${z}</vFCP><vBCST>${t.vBCST.toFixed(2)}</vBCST><vST>${t.vST.toFixed(2)}</vST><vFCPST>${t.vFCPST.toFixed(2)}</vFCPST><vFCPSTRet>${z}</vFCPSTRet><vProd>${vProd}</vProd><vFrete>${z}</vFrete><vSeg>${z}</vSeg><vDesc>${vDesc}</vDesc><vII>${z}</vII><vIPI>${z}</vIPI><vIPIDevol>${t.vIPIDevol.toFixed(2)}</vIPIDevol><vPIS>${t.vPIS.toFixed(2)}</vPIS><vCOFINS>${t.vCOFINS.toFixed(2)}</vCOFINS><vOutro>${z}</vOutro><vNF>${vNF}</vNF><vTotTrib>${z}</vTotTrib></ICMSTot>${ibsTot}</total>`
}

/** Pesos totais (kg) dos itens: quantidade × peso unitário do produto. */
function transpBlock(modFrete: number, pesoL: number, pesoB: number): string {
  const pesos = (pesoL > 0 ? `<pesoL>${pesoL.toFixed(3)}</pesoL>` : '') + (pesoB > 0 ? `<pesoB>${pesoB.toFixed(3)}</pesoB>` : '')
  return `<transp><modFrete>${modFrete}</modFrete>${pesos ? `<vol>${pesos}</vol>` : ''}</transp>`
}

function pagBlock(tPag: string, vPag: string): string {
  const tp = onlyDigits(tPag, 2).padStart(2, '0')
  // tPag=99 exige xPag (regra 441); ordem XSD: tPag → xPag? → vPag
  const xPag = tp === '99' ? `<xPag>${xmlEscape(lim('Outros', 60))}</xPag>` : ''
  return `<pag><detPag><tPag>${tp}</tPag>${xPag}<vPag>${vPag}</vPag></detPag></pag>`
}

export type BuildNfeXmlInput = {
  chave44: string
  ide: IdeXml
  emit: EmitenteXml
  dest?: DestinatarioXml | null
  itens: ItemXml[]
  modFrete: number
  formaPagamento: string
  valorTotalNota: number
  /** Desconto global da nota (ICMSTot/vDesc). */
  valorDescontoGlobal: number
  /** Observações da nota (vão para infAdic/infCpl, junto do texto do Simples). */
  informacoesComplementares?: string | null
  /** Responsável técnico (infRespTec); null/ausente = grupo omitido. */
  respTec?: RespTec | null
}

/** infRespTec (opcional no leiaute): ver lib/nfe/respTec.ts. */
function respTecBlock(r: RespTec | null | undefined): string {
  if (!r) return ''
  return (
    `<infRespTec>` +
    `<CNPJ>${normalizarCnpj(r.cnpj)}</CNPJ>` +
    `<xContato>${xmlEscape(lim(r.contato, 60))}</xContato>` +
    `<email>${xmlEscape(lim(r.email, 60))}</email>` +
    `<fone>${onlyDigits(r.fone, 14)}</fone>` +
    `</infRespTec>`
  )
}

/** XML da NF-e (sem assinatura). */
export function buildNfeXmlUnsigned(input: BuildNfeXmlInput): string {
  return montarNfeXml(input).xml
}

export type NfeMontada = {
  xml: string
  /** Total da nota (vNF), com ICMS-ST e FCP-ST: é o que o cliente paga. */
  vNF: number
  vST: number
  vFCPST: number
}

/** XML da NF-e (sem assinatura) e os totais que o ERP grava na nota. */
export function montarNfeXml(input: BuildNfeXmlInput): NfeMontada {
  const idAttr = `NFe${input.chave44}`
  const valores = consolidarValoresItens(input.itens, input.valorDescontoGlobal)
  const vProdN = r2(valores.reduce((s, v) => s + v.vProd, 0))
  const vDescN = r2(valores.reduce((s, v) => s + v.vDesc, 0))
  const vProd = vProdN.toFixed(2)
  const vDesc = vDescN.toFixed(2)
  const crt = (input.emit.crt || '1').replace(/\D/g, '').slice(0, 1) || '1'
  // Base dos impostos = valor líquido do item (após descontos).
  const tribs = input.itens.map((it, i) => montarTributosItem({ ...it, valorTotal: valores[i]!.liquido }, String(it.origem ?? 0), crt))
  // vNF = vProd − vDesc + ST + FCP-ST + IPI devolvido (frete, seguro, outras despesas e IPI próprio o sistema não informa).
  const vSTN = r2(tribs.reduce((s, t) => s + t.vST, 0))
  const vFCPSTN = r2(tribs.reduce((s, t) => s + t.vFCPST, 0))
  const vIPIDevolN = r2(input.itens.reduce((s, it) => s + (it.ipiDevolvido?.vIPIDevol ?? 0), 0))
  const vNFN = r2(vProdN - vDescN + vSTN + vFCPSTN + vIPIDevolN)
  const vNF = vNFN.toFixed(2)
  // IBS/CBS: só no regime normal (CRT 3); Simples/MEI a partir de 2027, em NT futura (art. 348 da LC 214).
  const ibs =
    crt === '3'
      ? input.itens.map((it, i) =>
          calcularIbsCbsItem({
            cst: it.ibsCbsCst,
            cClassTrib: it.cClassTrib,
            vBC: baseIbsCbs({ vProd: valores[i]!.vProd, vDesc: valores[i]!.vDesc, vICMS: tribs[i]!.vICMS, vPIS: tribs[i]!.vPIS, vCOFINS: tribs[i]!.vCOFINS }),
            dataEmissao: input.ide.dhEmi,
          }),
        )
      : null
  const somaIbs = ibs && ibsCbsCompoeTotal(input.ide.dhEmi)
  const vItens = valores.map((v, i) => r2(v.liquido + (somaIbs ? (ibs![i]!.grupo?.vIBS ?? 0) + (ibs![i]!.grupo?.cbs.v ?? 0) : 0)))
  const dets = input.itens
    .map((it, i) => detItemFixed(it, tribs[i]!, valores[i]!, ibs ? { xml: ibsCbsItemXml(ibs[i]!), vItem: vItens[i]! } : null))
    .join('')
  const ibsTot = ibs ? ibsCbsTotXml(somarIbsCbs(ibs), r2(vItens.reduce((s, v) => s + v, 0))) : ''
  const pesoL = Math.round(input.itens.reduce((s, it) => s + it.quantidade * (it.pesoLiquido ?? 0), 0) * 1000) / 1000
  const pesoB = Math.round(input.itens.reduce((s, it) => s + it.quantidade * (it.pesoBruto ?? 0), 0) * 1000) / 1000
  const soma = (k: 'vBC' | 'vICMS' | 'vBCST' | 'vPIS' | 'vCOFINS') => Math.round(tribs.reduce((s, t) => s + t[k], 0) * 100) / 100
  const totais: TotaisTrib = {
    vBC: soma('vBC'), vICMS: soma('vICMS'), vBCST: soma('vBCST'), vST: vSTN, vFCPST: vFCPSTN, vIPIDevol: vIPIDevolN, vPIS: soma('vPIS'), vCOFINS: soma('vCOFINS'),
  }
  // Devolução e ajuste não têm pagamento: tPag 90 com vPag 0 (rejeição 871).
  const semPagamento = input.ide.finNFe === '3' || input.ide.finNFe === '4'
  const infCpl = [textoSimplesNacional(crt, tribs), (input.informacoesComplementares ?? '').trim()]
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 5000)
  const infAdicXml = infCpl ? `<infAdic><infCpl>${xmlEscape(infCpl)}</infCpl></infAdic>` : ''
  const destXml = input.dest ? destBlock(input.dest) : ''

  const infNFe =
    `<infNFe versao="4.00" Id="${idAttr}">` +
    `${ideBlock(input.ide)}${emitBlock(input.emit)}${destXml}${dets}` +
    `${totalBlock(vProd, vNF, vDesc, totais, ibsTot)}${transpBlock(input.modFrete, pesoL, pesoB)}${semPagamento ? pagBlock('90', '0.00') : pagBlock(input.formaPagamento, vNF)}` +
    infAdicXml +
    `${respTecBlock(input.respTec)}` +
    `</infNFe>`

  return {
    xml: `<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="${NS}">${infNFe}</NFe>`,
    vNF: vNFN,
    vST: vSTN,
    vFCPST: vFCPSTN,
  }
}
