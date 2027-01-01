/**
 * Utilitários de formatação (BR).
 *
 * Fonte canônica
 * -----------------------------------------------------------------
 * Este arquivo é a ÚNICA fonte de formatação pt-BR no frontend.
 * O arquivo `utils/format.ts` existia historicamente com as mesmas
 * funções sob nomes diferentes (`fmtBRL`, `fmtDate`); hoje ele apenas
 * reexporta daqui para manter compatibilidade retroativa — código
 * novo deve importar daqui direto (ou via barrel `utils/index`).
 *
 * Convenções
 * -----------------------------------------------------------------
 * - `formatCurrency(v)` → "R$ 1.234,56" (2 casas). `null/undefined` → "R$ 0,00".
 * - `fmtBRL(v)` (alias tolerante) → idem, mas "R$ 0,00" para `null`; usado
 *   extensivamente nas páginas de faturamento/financeiro.
 * - `formatDate(v)` → usa `Date` nativo; aceita `Date|string|null`.
 *   Para datas ISO YYYY-MM-DD já puras, `fmtDateISO` é preferível
 *   pois evita o bug de fuso horário do `new Date('2025-01-15')`
 *   (que interpreta como UTC 00:00 e exibe 14/01 em fusos -03:00).
 * - `fmtDateISO(v)` → data pura por slicing; instante (`created_at`) no dia de
 *   Brasília. Retorna `—` para null.
 * - Funções de máscara (`formatCPF`, `formatCNPJ`, `formatCEP`,
 *   `formatPhone`) suportam digitação incremental para uso em
 *   `onChange` de inputs.
 */

import { diaDe } from './dataLocal';

// ─── Moeda ─────────────────────────────────────────────────────────

const BRL = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/**
 * Formata valor como moeda BRL (R$ 1.234,56).
 *
 * Aceita número, string numérica ou `null/undefined`. Strings não
 * parseáveis viram zero. Retorno sempre tem 2 casas decimais.
 */
export function formatCurrency(value: number | string | null | undefined): string {
  if (value == null || value === '') return 'R$ 0,00';
  const numValue = typeof value === 'string' ? parseFloat(value) : value;
  return BRL.format(isNaN(numValue) ? 0 : numValue);
}

/**
 * Alias curto histórico de `formatCurrency`, mantido para não quebrar
 * as páginas existentes. Preferir `formatCurrency` em código novo.
 *
 * Aceita também `string` para lidar com valores retornados pelo D1/SQLite
 * como texto (ex.: resultado de funções de agregação como SUM).
 */
export function fmtBRL(v: number | string | null | undefined): string {
  if (v == null || v === '') return 'R$ 0,00';
  const num = typeof v === 'string' ? parseFloat(v) : v;
  return BRL.format(isNaN(num) ? 0 : num);
}

// ─── Data / Hora ───────────────────────────────────────────────────

/**
 * Formata ISO "YYYY-MM-DD" (ou string ISO completa) para "dd/mm/aaaa".
 *
 * Data pura é fatiada como texto, imune a drift de fuso horário. Instante em
 * UTC (`created_at`) sai no dia de Brasília: às 22h o corte direto da string
 * mostraria o dia seguinte.
 * Retorna `"—"` para `null/undefined/empty` (placeholder visual).
 */
export function fmtDateISO(s?: string | null): string {
  if (!s) return '—';
  const [y, m, d] = diaDe(s).split('-');
  if (!y || !m || !d) return '—';
  return `${d}/${m}/${y}`;
}

/**
 * Alias histórico de `fmtDateISO` usado em páginas de faturamento/
 * financeiro. Preferir `fmtDateISO` em código novo por ser o nome
 * que descreve o comportamento real (slicing ISO, sem fuso).
 */
export const fmtDate = fmtDateISO;

/**
 * Formata data usando Date nativo (toLocaleDateString 'pt-BR').
 *
 * Aceita `Date | string | null`. Retorna string vazia para `null`
 * (comportamento diferente de `fmtDateISO`, que retorna "—").
 *
 * ATENÇÃO: ao passar uma string ISO "YYYY-MM-DD" pura, o `Date`
 * nativo interpreta como UTC 00:00, podendo exibir o dia anterior
 * em fusos ocidentais. Para datas puras, preferir `fmtDateISO`.
 */
