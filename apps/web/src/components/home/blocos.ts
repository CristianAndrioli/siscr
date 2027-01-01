/** Blocos da página Início: o que existe, quem pode ver e quanto espaço ocupa. */
export type ChaveBloco =
  | 'caixa' | 'pendencias' | 'vencimentos' | 'contas'
  | 'faturamento' | 'estoque' | 'os' | 'recentes';

export interface Bloco {
  titulo: string;
  /** Módulos que o usuário precisa acessar (todos). */
  modulos: string[];
  /** Colunas de 12 em telas médias e largas. */
  medio: number;
  largo: number;
}

// Os números do painel vêm do endpoint financeiro, por isso vários blocos o exigem.
export const BLOCOS: Record<ChaveBloco, Bloco> = {
  caixa: { titulo: 'Caixa previsto', modulos: ['financeiro'], medio: 12, largo: 8 },
  pendencias: { titulo: 'Para resolver', modulos: [], medio: 12, largo: 4 },
  vencimentos: { titulo: 'Vencimentos em 7 dias', modulos: ['financeiro'], medio: 12, largo: 8 },
  contas: { titulo: 'Contas bancárias', modulos: ['financeiro'], medio: 6, largo: 4 },
  faturamento: { titulo: 'Faturamento', modulos: ['financeiro'], medio: 6, largo: 4 },
  estoque: { titulo: 'Estoque baixo', modulos: ['financeiro', 'estoque'], medio: 6, largo: 4 },
  os: { titulo: 'Ordens de serviço', modulos: ['financeiro', 'frota'], medio: 6, largo: 4 },
  recentes: { titulo: 'Telas recentes', modulos: [], medio: 12, largo: 12 },
};

export const TODOS_BLOCOS = Object.keys(BLOCOS) as ChaveBloco[];
export const ORDEM_PADRAO: ChaveBloco[] = ['caixa', 'pendencias', 'vencimentos', 'contas', 'faturamento', 'estoque', 'os'];

/**
 * Ordem salva pelo usuário. Layouts da home antiga (cartões "saldo", "receber"…)
 * não têm equivalente: nesse caso vale a ordem padrão.
 */
export function lerOrdem(salva: string[] | undefined): ChaveBloco[] {
  if (!salva || salva.some(k => !(k in BLOCOS))) return ORDEM_PADRAO;
  return salva as ChaveBloco[];
}

/** Larguras que fecham cada linha em 12 colunas, seja qual for a combinação de blocos. */
export function distribuir(larguras: number[]): number[] {
  const out = [...larguras];
  let linha: number[] = [];
  let soma = 0;
  const fechar = () => {
    for (let i = 0, sobra = 12 - soma; linha.length && sobra > 0; sobra--, i = (i + 1) % linha.length) out[linha[i]]++;
    linha = [];
    soma = 0;
  };
  larguras.forEach((l, i) => {
    if (soma + l > 12) fechar();
    linha.push(i);
    soma += l;
  });
  fechar();
  return out;
}
