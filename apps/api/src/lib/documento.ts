/**
 * Documentos de identificação e chaves de acesso — preparados para o CNPJ alfanumérico.
 *
 * Regras oficiais (Receita Federal, IN RFB 2.229/2024; NT Conjunta DF-e 2025.001):
 *  - CNPJ: 14 posições. As 12 primeiras (raiz + ordem) podem ter 0–9 e A–Z (maiúsculas);
 *    as 2 últimas (DV) são numéricas. Primeiros CNPJ alfanuméricos a partir de julho/2026;
 *    os CNPJ numéricos existentes não mudam.
 *  - DV: módulo 11 com pesos 2–9 da direita para a esquerda, trocando cada caractere
 *    pelo código ASCII − 48 (0→0 … 9→9, A→17, B→18 …). Resto 0 ou 1 → DV 0.
 *    Para CNPJ só numérico o resultado é idêntico ao cálculo antigo.
 *  - Chave de acesso de DF-e (NF-e, NFC-e, CT-e…): 44 posições, letras só nas 12 primeiras
 *    posições do CNPJ: [0-9]{6}[A-Z0-9]{12}[0-9]{26}; DV pela mesma regra ASCII − 48.
 *  - NFS-e Nacional (NT 009, leiaute 1.02): chave de 50 posições; só a inscrição federal e o
 *    código aleatório (4 posições) podem conter letras. O leiaute 1.01 não aceita CNPJ alfanumérico.
 *
 * Nunca use `onlyDigits` em CNPJ ou chave de acesso: ele apaga as letras.
 */

const CNPJ_RE = /^[0-9A-Z]{12}[0-9]{2}$/
const CHAVE_DFE_RE = /^[0-9]{6}[0-9A-Z]{12}[0-9]{26}$/
/**
 * TSChaveNFSe do leiaute 1.02 (NT 009): cMun(7)+ambGer(1)+tpInsc(1) numéricos, inscrição(14) alfanumérica,
 * nNFSe(13)+AAMM(4)+série(5) numéricos, código aleatório(4) alfanumérico, DV(1). Aceita também a chave antiga (só dígitos).
 */
const CHAVE_NFSE_RE = /^[0-9]{9}[0-9A-Z]{14}[0-9]{22}[0-9A-Z]{4}[0-9]$/

/** Mantém só 0–9 e A–Z (maiúsculas); remove pontuação, espaços e qualquer outro caractere. */
export function soAlfanumerico(raw: string | null | undefined): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
}

/** Valor de um caractere no módulo 11 dos DF-e: código ASCII − 48. */
function valorAscii(ch: string): number {
  return ch.charCodeAt(0) - 48
}

/** Módulo 11 com pesos 2..pesoMax (da direita para a esquerda), caracteres convertidos por ASCII − 48. */
export function dvModulo11Ascii(base: string, pesoMax = 9): number {
  let peso = 2
  let soma = 0
  for (let i = base.length - 1; i >= 0; i--) {
    soma += valorAscii(base[i]!) * peso
    peso = peso === pesoMax ? 2 : peso + 1
  }
  const resto = soma % 11
  return resto < 2 ? 0 : 11 - resto
}

// ─── CNPJ ──────────────────────────────────────────────────────────────────────

/** CNPJ normalizado (14 posições, maiúsculas, sem máscara). Numérico curto recebe zeros à esquerda. */
export function normalizarCnpj(raw: string | null | undefined): string {
  const s = soAlfanumerico(raw)
  return /^[0-9]+$/.test(s) && s.length > 0 && s.length < 14 ? s.padStart(14, '0') : s
}

export function calcularDvCnpj(base12: string): string {
  const b = soAlfanumerico(base12)
  if (!/^[0-9A-Z]{12}$/.test(b)) throw new Error('Base do CNPJ deve ter 12 posições alfanuméricas.')
  const dv1 = dvModulo11Ascii(b)
  const dv2 = dvModulo11Ascii(b + dv1)
  return `${dv1}${dv2}`
}

export function cnpjValido(raw: string | null | undefined): boolean {
  const c = normalizarCnpj(raw)
  if (!CNPJ_RE.test(c)) return false
  if (/^(.)\1{13}$/.test(c)) return false
  return calcularDvCnpj(c.slice(0, 12)) === c.slice(12)
}

