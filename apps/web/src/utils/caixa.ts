import { hojeLocal, somarDias } from './dataLocal';

/** Um dia da projeção, como a API devolve: só dias com movimento. */
export interface DiaFluxo {
  dia: string;
  entradas: number;
  saidas: number;
  saldo_acumulado: number;
}

export interface FluxoCaixa {
  saldo_inicial: number;
  dias: number;
  serie: DiaFluxo[];
}

/** Um dia da projeção já preenchida (sem buracos no calendário). */
export interface DiaCaixa {
  dia: string;
  entradas: number;
  saidas: number;
  saldo: number;
}

const comoData = (dia: string) => new Date(`${dia.slice(0, 10)}T12:00:00Z`);

export const diaCurto = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

export const diaLongo = (dia: string) =>
  comoData(dia).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** "Hoje", "Amanhã" ou "Sáb, 02/01". */
export function diaRelativo(dia: string, hoje = hojeLocal()): string {
  const d = dia.slice(0, 10);
  if (d === hoje) return 'Hoje';
  if (d === somarDias(hoje, 1)) return 'Amanhã';
  const semana = comoData(d).toLocaleDateString('pt-BR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '');
  return `${semana[0].toUpperCase()}${semana.slice(1)}, ${diaCurto(d)}`;
}

/** Preenche os dias sem movimento repetindo o saldo, de hoje até o fim do período. */
export function preencherDias(fluxo: FluxoCaixa, hoje = hojeLocal()): DiaCaixa[] {
  const porDia = new Map(fluxo.serie.map(d => [d.dia.slice(0, 10), d]));
  const ultimo = [...porDia.keys()].sort().pop();
  const fim = [somarDias(hoje, fluxo.dias), ultimo ?? ''].sort().pop()!;
  const out: DiaCaixa[] = [];
  let saldo = fluxo.saldo_inicial;
  for (let dia = hoje; dia <= fim; dia = somarDias(dia, 1)) {
    const d = porDia.get(dia);
    if (d) saldo = d.saldo_acumulado;
    out.push({ dia, entradas: d?.entradas ?? 0, saidas: d?.saidas ?? 0, saldo });
  }
  return out;
}

export function resumirCaixa(dias: DiaCaixa[]) {
  const menor = dias.reduce((m, d) => (d.saldo < m.saldo ? d : m), dias[0]);
  return {
    entradas: dias.reduce((s, d) => s + d.entradas, 0),
    saidas: dias.reduce((s, d) => s + d.saidas, 0),
    final: dias[dias.length - 1]?.saldo ?? 0,
    menor,
    primeiroNegativo: dias.find(d => d.saldo < 0) ?? null,
  };
}
