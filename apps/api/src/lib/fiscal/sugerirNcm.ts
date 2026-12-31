/**
 * Sugestão de NCM a partir da descrição do produto.
 *
 * 1. Busca no catálogo oficial (ncm_items, sincronizado do Siscomex) as posições cujo texto — da folha
 *    ou dos níveis acima (capítulo, posição, subposição) — contém palavras da descrição.
 * 2. Com Workers AI disponível, o modelo escolhe até 3 códigos **dessa lista** (nunca inventa: o que
 *    não estiver na lista é descartado). Sem IA, devolve a lista ordenada pelas palavras encontradas.
 *
 * É sugestão para o usuário confirmar; o sistema não preenche o NCM sozinho.
 */
import type { Env } from '../../index'

export type CandidatoNcm = { ncm: string; descricao: string; caminho: string; pontos: number }
export type SugestaoNcm = CandidatoNcm & { confianca: 'alta' | 'media' | 'baixa'; motivo: string | null }
export type ResultadoSugestaoNcm = { sugestoes: SugestaoNcm[]; fonte: 'ia' | 'catalogo'; modelo?: string }

const MODELOS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-4-scout-17b-16e-instruct']

const STOP = new Set(
  'de da do das dos e em para com sem por a o as os um uma tipo cor kg g ml l un cx pct unid unidade modelo marca novo nova tamanho p m gg pc pcs'.split(' '),
)

export function semAcento(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

/** Palavras úteis da descrição (sem acento, sem números e medidas, sem plural simples). */
export function palavrasChave(descricao: string): string[] {
  const out = new Set<string>()
  for (const w of semAcento(descricao).split(/[^a-z]+/)) {
    if (w.length < 3 || STOP.has(w)) continue
    out.add(w.length > 4 && w.endsWith('s') ? w.slice(0, -1) : w)
    if (out.size >= 6) break
  }
  return [...out]
}

const digitos = (s: string) => s.replace(/\D/g, '')

/** Palavras que descrevem a embalagem, não o produto. */
const EMBALAGEM = new Set(
  'aerossol aerosol spray lata frasco embalagem caixa pote garrafa sache refil tubo bisnaga galao balde pacote saco vidro pet blister'.split(' '),
)

/** Peso da palavra na pontuação: a primeira (o que o produto é) vale 3; embalagem vale 0,5. */
export function pesoPalavra(palavra: string, indice: number): number {
  if (EMBALAGEM.has(palavra)) return 0.5
  return indice === 0 ? 3 : 1
}

/**
 * Radical da palavra com vogais e "c" como curinga de 1 caractere (tolera acento e cedilha).
 * Palavra curta demais para filtrar (menos de 3 letras fixas, ex.: "aço") → null: entra só na pontuação.
 */
export function padraoLike(palavra: string): string | null {
  const p = palavra.slice(0, Math.max(4, palavra.length - 1)).replace(/[aeiouc]/g, '_')
  return p.replace(/_/g, '').length >= 3 ? p : null
}

/** Candidatos do catálogo oficial, com o caminho (capítulo > posição > … > item) e pontuação. */
export async function candidatosNcm(db: D1Database, descricao: string, limite = 40): Promise<CandidatoNcm[]> {
  const palavras = palavrasChave(descricao)
  if (!palavras.length) return []
  const ativo = await db.prepare(`SELECT value FROM ncm_meta WHERE key = 'active_batch_id'`).first<{ value: string }>()
  if (!ativo?.value) return []
  const batch = ativo.value

  // Linhas (de qualquer nível) que citam alguma palavra. O catálogo tem acentos e o SQLite não os
  // ignora: vogais e "c" viram "_" no LIKE (casa "máquina", "maquina", "ação"); a pontuação final é
  // feita em JS sobre o texto sem acento.
  // Cada palavra entra como está (radical) e, se der, também com curingas para acento.
  const padroes = [...new Set(palavras.flatMap((w) => [w.slice(0, Math.max(4, w.length - 1)), padraoLike(w)]).filter((x): x is string => !!x && x.length >= 3))]
  if (!padroes.length) return []
  const where = padroes.map(() => 'descricao LIKE ?').join(' OR ')
  const { results: hits } = await db
    .prepare(`SELECT codigo_raw, codigo_8, descricao FROM ncm_items WHERE batch_id = ? AND (${where}) LIMIT 400`)
    .bind(batch, ...padroes.map((p) => `%${p}%`))
    .all<{ codigo_raw: string; codigo_8: string | null; descricao: string }>()
  if (!hits?.length) return []

  // Folhas (8 dígitos) citadas diretamente ou abaixo de um nível citado.
  const prefixos = new Set<string>()
  const folhas = new Map<string, string>()
  for (const h of hits) {
    const d = digitos(h.codigo_raw)
    if (h.codigo_8 && /^\d{8}$/.test(h.codigo_8)) folhas.set(h.codigo_8, h.descricao)
    else if (d.length >= 4) prefixos.add(d)
  }
  for (const p of [...prefixos].slice(0, 25)) {
    const { results } = await db
      .prepare(`SELECT codigo_8, descricao FROM ncm_items WHERE batch_id = ? AND codigo_8 LIKE ? LIMIT 30`)
      .bind(batch, `${p}%`)
      .all<{ codigo_8: string; descricao: string }>()
    for (const r of results ?? []) if (r.codigo_8 && !folhas.has(r.codigo_8)) folhas.set(r.codigo_8, r.descricao)
  }
  if (!folhas.size) return []

  // Descrições dos níveis acima de cada folha, para o caminho completo.
  const niveis = new Set<string>()
  for (const ncm of folhas.keys()) for (const n of [2, 4, 5, 6, 7]) niveis.add(ncm.slice(0, n))
  const textoNivel = new Map<string, string>()
  const lista = [...niveis]
  for (let i = 0; i < lista.length; i += 80) {
    const parte = lista.slice(i, i + 80)
    const { results } = await db
      .prepare(
        `SELECT codigo_raw, descricao FROM ncm_items WHERE batch_id = ? AND codigo_8 IS NULL AND
         REPLACE(codigo_raw, '.', '') IN (${parte.map(() => '?').join(',')})`,
      )
      .bind(batch, ...parte)
      .all<{ codigo_raw: string; descricao: string }>()
    for (const r of results ?? []) textoNivel.set(digitos(r.codigo_raw), r.descricao)
  }

  // Texto do catálogo vem com HTML ("cm<sup>3</sup>") e travessões de nível ("-- Outros").
  const limpar = (s: string) =>
    s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/^[\s-–]+/, '').replace(/\s+/g, ' ').trim()
  const cand: CandidatoNcm[] = []
  for (const [ncm, desc] of folhas) {
    const caminho = [2, 4, 5, 6, 7]
      .map((n) => textoNivel.get(ncm.slice(0, n)))
      .filter((x): x is string => !!x)
      .map(limpar)
      .concat(limpar(desc))
      .join(' > ')
    const alvo = semAcento(caminho)
    // Palavra na folha vale mais que no caminho; folha que começa pela palavra ("-- Porcas") vale mais ainda.
    // A 1ª palavra costuma ser o que o produto é ("Desodorante …") e pesa 3×; palavra de embalagem
    // ("aerossol", "lata", "frasco") pesa pouco, para a lata vazia não ganhar do produto.
    const folha = semAcento(limpar(desc))
    const pontos = palavras.reduce((s, p, i) => {
      const r = p.slice(0, 5)
      const base = folha.startsWith(r) ? 3 : folha.includes(r) ? 2 : alvo.includes(r) ? 1 : 0
      return s + base * pesoPalavra(p, i)
    }, 0)
    if (pontos > 0) cand.push({ ncm, descricao: limpar(desc), caminho, pontos })
  }
  return cand.sort((a, b) => b.pontos - a.pontos || a.ncm.localeCompare(b.ncm)).slice(0, limite)
}

