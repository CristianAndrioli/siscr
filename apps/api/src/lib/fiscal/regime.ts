/**
 * Regime tributário da empresa e o que ele implica nos documentos fiscais.
 *
 * O CRT da NF-e (1 Simples, 2 Simples com excesso de sublimite, 3 regime normal, 4 MEI) é derivado
 * do regime — assim não existe empresa "Lucro Real com CRT 1". O CRT 3 não separa Presumido de Real,
 * mas o PIS/COFINS separa (cumulativo × não cumulativo), por isso o regime é guardado à parte.
 */

export const REGIMES_TRIBUTARIOS = ['simples_nacional', 'simples_excesso', 'mei', 'lucro_presumido', 'lucro_real'] as const
export type RegimeTributario = (typeof REGIMES_TRIBUTARIOS)[number]

export const ROTULO_REGIME: Record<RegimeTributario, string> = {
  simples_nacional: 'Simples Nacional',
  simples_excesso: 'Simples Nacional — excesso de sublimite de receita',
  mei: 'MEI (Microempreendedor Individual)',
  lucro_presumido: 'Lucro Presumido',
  lucro_real: 'Lucro Real',
}

export function ehRegime(v: unknown): v is RegimeTributario {
  return typeof v === 'string' && (REGIMES_TRIBUTARIOS as readonly string[]).includes(v)
}

export function crtDoRegime(r: RegimeTributario): '1' | '2' | '3' | '4' {
  if (r === 'simples_nacional') return '1'
  if (r === 'simples_excesso') return '2'
  if (r === 'mei') return '4'
  return '3'
}

/** Regime implícito no CRT; o CRT 3 não diz se é Presumido ou Real (null). */
export function regimeDoCrt(crt: string | null | undefined): RegimeTributario | null {
  const c = String(crt ?? '').trim()
  if (c === '1') return 'simples_nacional'
  if (c === '2') return 'simples_excesso'
  if (c === '4') return 'mei'
  return null
}

export function regimeUsaCsosn(r: RegimeTributario | null, crt?: string | null): boolean {
  if (r) return r === 'simples_nacional' || r === 'simples_excesso' || r === 'mei'
  return crt === '1' || crt === '2' || crt === '4'
}

/**
 * PIS/COFINS padrão de um produto novo, conforme o regime (o contador pode ajustar no cadastro):
 *  - Simples/MEI: CST 49, sem alíquota — o Simples não destaca PIS/COFINS na nota (recolhe no DAS).
 *  - Lucro Presumido: CST 01, cumulativo (0,65% / 3%).
 *  - Lucro Real: CST 01, não cumulativo (1,65% / 7,6%).
 */
export function pisCofinsPadrao(r: RegimeTributario | null, crt?: string | null) {
  if (regimeUsaCsosn(r, crt)) return { cst: '49', pis: null, cofins: null } as const
  if (r === 'lucro_real') return { cst: '01', pis: 1.65, cofins: 7.6 } as const
  if (r === 'lucro_presumido') return { cst: '01', pis: 0.65, cofins: 3 } as const
  return { cst: '01', pis: null, cofins: null } as const
}

/**
 * Concilia regime e CRT de um cadastro/alteração de empresa:
 *  - veio o regime → o CRT é derivado dele;
 *  - veio só o CRT 1/2/4 → o regime é derivado; CRT 3 sem regime mantém o regime atual se ele for
 *    de regime normal, senão limpa (fica "regime normal, Presumido ou Real a informar").
 */
export function conciliarRegimeCrt(
  dados: { regimeTributario?: RegimeTributario | null; crt?: string | null },
  regimeAtual: string | null = null,
): { regimeTributario?: RegimeTributario | null; crt?: string } {
  if (dados.regimeTributario) return { regimeTributario: dados.regimeTributario, crt: crtDoRegime(dados.regimeTributario) }
  if (dados.crt) {
    const r = regimeDoCrt(dados.crt)
    if (r) return { regimeTributario: r, crt: dados.crt }
    const manter = regimeAtual === 'lucro_presumido' || regimeAtual === 'lucro_real' ? regimeAtual : null
    return { regimeTributario: manter, crt: '3' }
  }
  return {}
}