export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return '';
  const d = new Date(date);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR');
}

/**
 * Formata datetime (dd/mm/aaaa HH:mm:ss) via `toLocaleString('pt-BR')`.
 */
export function formatDateTime(datetime: string | Date | null | undefined): string {
  if (!datetime) return '';
  const d = new Date(datetime);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('pt-BR');
}

// ─── Documentos ────────────────────────────────────────────────────

/**
 * Formata CPF (000.000.000-00). Suporta digitação incremental —
 * pode ser chamado em `onChange` de input.
 */
export function formatCPF(cpf: string | null | undefined): string {
  if (!cpf) return '';
  const d = cpf.replace(/\D/g, '').slice(0, 11);
  if (d.length === 0) return '';
  if (d.length <= 3) return d;
  if (d.length <= 6) return d.replace(/(\d{3})(\d+)/, '$1.$2');
  if (d.length <= 9) return d.replace(/(\d{3})(\d{3})(\d+)/, '$1.$2.$3');
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d+)/, '$1.$2.$3-$4');
}

/**
 * Limpa o que foi digitado num campo de CNPJ: maiúsculas, só 0–9/A–Z, no máximo 14
 * posições, letras só nas 12 primeiras (os 2 DVs são sempre numéricos).
 */
export function cleanCNPJ(value: string | null | undefined): string {
  const s = String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  const raiz = s.slice(0, 12);
  const dv = s.slice(12).replace(/\D/g, '').slice(0, 2);
  return raiz + dv;
}

/**
 * Formata CNPJ (00.000.000/0000-00), numérico ou alfanumérico (12.ABC.345/01DE-35).
 * Suporta digitação incremental.
 */
export function formatCNPJ(cnpj: string | null | undefined): string {
  if (!cnpj) return '';
  const d = cleanCNPJ(cnpj);
  if (d.length === 0) return '';
  const partes = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 8), d.slice(8, 12), d.slice(12, 14)];
  let out = partes[0]!;
  if (partes[1]) out += '.' + partes[1];
  if (partes[2]) out += '.' + partes[2];
  if (partes[3]) out += '/' + partes[3];
  if (partes[4]) out += '-' + partes[4];
  return out;
}

/**
 * Decide CPF vs CNPJ: com letra ou mais de 11 posições → CNPJ; senão CPF.
 * Útil em campos genéricos tipo "Documento".
 */
export function formatCPFCNPJ(value: string | null | undefined): string {
  if (!value) return '';
  const cleaned = String(value).toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (cleaned.length === 0) return '';
  return cleaned.length <= 11 && !/[A-Z]/.test(cleaned) ? formatCPF(cleaned) : formatCNPJ(cleaned);
}

// ─── Endereço / contato ────────────────────────────────────────────

/**
 * Formata CEP (00000-000). Suporta digitação incremental.
 */
export function formatCEP(cep: string | null | undefined): string {
  if (!cep) return '';
  const cleaned = String(cep).replace(/\D/g, '');
  if (cleaned.length === 0) return '';
  if (cleaned.length <= 5) return cleaned;
  return cleaned.replace(/(\d{5})(\d+)/, '$1-$2');
}

/**
 * Formata telefone brasileiro: (XX) XXXX-XXXX ou (XX) XXXXX-XXXX (celular).
 * Suporta digitação incremental.
 */
export function formatPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const cleaned = String(phone).replace(/\D/g, '');
  if (cleaned.length === 0) return '';
  if (cleaned.length <= 2) return `(${cleaned}`;
  if (cleaned.length <= 6) return cleaned.replace(/(\d{2})(\d+)/, '($1) $2');
  if (cleaned.length <= 10) return cleaned.replace(/(\d{2})(\d{4})(\d+)/, '($1) $2-$3');
  // 11 dígitos (celular com 9)
  return cleaned.replace(/(\d{2})(\d{5})(\d+)/, '($1) $2-$3');
}

/** "1 nota", "3 notas". Sem o plural informado, só acrescenta "s". */
export function plural(n: number, um: string, varios = `${um}s`): string {
  return `${n.toLocaleString('pt-BR')} ${n === 1 ? um : varios}`;
}
