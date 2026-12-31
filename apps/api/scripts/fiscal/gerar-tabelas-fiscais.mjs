#!/usr/bin/env node
/**
 * Gera as tabelas fiscais estáticas da API a partir das fontes oficiais (sem dependências).
 *
 * Uso:
 *   node scripts/fiscal/gerar-tabelas-fiscais.mjs --cclass <xlsx> --lc214 <htm> --cest <htm> [--servicos <xlsx> --correlacao <xlsx>]
 *
 * Fontes (baixe e passe os caminhos; os arquivos não ficam no repositório):
 *  --cclass  Tabela de Classificação Tributária do IBS e CBS (Informe Técnico 2025.002), xlsx.
 *            Portal Nacional da NF-e → Documentos → Diversos.
 *  --lc214   Texto da LC 214/2025 no Planalto (https://www.planalto.gov.br/ccivil_03/leis/lcp/lcp214.htm).
 *            O site recusa clientes sem User-Agent de navegador.
 *  --cest    Convênio ICMS 142/2018 no CONFAZ (https://www.confaz.fazenda.gov.br/legislacao/convenios/2018/CV142_18).
 *
 *  --servicos   Anexo B do SN NFS-e: lista de serviços nacional (cTribNac) e NBS 2.0, xlsx (gov.br/nfse →
 *              Documentação atual).
 *  --correlacao Anexo VIII do SN NFS-e (RTC): correlação item LC 116 × NBS × atividade do Simples × indOp ×
 *              cClassTrib, xlsx (gov.br/nfse → Documentação técnica → RTC).
 *
 * Saída: src/lib/fiscal/dados/{cclassTrib,anexosLc214,cest,servicosNacional}.ts
 */
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, a, i, all) => (a.startsWith('--') ? [...acc, [a.slice(2), all[i + 1]]] : acc), []),
)
for (const k of ['cclass', 'lc214', 'cest']) if (!args[k]) throw new Error(`Informe --${k} <arquivo>`)
const SAIDA = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'lib', 'fiscal', 'dados')
const hoje = new Date().toISOString().slice(0, 10)

// ─── utilidades ─────────────────────────────────────────────────────────────────
const decEnt = (s) =>
  s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, '&')
