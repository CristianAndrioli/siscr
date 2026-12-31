import { xmlEscape, onlyDigits } from './xmlEscape'
import { normalizarCnpj } from '../documento'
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
  verProc: string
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
  return (
    `<dest>${doc}<xNome>${xmlEscape(lim(d.nome, 60))}</xNome>${enderDest(d)}` +
    `<indIEDest>${indIe}</indIEDest></dest>`
  )
}

function detItemFixed(it: ItemXml, trib: TributosItem): string {
  const q = it.quantidade.toFixed(4)
  const vu = it.valorUnitario.toFixed(2)
  const vd = it.desconto.toFixed(2)
  const vp = it.valorTotal.toFixed(2)
  const ncm = onlyDigits(it.ncm || '99999999', 8).padStart(8, '0')
  const cfop = onlyDigits(it.cfop || '5102', 4).padStart(4, '0')
  const cest = onlyDigits(it.cest ?? '', 7)
  const cestXml = cest.length === 7 ? `<CEST>${cest}</CEST>` : ''

  // Ordem prod (leiaute 4.00): … vProd → cEANTrib → uTrib → qTrib → vUnTrib → vDesc? → indTot
  const vDescXml = parseFloat(vd) > 0 ? `<vDesc>${vd}</vDesc>` : ''
  return `<det nItem="${it.nItem}"><prod><cProd>${xmlEscape(lim(it.cProd, 60))}</cProd><cEAN>SEM GTIN</cEAN><xProd>${xmlEscape(lim(it.descricao, 120))}</xProd><NCM>${ncm}</NCM>${cestXml}<CFOP>${cfop}</CFOP><uCom>${xmlEscape(lim(it.unidade || 'UN', 6))}</uCom><qCom>${q}</qCom><vUnCom>${vu}</vUnCom><vProd>${vp}</vProd><cEANTrib>SEM GTIN</cEANTrib><uTrib>${xmlEscape(lim(it.unidade || 'UN', 6))}</uTrib><qTrib>${q}</qTrib><vUnTrib>${vu}</vUnTrib>${vDescXml}<indTot>1</indTot></prod><imposto>${trib.icmsXml}${trib.pisXml}${trib.cofinsXml}</imposto></det>`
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
    `<procEmi>0</procEmi>` +
    `<verProc>${xmlEscape(lim(i.verProc, 20))}</verProc>` +
    `</ide>`
  )
}

type TotaisTrib = { vBC: number; vICMS: number; vPIS: number; vCOFINS: number }

function totalBlock(vProd: string, vNF: string, vDesc: string, t: TotaisTrib): string {
  const z = '0.00'
  return `<total><ICMSTot><vBC>${t.vBC.toFixed(2)}</vBC><vICMS>${t.vICMS.toFixed(2)}</vICMS><vICMSDeson>${z}</vICMSDeson><vFCP>${z}</vFCP><vBCST>${z}</vBCST><vST>${z}</vST><vFCPST>${z}</vFCPST><vFCPSTRet>${z}</vFCPSTRet><vProd>${vProd}</vProd><vFrete>${z}</vFrete><vSeg>${z}</vSeg><vDesc>${vDesc}</vDesc><vII>${z}</vII><vIPI>${z}</vIPI><vIPIDevol>${z}</vIPIDevol><vPIS>${t.vPIS.toFixed(2)}</vPIS><vCOFINS>${t.vCOFINS.toFixed(2)}</vCOFINS><vOutro>${z}</vOutro><vNF>${vNF}</vNF><vTotTrib>${z}</vTotTrib></ICMSTot></total>`
}

function transpBlock(modFrete: number): string {
  return `<transp><modFrete>${modFrete}</modFrete></transp>`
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
}

function respTecBlock(emitCnpj: string): string {
  const cnpj = normalizarCnpj(emitCnpj)
  return (
    `<infRespTec>` +
    `<CNPJ>${cnpj}</CNPJ>` +
    `<xContato>Suporte SISCR</xContato>` +
    `<email>suporte@siscr.com.br</email>` +
    `<fone>1130000000</fone>` +
    `</infRespTec>`
  )
}

/**
 * XML da NF-e (sem assinatura). Estrutura mínima 4.00 para evolução (SEFAZ / assinatura).
 * Revisar totais e impostos com contador antes de produção.
 */
export function buildNfeXmlUnsigned(input: BuildNfeXmlInput): string {
  const idAttr = `NFe${input.chave44}`
  const vProd = input.itens.reduce((s, x) => s + x.valorTotal, 0).toFixed(2)
  const vNF = input.valorTotalNota.toFixed(2)
  const vDesc = input.valorDescontoGlobal.toFixed(2)
  const crt = (input.emit.crt || '1').replace(/\D/g, '').slice(0, 1) || '1'
  const tribs = input.itens.map((it) => montarTributosItem(it, String(it.origem ?? 0), crt))
  const dets = input.itens.map((it, i) => detItemFixed(it, tribs[i]!)).join('')
  const soma = (k: keyof TotaisTrib) => Math.round(tribs.reduce((s, t) => s + t[k], 0) * 100) / 100
  const totais: TotaisTrib = { vBC: soma('vBC'), vICMS: soma('vICMS'), vPIS: soma('vPIS'), vCOFINS: soma('vCOFINS') }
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
    `${totalBlock(vProd, vNF, vDesc, totais)}${transpBlock(input.modFrete)}${pagBlock(input.formaPagamento, vNF)}` +
    infAdicXml +
    `${respTecBlock(input.emit.cnpj)}` +
    `</infNFe>`

  return `<?xml version="1.0" encoding="UTF-8"?><NFe xmlns="${NS}">${infNFe}</NFe>`
}
