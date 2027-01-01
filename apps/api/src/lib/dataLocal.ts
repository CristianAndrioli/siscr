/**
 * Datas de negócio (vencimento, emissão, "hoje", mês corrente) no fuso de Brasília.
 *
 * O Worker e o SQLite trabalham em UTC: das 21h à meia-noite de Brasília, `toISOString()` e
 * `date('now')` já devolvem o dia seguinte. Use estas funções sempre que a data significar um
 * dia do calendário. Instantes (`created_at`, `updated_at`) continuam gravados em UTC.
 */

/** Dia de Brasília (AAAA-MM-DD) de um instante; sem argumento, hoje. */
export function hojeBrasilia(d = new Date()): string {
  return d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10)
}

/** Soma dias de calendário a uma data AAAA-MM-DD. */
export function somarDias(dia: string, dias: number): string {
  const d = new Date(`${dia}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

/**
 * SQL com o dia de Brasília de uma coluna que guarda um instante em UTC (ex.: `created_at`).
 * Deslocamento fixo: o Brasil não tem horário de verão desde 2019.
 */
export function diaBrasiliaSql(coluna: string): string {
  return `date(${coluna}, '-3 hours')`
}