/** Máscara oficial (igual para numérico e alfanumérico): AA.AAA.AAA/AAAA-DV. */
export function formatarCnpj(raw: string | null | undefined): string {
  const c = normalizarCnpj(raw)
  if (c.length !== 14) return c
  return `${c.slice(0, 2)}.${c.slice(2, 5)}.${c.slice(5, 8)}/${c.slice(8, 12)}-${c.slice(12)}`
}

// ─── CPF e documento genérico ──────────────────────────────────────────────────

export function normalizarCpf(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '')
}

export function cpfValido(raw: string | null | undefined): boolean {
  const c = normalizarCpf(raw)
  if (!/^\d{11}$/.test(c) || /^(\d)\1{10}$/.test(c)) return false
  const dv = (n: number) => {
    let soma = 0
    for (let i = 0; i < n; i++) soma += Number(c[i]) * (n + 1 - i)
    const r = (soma * 10) % 11
    return r === 10 ? 0 : r
  }
  return dv(9) === Number(c[9]) && dv(10) === Number(c[10])
}

export type TipoDocumento = 'CPF' | 'CNPJ'

/** CPF ou CNPJ sem máscara (maiúsculas, letras preservadas). Não valida DV. */
export function normalizarDocumento(raw: string | null | undefined): string {
  return soAlfanumerico(raw)
}

export function tipoDocumento(raw: string | null | undefined): TipoDocumento | null {
  const s = normalizarDocumento(raw)
  if (/^\d{11}$/.test(s)) return 'CPF'
  if (CNPJ_RE.test(s)) return 'CNPJ'
  return null
}

export function documentoValido(raw: string | null | undefined): boolean {
  const t = tipoDocumento(raw)
  if (t === 'CPF') return cpfValido(raw)
  if (t === 'CNPJ') return cnpjValido(raw)
  return false
}

// ─── Chaves de acesso ──────────────────────────────────────────────────────────

/** Chave de acesso normalizada: maiúsculas, sem espaços/pontuação, sem prefixo "NFe"/"NFS"/"CTe". */
export function normalizarChave(raw: string | null | undefined): string {
  return soAlfanumerico(String(raw ?? '').replace(/^\s*(NFe|NFS|CTe|MDFe)/i, ''))
}

export function chaveDfeFormatoValido(raw: string | null | undefined): boolean {
  return CHAVE_DFE_RE.test(normalizarChave(raw))
}

/** Chave NF-e/NFC-e/CT-e (44) com formato e DV válidos. */
export function chaveDfeValida(raw: string | null | undefined): boolean {
  const c = normalizarChave(raw)
  return CHAVE_DFE_RE.test(c) && String(dvModulo11Ascii(c.slice(0, 43))) === c[43]
}

export function chaveNfseFormatoValido(raw: string | null | undefined): boolean {
  return CHAVE_NFSE_RE.test(normalizarChave(raw))
}

/** CNPJ (ou CPF, completado com zeros) do emitente gravado na chave de 44 posições. */
export function cnpjDaChaveDfe(raw: string | null | undefined): string | null {
  const c = normalizarChave(raw)
  return CHAVE_DFE_RE.test(c) ? c.slice(6, 20) : null
}

/** Inscrição federal do emitente na chave da NFS-e: posições 10–23 (tpInsc na 9ª: 1 = CPF, 2 = CNPJ). */
export function inscricaoDaChaveNfse(raw: string | null | undefined): { tipo: TipoDocumento; numero: string } | null {
  const c = normalizarChave(raw)
  if (!CHAVE_NFSE_RE.test(c)) return null
  const ins = c.slice(9, 23)
  if (c[8] === '2') return { tipo: 'CNPJ', numero: ins }
  if (c[8] === '1') return { tipo: 'CPF', numero: ins.slice(3) }
  return null
}

// ─── GTIN (código de barras GS1) ───────────────────────────────────────────────

/** GTIN sem espaços/pontuação (só dígitos). */
export function normalizarGtin(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\D/g, '')
}

/**
 * GTIN-8, 12, 13 ou 14 com dígito verificador GS1 (módulo 10, pesos 3 e 1 da direita para a esquerda).
 * A NF-e aceita cEAN = GTIN válido ou "SEM GTIN" (NT 2021.003).
 */
export function gtinValido(raw: string | null | undefined): boolean {
  const g = normalizarGtin(raw)
  if (![8, 12, 13, 14].includes(g.length) || /^0+$/.test(g)) return false
  let soma = 0
  for (let i = g.length - 2, peso = 3; i >= 0; i--, peso = peso === 3 ? 1 : 3) soma += Number(g[i]) * peso
  return (10 - (soma % 10)) % 10 === Number(g[g.length - 1])
}