type AiRun = (model: string, input: unknown) => Promise<{ response?: unknown } | string>

/** Escolhe até 3 NCMs dos candidatos com Workers AI. Sem IA ou com falha, devolve os candidatos do catálogo. */
export async function sugerirNcm(env: Env, descricao: string): Promise<ResultadoSugestaoNcm> {
  const cand = await candidatosNcm(env.DB_SHARED, descricao)
  const semIa: ResultadoSugestaoNcm = {
    fonte: 'catalogo',
    sugestoes: cand.slice(0, 5).map((c) => ({ ...c, confianca: 'baixa', motivo: null })),
  }
  if (!env.AI || cand.length === 0) return semIa

  const lista = cand.map((c) => `${c.ncm}: ${c.caminho}`).join('\n').slice(0, 12000)
  const prompt =
    `Classifique o produto na NCM (Nomenclatura Comum do Mercosul).\n` +
    `Produto: "${descricao.slice(0, 300)}"\n\n` +
    `Regras:\n` +
    `- Classifique pelo que o produto É e pela sua função, não pela embalagem. "Desodorante aerossol" é desodorante ` +
    `(capítulo 33), não lata de alumínio; "suco em garrafa" é suco, não garrafa. A embalagem só define o NCM quando ` +
    `o produto vendido é a própria embalagem vazia.\n` +
    `- Ignore marca, linha, tamanho e apelos de marketing (ex.: "Rexona", "Invisible", "72h", "250ml").\n` +
    `- Se nenhum código da lista servir, devolva {"sugestoes":[]}.\n\n` +
    `Escolha até 3 códigos SOMENTE desta lista (código: descrição oficial):\n${lista}\n\n` +
    `Responda apenas JSON, sem texto fora dele: {"sugestoes":[{"ncm":"<8 dígitos da lista>","confianca":"alta|media|baixa","motivo":"<até 15 palavras>"}]}`
  for (const modelo of MODELOS) {
    try {
      const raw = await (env.AI.run as unknown as AiRun)(modelo, {
        messages: [
          { role: 'system', content: 'Você é um classificador fiscal brasileiro. Nunca invente códigos fora da lista.' },
          { role: 'user', content: prompt },
        ],
        temperature: 0,
        max_tokens: 400,
      })
      const texto = typeof raw === 'string' ? raw : typeof raw.response === 'string' ? raw.response : JSON.stringify(raw.response ?? '')
      const json = JSON.parse(texto.slice(texto.indexOf('{'), texto.lastIndexOf('}') + 1)) as {
        sugestoes?: { ncm?: string; confianca?: string; motivo?: string }[]
      }
      const porCodigo = new Map(cand.map((c) => [c.ncm, c]))
      const sugestoes: SugestaoNcm[] = []
      for (const s of json.sugestoes ?? []) {
        const c = porCodigo.get(digitos(String(s.ncm ?? '')))
        if (!c || sugestoes.some((x) => x.ncm === c.ncm)) continue
        const conf = s.confianca === 'alta' || s.confianca === 'media' ? s.confianca : 'baixa'
        sugestoes.push({ ...c, confianca: conf, motivo: s.motivo ? String(s.motivo).slice(0, 160) : null })
        if (sugestoes.length === 3) break
      }
      if (sugestoes.length) return { fonte: 'ia', modelo, sugestoes }
    } catch {
      // tenta o próximo modelo; no fim cai no catálogo
    }
  }
  return semIa
}
