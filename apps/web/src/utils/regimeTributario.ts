/**
 * Regime tributário da empresa (mesma regra da API em lib/fiscal/regime.ts).
 * O CRT da NF-e é derivado do regime; o cadastro de produto mostra só os campos do regime.
 */

export type RegimeTributario = 'simples_nacional' | 'simples_excesso' | 'mei' | 'lucro_presumido' | 'lucro_real';

export const REGIMES: { value: RegimeTributario; label: string; crt: '1' | '2' | '3' | '4' }[] = [
  { value: 'simples_nacional', label: 'Simples Nacional', crt: '1' },
  { value: 'simples_excesso', label: 'Simples Nacional — excesso de sublimite de receita', crt: '2' },
  { value: 'mei', label: 'MEI (Microempreendedor Individual)', crt: '4' },
  { value: 'lucro_presumido', label: 'Lucro Presumido', crt: '3' },
  { value: 'lucro_real', label: 'Lucro Real', crt: '3' },
];

export function crtDoRegime(r: string | null | undefined): string | null {
  return REGIMES.find((x) => x.value === r)?.crt ?? null;
}

/** Regime implícito no CRT (CRT 3 não diz se é Presumido ou Real → ''). */
export function regimeDoCrt(crt: string | null | undefined): RegimeTributario | '' {
  if (crt === '1') return 'simples_nacional';
  if (crt === '2') return 'simples_excesso';
  if (crt === '4') return 'mei';
  return '';
}

export function rotuloRegime(r: string | null | undefined, crt?: string | null): string {
  const x = REGIMES.find((y) => y.value === r);
  if (x) return x.label;
  return crt === '3' ? 'Regime normal (Presumido ou Real não informado)' : 'Simples Nacional';
}

export function usaCsosn(r: string | null | undefined, crt?: string | null): boolean {
  if (r) return r === 'simples_nacional' || r === 'simples_excesso' || r === 'mei';
  return crt !== '3';
}

/** PIS/COFINS padrão de produto novo (o contador pode ajustar). */
export function pisCofinsPadrao(r: string | null | undefined, crt?: string | null): { cst: string; pis: string; cofins: string } {
  if (usaCsosn(r, crt)) return { cst: '49', pis: '', cofins: '' };
  if (r === 'lucro_real') return { cst: '01', pis: '1,65', cofins: '7,6' };
  if (r === 'lucro_presumido') return { cst: '01', pis: '0,65', cofins: '3' };
  return { cst: '01', pis: '', cofins: '' };
}

export type EmpresaRegime = { id: string; razao_social?: string; crt?: string | null; regime_tributario?: string | null };

/**
 * O que o cadastro de produto deve mostrar, dadas as empresas do ambiente (o produto vale para todas).
 * Sem empresa cadastrada, mostra tudo. Empresas de regimes diferentes → campos dos dois.
 */
export function camposPorRegime(empresas: EmpresaRegime[]) {
  if (!empresas.length) {
    return { csosn: true, cst: true, aliqPisCofins: true, rotulos: [] as string[], padrao: null as ReturnType<typeof pisCofinsPadrao> | null };
  }
  const simples = empresas.filter((e) => usaCsosn(e.regime_tributario, e.crt));
  const normal = empresas.filter((e) => !usaCsosn(e.regime_tributario, e.crt));
  const rotulos = [...new Set(empresas.map((e) => rotuloRegime(e.regime_tributario, e.crt)))];
  const padroes = [...new Set(empresas.map((e) => JSON.stringify(pisCofinsPadrao(e.regime_tributario, e.crt))))];
  return {
    csosn: simples.length > 0,
    cst: normal.length > 0,
    aliqPisCofins: normal.length > 0,
    rotulos,
    padrao: padroes.length === 1 ? (JSON.parse(padroes[0]!) as ReturnType<typeof pisCofinsPadrao>) : null,
  };
}
