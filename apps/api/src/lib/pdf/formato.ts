/** Formatação dos campos impressos nos documentos auxiliares (DANFE/DANFSe). */

export const TRACO = '-'

/** "1.234,56" (sem R$). Vazio/ inválido → "-". */
export function numeroBr(v: string | number | null | undefined, casas = 2): string {
  if (v == null || v === '') return TRACO
  const n = Number(v)
  if (!Number.isFinite(n)) return TRACO
  return n.toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas })
}

export function moeda(v: string | number | null | undefined): string {
  const s = numeroBr(v)
  return s === TRACO ? TRACO : `R$ ${s}`
}

export function percentual(v: string | number | null | undefined): string {
  const s = numeroBr(v)
  return s === TRACO ? TRACO : `${s}%`
}

/** Quantidade com até 4 casas, sem zeros à direita além de 2. */
export function quantidade(v: string | number | null | undefined): string {
  if (v == null || v === '') return TRACO
  const n = Number(v)
  if (!Number.isFinite(n)) return TRACO
  return n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
}

/** "AAAA-MM-DD..." → "DD/MM/AAAA". */
export function data(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(v ?? ''))
  return m ? `${m[3]}/${m[2]}/${m[1]}` : TRACO
}

/** "AAAA-MM-DDThh:mm:ss±hh:mm" → "DD/MM/AAAA hh:mm:ss" (hora local do documento, como no XML). */
export function dataHora(v: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(v ?? ''))
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}:${m[6] ?? '00'}` : TRACO
}

export function hora(v: string | null | undefined): string {
  const m = /T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(String(v ?? ''))
  return m ? `${m[1]}:${m[2]}:${m[3] ?? '00'}` : TRACO
}

/** CNPJ (também alfanumérico) nn.nnn.nnn/nnnn-nn; CPF nnn.nnn.nnn-nn; outro texto como veio. */
export function documento(v: string | null | undefined): string {
  const s = String(v ?? '').trim()
  if (!s) return TRACO
  const c = s.toUpperCase().replace(/[^0-9A-Z]/g, '')
  if (c.length === 14) return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`
  if (c.length === 11 && /^\d+$/.test(c)) return `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}`
  return s
}

export function cep(v: string | null | undefined): string {
  const d = String(v ?? '').replace(/\D/g, '')
  if (!d) return TRACO
  const p = d.padStart(8, '0')
  return `${p.slice(0, 2)}.${p.slice(2, 5)}-${p.slice(5)}`
}

export function telefone(v: string | null | undefined): string {
  const d = String(v ?? '').replace(/\D/g, '')
  if (!d) return TRACO
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`
  return d
}

/** Junta partes não vazias. */
export function juntar(partes: (string | null | undefined)[], sep = ', '): string {
  return partes.map((p) => String(p ?? '').trim()).filter(Boolean).join(sep)
}

/** Valor ou traço. */
export function ou(v: string | null | undefined): string {
  const s = String(v ?? '').trim()
  return s || TRACO
}
