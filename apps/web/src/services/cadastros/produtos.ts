import api from '../api';

export interface Produto {
  id: string;
  codigo: string;
  sku?: string;
  descricao: string;
  unidade: string;
  preco_venda: number;
  preco_custo?: number;
  ncm?: string;
  origem?: number | null;
  cest?: string | null;
  icms_cst?: string | null;
  icms_csosn?: string | null;
  pis_cst?: string | null;
  cofins_cst?: string | null;
  gtin?: string | null;
  gtin_tributavel?: string | null;
  unidade_tributavel?: string | null;
  fator_tributavel?: number | null;
  peso_liquido?: number | null;
  peso_bruto?: number | null;
  c_benef?: string | null;
  icms_aliquota?: number | null;
  pis_aliquota?: number | null;
  cofins_aliquota?: number | null;
  ibs_cbs_cst?: string | null;
  c_class_trib?: string | null;
  ativo: number;
}

export interface ProdutoForm {
  sku?: string;
  descricao: string;
  unidade: string;
  precoVenda: number;
  precoCusto?: number;
  ncm?: string;
  origem?: number;
  cest?: string;
  icmsCst?: string;
  icmsCsosn?: string;
  pisCst?: string;
  cofinsCst?: string;
  /** Campos fiscais da NF-e: texto do formulário; vazio = não informado. */
  gtin?: string;
  gtinTributavel?: string;
  unidadeTributavel?: string;
  cBenef?: string;
  fatorTributavel?: string;
  pesoLiquido?: string;
  pesoBruto?: string;
  icmsAliquota?: string;
  pisAliquota?: string;
  cofinsAliquota?: string;
  /** IBS/CBS (LC 214/2025): CST e cClassTrib da tabela oficial. */
  ibsCbsCst?: string;
  cClassTrib?: string;
  ativo: boolean;
}

const CAMPOS_FISCAIS_TEXTO = ['gtin', 'gtinTributavel', 'unidadeTributavel', 'cBenef', 'ibsCbsCst', 'cClassTrib'] as const;
const CAMPOS_FISCAIS_NUMERO = ['fatorTributavel', 'pesoLiquido', 'pesoBruto', 'icmsAliquota', 'pisAliquota', 'cofinsAliquota'] as const;

/** Número digitado (aceita vírgula) → number; vazio → null (limpa o campo no servidor). */
export function numeroDoCampo(v: string | undefined): number | null {
  const bruto = String(v ?? '').trim();
  // Com vírgula, o ponto é separador de milhar (1.234,5); sem vírgula, o ponto é decimal (1.25).
  const t = bruto.includes(',') ? bruto.replace(/\./g, '').replace(',', '.') : bruto;
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function payload(dados: Partial<ProdutoForm>): Record<string, unknown> {
  const out: Record<string, unknown> = sanitize({ ...dados });
  for (const k of CAMPOS_FISCAIS_TEXTO) if (k in dados) out[k] = String(dados[k] ?? '').trim() || null;
  for (const k of CAMPOS_FISCAIS_NUMERO) if (k in dados) out[k] = numeroDoCampo(dados[k]);
  return out;
}

function sanitize(dados: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== ''));
}

export type ProdutosListResult = {
  produtos: Produto[];
  total: number;
  page: number;
  limit: number;
};

export const produtosService = {
  list: async (params: { search?: string; page?: number; limit?: number } = {}): Promise<ProdutosListResult> => {
    const query: Record<string, unknown> = {};
    if (params.search) query.busca = params.search;
    if (params.page !== undefined) query.page = params.page;
    if (params.limit !== undefined) query.limit = params.limit;
    const response = await api.get('/tenant/cadastros/produtos', { params: query });
    const d = response.data;
    return {
      produtos: d.produtos ?? [],
      total: Number(d.total ?? 0),
      page: Number(d.page ?? 0),
      limit: Number(d.limit ?? 10),
    };
  },

  get: async (id: string): Promise<Produto> => {
    const response = await api.get(`/tenant/cadastros/produtos/${id}`);
    return response.data;
  },

  create: async (dados: ProdutoForm): Promise<{ id: string }> => {
    const response = await api.post('/tenant/cadastros/produtos', payload(dados));
    return response.data;
  },

  update: async (id: string, dados: Partial<ProdutoForm>): Promise<void> => {
    await api.put(`/tenant/cadastros/produtos/${id}`, payload(dados));
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/tenant/cadastros/produtos/${id}`);
  },
};