const limpa = (s) => decEnt(String(s ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()
const dataExcel = (v) => {
  const n = Number(v)
  if (!v || !Number.isFinite(n)) return null
  return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10)
}
// ─── xlsx mínimo ────────────────────────────────────────────────────────────────
function lerXlsx(arquivo) {
  const dir = mkdtempSync(join(tmpdir(), 'xlsx-'))
  execFileSync('unzip', ['-oq', arquivo, '-d', dir])
  const ler = (p) => (existsSync(join(dir, p)) ? readFileSync(join(dir, p), 'utf8') : '')
  const ss = [...ler('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    decEnt([...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join('')),
  )
  const rels = ler('xl/_rels/workbook.xml.rels')
  const planilhas = {}
  for (const m of ler('xl/workbook.xml').matchAll(/<sheet [^>]*name="([^"]+)"[^>]*r:id="([^"]+)"/g)) {
    const alvo = rels.match(new RegExp(`Id="${m[2]}"[^>]*Target="([^"]+)"`))?.[1] ?? rels.match(new RegExp(`Target="([^"]+)"[^>]*Id="${m[2]}"`))?.[1]
    const xml = ler(join('xl', alvo.replace(/^\/?xl\//, '')))
    planilhas[m[1]] = [...xml.matchAll(/<row[^>]*>([\s\S]*?)<\/row>/g)].map((r) => {
      const linha = []
      for (const c of r[1].matchAll(/<c r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const col = [...c[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
        const t = c[2].match(/t="(\w+)"/)?.[1]
        let v = (c[3] ?? '').match(/<v>([\s\S]*?)<\/v>/)?.[1]
        if (t === 's') v = ss[Number(v)]
        else if (t === 'inlineStr') v = decEnt([...(c[3] ?? '').matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''))
        else if (v != null) v = decEnt(v)
        linha[col] = v ?? ''
      }
      return Array.from(linha, (x) => x ?? '')
    })
  }
  return planilhas
}

// ─── 1. CST e cClassTrib do IBS/CBS ─────────────────────────────────────────────
const planilhas = lerXlsx(args.cclass)
const abaClass = Object.keys(planilhas).find((n) => /^cClass/i.test(n))
const abaCst = Object.keys(planilhas).find((n) => /^CST/i.test(n))
const [hc, ...lc] = planilhas[abaClass]
const col = (h, nome) => {
  const i = h.findIndex((x) => x.trim().toLowerCase() === nome.toLowerCase())
  if (i < 0) throw new Error(`Coluna "${nome}" não encontrada na tabela cClassTrib`)
  return i
}
const C = Object.fromEntries(
  ['CST-IBS/CBS', 'cClassTrib', 'Nome cClassTrib', 'Descrição cClassTrib', 'LC 214/25', 'Tipo de Alíquota', 'pRedIBS', 'pRedCBS',
    'dIniVig', 'dFimVig', 'indNFe', 'indNFCe', 'indNFSe', 'ANEXO', 'ind_gTribRegular', 'ind_gCredPresOper', 'ind_gMonoPadrao',
    'ind_gMonoReten', 'ind_gMonoRet', 'ind_gEstornoCred'].map((n) => [n, col(hc, n)]),
)
const cclass = lc
  .filter((r) => /^\d{6}$/.test(String(r[C.cClassTrib]).trim()))
  .map((r) => {
    const anexo = Number(r[C.ANEXO])
    return {
      cst: String(r[C['CST-IBS/CBS']]).trim().padStart(3, '0'),
      cClassTrib: String(r[C.cClassTrib]).trim(),
      nome: limpa(r[C['Nome cClassTrib']]),
      descricao: limpa(r[C['Descrição cClassTrib']]).slice(0, 400),
      dispositivo: limpa(r[C['LC 214/25']]),
      tipoAliquota: limpa(r[C['Tipo de Alíquota']]),
      pRedIBS: Number(r[C.pRedIBS]) || 0,
      pRedCBS: Number(r[C.pRedCBS]) || 0,
      // Coluna ANEXO: 1 a 20 = anexo da LC 214/2025 que lista os produtos/serviços.
      anexo: anexo >= 1 && anexo <= 20 ? anexo : null,
      nfe: r[C.indNFe] === '1',
      nfce: r[C.indNFCe] === '1',
      nfse: r[C.indNFSe] === '1',
      // Grupos extras que o cClassTrib exige no item (o emissor ainda não os gera).
      exige: ['ind_gTribRegular', 'ind_gCredPresOper', 'ind_gMonoPadrao', 'ind_gMonoReten', 'ind_gMonoRet', 'ind_gEstornoCred']
        .filter((k) => r[C[k]] === '1')
        .map((k) => k.replace('ind_', '')),
      inicioVigencia: dataExcel(r[C.dIniVig]),
      fimVigencia: dataExcel(r[C.dFimVig]),
    }
  })
const [hs, ...ls] = planilhas[abaCst]
const indCst = (r, nome) => r[hs.findIndex((h) => h.replace(/\s+/g, '') === nome)] === '1'
const cst = ls
  .filter((r) => /^\d{3}$/.test(String(r[0]).trim()))
  .map((r) => ({
    cst: String(r[0]).trim(),
    descricao: limpa(r[1]),
    /** Item leva o grupo gIBSCBS (base, alíquotas e valores). */
    grupoIBSCBS: indCst(r, 'ind_gIBSCBS'),
    reducao: indCst(r, 'ind_gRed'),
    diferimento: indCst(r, 'ind_gDif'),
    monofasica: indCst(r, 'ind_gIBSCBSMono'),
    transfCred: indCst(r, 'ind_gTransfCred'),
    ajusteCompet: indCst(r, 'ind_gAjusteCompet'),
    credPresZFM: indCst(r, 'ind_gCredPresIBSZFM'),
  }))
writeFileSync(
  join(SAIDA, 'cclassTrib.ts'),
  `/* eslint-disable */\n// GERADO por scripts/fiscal/gerar-tabelas-fiscais.mjs em ${hoje} — não edite à mão.\n` +
    `// Fonte: Tabela de Classificação Tributária do IBS e CBS (Informe Técnico 2025.002), Portal Nacional da NF-e.\n` +
    `// Abas: "${abaClass}" e "${abaCst}".\n\n` +
    `export type CstIbsCbs = {\n  cst: string; descricao: string; grupoIBSCBS: boolean; reducao: boolean; diferimento: boolean; monofasica: boolean\n` +
    `  transfCred: boolean; ajusteCompet: boolean; credPresZFM: boolean\n}\n` +
    `export type ClassTribIbsCbs = {\n  cst: string; cClassTrib: string; nome: string; descricao: string; dispositivo: string; tipoAliquota: string\n` +
    `  pRedIBS: number; pRedCBS: number; anexo: number | null; nfe: boolean; nfce: boolean; nfse: boolean; exige: string[]\n` +
    `  inicioVigencia: string | null; fimVigencia: string | null\n}\n\n` +
    `export const FONTE_CCLASSTRIB = ${JSON.stringify(abaClass)}\n\n` +
    `export const CST_IBS_CBS: readonly CstIbsCbs[] = [\n${cst.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n\n` +
    `export const CCLASSTRIB_IBS_CBS: readonly ClassTribIbsCbs[] = [\n${cclass.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n`,
)
console.log(`cclassTrib.ts: ${cst.length} CST, ${cclass.length} cClassTrib`)

// ─── 2. NCMs dos anexos da LC 214/2025 ──────────────────────────────────────────
const ROMANOS = { I: 1, V: 5, X: 10, L: 50 }
const romano = (s) => [...s].reduce((t, c, i, a) => (ROMANOS[c] < (ROMANOS[a[i + 1]] ?? 0) ? t - ROMANOS[c] : t + ROMANOS[c]), 0)
const htmlLc = new TextDecoder('windows-1252').decode(readFileSync(args.lc214))
// Só a parte dos anexos da lei (a página repete anexos de outras leis depois).
// Cabeçalhos "ANEXO N" em sequência (I, II, III…): citações a anexos no meio do texto e anexos de
// outras leis intercalados na página ficam de fora.
const todos = [...htmlLc.matchAll(/ANEXO\s+([IVXL]+)\s*(?:<br\s*\/?>\s*)?<\/(?:p|span|b|strong|font)>/gi)]
const blocos = []
for (const m of todos) {
  const n = romano(m[1])
  if (n === blocos.length + 1) blocos.push({ n, index: m.index })
}
const anexos = []
const vistos = new Set()
for (let i = 0; i < blocos.length; i++) {
  const n = blocos[i].n
  vistos.add(n)
  const ini = blocos[i].index
  const fim = blocos[i + 1]?.index ?? htmlLc.length
  const trecho = htmlLc.slice(ini, fim)
  const titulo = limpa(trecho.split(/<table/i)[0]).replace(/^.*?ANEXO\s+[IVXL]+\s*/i, '').slice(0, 300)
  for (const tr of trecho.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const tds = [...tr[0].matchAll(/<td[\s\S]*?<\/td>/gi)].map((m) => limpa(m[0]))
    if (tds.length < 2 || !/^\d+(\.\d+)?$/.test(tds[0])) continue
    const texto = tds.slice(1).join(' | ')
    const ncm = extrairNcms(texto)
    if (!ncm.incluir.length) continue
    anexos.push({ anexo: n, item: tds[0], descricao: tds[1].slice(0, 600), ...ncm, titulo })
  }
}
/**
 * Códigos NCM citados no texto do item: "1006.20", "09.01", "2101.1", "0401.10.10", "Capítulo 31".
 * Depois de "exceto"/"exceção" os códigos são exclusões, até a próxima alínea ("a) …", "b) …").
 */
function extrairNcms(texto) {
  const incluir = new Set()
  const excluir = new Set()
  const re = /(\bexcet\w*|\bexceç\w*|\bsalvo\b)|((?:^|[;.:]\s*|\s)(?:e\s+)?[a-z]\)\s)|\bCap[íi]tulos?\s+(\d{1,2})(?:\s*(?:e|a|,)\s*(\d{1,2}))?|(?<![\d.,º°])(\d{2}\.\d{2}(?:\.\d{2}(?:\.\d{2})?)?|\d{4}(?:\.\d{1,2}(?:\.\d{2})?)?)(?!\d|,\d)/gi
  let modo = incluir
  for (const m of texto.matchAll(re)) {
    if (m[1]) { modo = excluir; continue }
    if (m[2]) { modo = incluir; continue }
    if (m[3]) {
      modo.add(m[3].padStart(2, '0'))
      if (m[4]) modo.add(m[4].padStart(2, '0'))
      continue
    }
    const cod = m[5].replace(/\./g, '')
    // 4 dígitos sem ponto só valem como posição NCM se o texto não for um ano/número de lei.
    if (!m[5].includes('.') && !/posi|c[óo]digo|NCM/i.test(texto.slice(Math.max(0, m.index - 30), m.index))) continue
    if (cod.length >= 2 && cod.length <= 8) modo.add(cod)
  }
  return { incluir: [...incluir], excluir: [...excluir] }
}
writeFileSync(
  join(SAIDA, 'anexosLc214.ts'),
  `/* eslint-disable */\n// GERADO por scripts/fiscal/gerar-tabelas-fiscais.mjs em ${hoje} — não edite à mão.\n` +
    `// Fonte: LC 214/2025, anexos (texto do Planalto). NCMs extraídos do texto de cada item: é sugestão,\n` +
    `// o enquadramento depende das condições do item (ex.: "em conformidade com a legislação específica").\n\n` +
    `export type ItemAnexoLc214 = { anexo: number; item: string; descricao: string; incluir: string[]; excluir: string[] }\n\n` +
    `export const TITULOS_ANEXOS_LC214: Readonly<Record<number, string>> = ${JSON.stringify(Object.fromEntries(anexos.map((a) => [a.anexo, a.titulo])))}\n\n` +
    `export const ITENS_ANEXOS_LC214: readonly ItemAnexoLc214[] = [\n${anexos.map(({ titulo: _t, ...x }) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n`,
)
console.log(`anexosLc214.ts: ${anexos.length} itens com NCM (anexos ${[...vistos].join(', ')})`)

// ─── 3. CEST × NCM (Convênio ICMS 142/2018) ─────────────────────────────────────
const htmlCest = readFileSync(args.cest, 'utf8').replace(/<(s|strike|del)\b[\s\S]*?<\/\1>/gi, '') // texto riscado = redação revogada
const cests = new Map()
let segmento = ''
for (const parte of htmlCest.split(/(?=ANEXO\s+[IVXL]+\s*<)/i)) {
  const tit = limpa(parte.slice(0, 600)).match(/^ANEXO\s+[IVXL]+\s+(.{3,120}?)\s+ITEM\b/i)
  // Título do anexo = segmento (só texto em maiúsculas; notas de redação ficam de fora).
  if (tit && /^[A-ZÀ-Ú0-9 ,;\-–\/()]+$/.test(tit[1].trim()) && !/\d{2}\.\d{3}/.test(tit[1])) segmento = tit[1].trim()
  for (const tr of parte.matchAll(/<tr[\s\S]*?<\/tr>/gi)) {
    const tds = [...tr[0].matchAll(/<td[\s\S]*?<\/td>/gi)].map((m) => limpa(m[0]))
    if (tds.length < 4 || !/^\d{2}\.\d{3}\.\d{2}$/.test(tds[1])) continue
    if (/revogad/i.test(tds.join(' '))) continue
    const ncms = [...tds[2].matchAll(/\d{4}(?:\.\d{1,2}(?:\.\d{1,2})?)?|\b\d{2}\b(?=\s|$)/g)].map((m) => m[0].replace(/\./g, ''))
    if (!ncms.length) continue
    // A última ocorrência prevalece (nova redação vem depois da original).
    cests.set(tds[1], { cest: tds[1].replace(/\./g, ''), segmento, ncm: [...new Set(ncms)], descricao: tds[3].slice(0, 400) })
  }
}
const listaCest = [...cests.values()]
writeFileSync(
  join(SAIDA, 'cest.ts'),
  `/* eslint-disable */\n// GERADO por scripts/fiscal/gerar-tabelas-fiscais.mjs em ${hoje} — não edite à mão.\n` +
    `// Fonte: Convênio ICMS 142/2018 (CONFAZ), anexos II a XXVI — CEST × NCM/SH.\n` +
    `// "ncm" são prefixos: o CEST vale para o NCM do produto que começa com um deles.\n\n` +
    `export type ItemCest = { cest: string; segmento: string; ncm: string[]; descricao: string }\n\n` +
    `export const TABELA_CEST: readonly ItemCest[] = [\n${listaCest.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n`,
)
console.log(`cest.ts: ${listaCest.length} CEST`)

// ─── 4. Serviços: lista nacional (cTribNac), NBS e correlação (Anexos B e VIII do SN NFS-e) ─────
if (args.servicos && args.correlacao) {
  const b = lerXlsx(args.servicos)
  const abaLista = Object.keys(b).find((n) => /LISTA\.SERV/i.test(n))
  const abaNbs = Object.keys(b).find((n) => /NBS/i.test(n))
  // Lista: [cTribNac, item, subitem, desdobro, descrição]; linhas sem código são títulos de item/subitem.
  const titulos = new Map()
  const servicos = []
  for (const r of b[abaLista].slice(1)) {
    const [cod, item, sub, des, desc] = r.map((x) => String(x ?? '').trim())
    if (!/^\d+$/.test(item)) continue
    const chaveItem = `${item.padStart(2, '0')}.${String(sub || '0').padStart(2, '0')}`
    if (!cod) {
      if (sub === '0') titulos.set(item.padStart(2, '0'), limpa(desc))
      else titulos.set(chaveItem, limpa(desc))
      continue
    }
    const cTribNac = cod.replace(/\D/g, '').padStart(6, '0')
    if (!/^\d{6}$/.test(cTribNac) || des === '0') continue
    servicos.push({
      cTribNac,
      item: chaveItem,
      descricao: limpa(desc).slice(0, 400),
      grupo: titulos.get(item.padStart(2, '0')) ?? '',
    })
  }
  const nbs = b[abaNbs]
    .slice(1)
    .map((r) => ({ codigo: String(r[0] ?? '').trim(), descricao: limpa(r[1]).slice(0, 300) }))
    .filter((x) => x.codigo.replace(/\D/g, '').length === 9)
    .map((x) => ({ nbs: x.codigo.replace(/\D/g, ''), formatado: x.codigo, descricao: x.descricao }))

  const c = lerXlsx(args.correlacao)
  const abaCorr = Object.keys(c).find((n) => /geral/i.test(n)) ?? Object.keys(c)[0]
  const corr = new Map()
  let atual = null
  for (const r of c[abaCorr].slice(1)) {
    const [item, , nbsCod, , ativSN, ativSNDesc, indOp, local, cClass] = r.map((x) => String(x ?? '').trim())
    if (item) {
      const k = item.replace(/[^0-9.]/g, '')
      atual = corr.get(k) ?? { item: k, nbs: [], atividadeSN: null, indOp: null, localIncidencia: null, cClassTrib: [] }
      corr.set(k, atual)
      if (ativSN) atual.atividadeSN = { codigo: ativSN, descricao: limpa(ativSNDesc) }
      if (indOp) atual.indOp = indOp
      if (local) atual.localIncidencia = limpa(local)
    }
    if (!atual) continue
    const n = nbsCod.replace(/\D/g, '')
    if (n.length === 9 && !atual.nbs.includes(n)) atual.nbs.push(n)
    if (/^\d{6}$/.test(cClass) && !atual.cClassTrib.includes(cClass)) atual.cClassTrib.push(cClass)
  }
  const correlacao = [...corr.values()]
  writeFileSync(
    join(SAIDA, 'servicosNacional.ts'),
    `/* eslint-disable */\n// GERADO por scripts/fiscal/gerar-tabelas-fiscais.mjs em ${hoje} — não edite à mão.\n` +
      `// Fontes: Anexo B do Sistema Nacional NFS-e (lista de serviços nacional e NBS 2.0) e Anexo VIII (RTC):\n` +
      `// correlação item da LC 116 × NBS × atividade do Simples Nacional × indicador de operação × cClassTrib.\n\n` +
      `export type ServicoNacional = { cTribNac: string; item: string; descricao: string; grupo: string }\n` +
      `export type CodigoNbs = { nbs: string; formatado: string; descricao: string }\n` +
      `export type CorrelacaoServico = {\n  item: string; nbs: string[]; atividadeSN: { codigo: string; descricao: string } | null\n` +
      `  indOp: string | null; localIncidencia: string | null; cClassTrib: string[]\n}\n\n` +
      `export const LISTA_SERVICOS_NACIONAL: readonly ServicoNacional[] = [\n${servicos.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n\n` +
      `export const TABELA_NBS: readonly CodigoNbs[] = [\n${nbs.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n\n` +
      `export const CORRELACAO_SERVICOS: readonly CorrelacaoServico[] = [\n${correlacao.map((x) => '  ' + JSON.stringify(x)).join(',\n')},\n]\n`,
  )
  console.log(`servicosNacional.ts: ${servicos.length} serviços, ${nbs.length} NBS, ${correlacao.length} itens correlacionados`)
}
