/**
 * Datas de calendário (AAAA-MM-DD) no fuso de Brasília, o mesmo que a API usa.
 *
 * `new Date().toISOString().slice(0, 10)` devolve o dia em UTC: das 21h à meia-noite já é
 * amanhã. Use `hojeLocal()` nos valores padrão de formulário e nas comparações de vencimento.
 */

const FUSO = 'America/Sao_Paulo';

/** Dia de Brasília de um instante; sem argumento, hoje. */
export function hojeLocal(agora = new Date()): string {
  return agora.toLocaleDateString('sv-SE', { timeZone: FUSO });
}

/** Soma dias de calendário a uma data AAAA-MM-DD. */
export function somarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Primeiro dia do mês da data; `meses` desloca (-1 = mês anterior). */
export function inicioDoMes(dia: string, meses = 0): string {
  const [ano, mes] = dia.split('-').map(Number);
  return new Date(Date.UTC(ano, mes - 1 + meses, 1)).toISOString().slice(0, 10);
}

/**
 * Dia (AAAA-MM-DD) de um valor vindo da API. Data pura fica como está; instante com fuso
 * ("…Z", "…-03:00") ou no formato do SQLite ("AAAA-MM-DD hh:mm:ss", em UTC) vira o dia de Brasília.
 */
export function diaDe(valor: string): string {
  const sqlite = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(valor);
  const comFuso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(valor);
  if (!sqlite && !comFuso) return valor.slice(0, 10);
  const d = new Date(sqlite ? `${valor.replace(' ', 'T')}Z` : valor);
  return isNaN(d.getTime()) ? valor.slice(0, 10) : hojeLocal(d);
}
