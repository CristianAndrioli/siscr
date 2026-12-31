import { MUNICIPIOS_IBGE } from './dados/municipiosIbge'

/** Sigla da UF pelo código IBGE da UF (2 primeiros dígitos do código do município). */
export const UF_POR_CODIGO: Record<string, string> = {
  '11': 'RO', '12': 'AC', '13': 'AM', '14': 'RR', '15': 'PA', '16': 'AP', '17': 'TO',
  '21': 'MA', '22': 'PI', '23': 'CE', '24': 'RN', '25': 'PB', '26': 'PE', '27': 'AL', '28': 'SE', '29': 'BA',
  '31': 'MG', '32': 'ES', '33': 'RJ', '35': 'SP',
  '41': 'PR', '42': 'SC', '43': 'RS',
  '50': 'MS', '51': 'MT', '52': 'GO', '53': 'DF',
}

let indice: Map<string, string> | null = null

/** Nome e UF do município pelo código IBGE de 7 dígitos (null se não existir). */
export function municipioIbge(codigo: string | null | undefined): { nome: string; uf: string } | null {
  const cod = String(codigo ?? '').trim()
  if (!/^\d{7}$/.test(cod)) return null
  if (!indice) indice = new Map(MUNICIPIOS_IBGE.split('|').map((l) => [l.slice(0, 7), l.slice(7)]))
  const nome = indice.get(cod)
  return nome ? { nome, uf: UF_POR_CODIGO[cod.slice(0, 2)] ?? '' } : null
}
