import api from './api';

export type TipoDevolucao = 'compra' | 'venda';

/** Para que a empresa comprou o item — o CFOP da devolução espelha isso (o CFOP de entrada). */
export type FinalidadeCompra = 'revenda' | 'industrializacao' | 'uso_consumo' | 'ativo';

export const FINALIDADES_COMPRA: { value: FinalidadeCompra; label: string }[] = [
  { value: 'revenda', label: 'Revenda (comercialização)' },
  { value: 'industrializacao', label: 'Industrialização' },
  { value: 'uso_consumo', label: 'Uso e consumo da empresa' },
  { value: 'ativo', label: 'Ativo imobilizado' },
];

export interface OpcaoCfop {
  cfop: string;
  rotulo: string;
  descricao: string;
  /** CFOP de operação com mercadoria sujeita a ST (x410–x413). */
  st: boolean;
}

/** Opções que combinam com o item: com ST na origem só as com ST; sem ST só as sem ST (se houver). */
export function opcoesDoItem(opcoes: OpcaoCfop[], comSt: boolean): OpcaoCfop[] {
  const f = opcoes.filter((o) => o.st === comSt);
  return f.length ? f : opcoes;
}

export interface ItemSaldoDevolucao {
  nItem: number;
  descricao: string;
  unidade: string;
  quantidade: number;
  valorUnitario: number;
  jaDevolvido: number;
  saldo: number;
  cfopSugerido: string;
  /** A nota de origem tinha ICMS-ST nesse item. */
  comSt: boolean;
  /** Compra: CFOP da devolução para cada finalidade. */
  cfops?: Record<FinalidadeCompra, string>;
  produtoId: string | null;
}

export interface SaldoDevolucao {
  tipo: TipoDevolucao;
  origem: { chave: string; numero: string; serie: string; dataEmissao: string; destinatario: string | null };
  itens: ItemSaldoDevolucao[];
  /** CFOPs válidos para esta devolução (destino e regra do MEI já aplicados). */
  opcoesCfop: OpcaoCfop[];
  finalidadeSugerida?: FinalidadeCompra;
  mei?: boolean;
  devolucoes: { id: string; numero: number; serie: string; status: string; valor_total: number; created_at: string }[];
}

const BASE = '/tenant/faturamento';

/** Nota de origem com o saldo devolvível por item (compra: id da entrada; venda: id da NF-e). */
export async function saldoDevolucao(tipo: TipoDevolucao, origemId: string): Promise<SaldoDevolucao> {
  const res = await api.get(`${BASE}/devolucoes/${tipo}/${origemId}`);
  return res.data as SaldoDevolucao;
}

/** Cria a NF-e de devolução em rascunho; o ciclo segue na tela da NF-e (gerar XML → transmitir). */
export async function criarDevolucao(payload: {
  tipo: TipoDevolucao;
  origemId: string;
  itens: { nItem: number; quantidade: number; cfop?: string }[];
  finalidade?: FinalidadeCompra;
  motivo?: string;
}): Promise<{ id: string; numero: number }> {
  const res = await api.post(`${BASE}/devolucoes`, payload);
  return res.data as { id: string; numero: number };
}

export interface ResumoDevolucoes {
  devolucoes: {
    id: string;
    numero: number | null;
    serie: string | null;
    status: string;
    valor_total: number;
    created_at: string;
    data_autorizacao: string | null;
    chave_acesso: string | null;
    itens: number;
  }[];
  itens: { nItem: number; descricao: string; unidade: string; quantidade: number; devolvido: number; emAndamento: number; saldo: number }[];
}

/** Devoluções já feitas a partir da nota e o saldo por item (aba "Devoluções"). */
export async function resumoDevolucoes(tipo: TipoDevolucao, origemId: string): Promise<ResumoDevolucoes> {
  const res = await api.get(`${BASE}/devolucoes/${tipo}/${origemId}/resumo`);
  return res.data as ResumoDevolucoes;
}
