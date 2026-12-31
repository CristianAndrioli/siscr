import api from '../api';

export interface Servico {
  id: string;
  codigo: string;
  sku?: string;
  descricao: string;
  unidade: string;
  preco: number;
  c_trib_nac?: string | null;
  c_trib_mun?: string | null;
  nbs?: string | null;
  aliquota_iss?: number | null;
  iss_retido?: number | null;
  ibs_cbs_cst?: string | null;
  c_class_trib?: string | null;
  ativo: number;
}

export interface ServicoForm {
  sku?: string;
  descricao: string;
  unidade: string;
  preco: number;
  /** Fiscal (NFS-e): vazio = não informado. */
  cTribNac?: string;
  cTribMun?: string;
  nbs?: string;
  aliquotaIss?: string;
  issRetido?: boolean;
  ibsCbsCst?: string;
  cClassTrib?: string;
  ativo: boolean;
}

/** Campos de texto vazios viram null (limpa no servidor); alíquota com vírgula vira número. */
function payload(d: Partial<ServicoForm>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...d };
  for (const k of ['cTribNac', 'cTribMun', 'nbs', 'ibsCbsCst', 'cClassTrib'] as const) if (k in d) out[k] = String(d[k] ?? '').trim() || null;
  if ('aliquotaIss' in d) {
    const t = String(d.aliquotaIss ?? '').trim().replace(',', '.');
    out.aliquotaIss = t ? Number(t) : null;
  }
  if ('issRetido' in d) out.issRetido = d.issRetido ? 1 : 0;
  return out;
}

export type ServicosListResult = {
  servicos: Servico[];
  total: number;
  page: number;
  limit: number;
};

export const servicosService = {
  list: async (params: { search?: string; page?: number; limit?: number } = {}): Promise<ServicosListResult> => {
    const query: Record<string, unknown> = {};
    if (params.search) query.busca = params.search;
    if (params.page !== undefined) query.page = params.page;
    if (params.limit !== undefined) query.limit = params.limit;
    const response = await api.get('/tenant/cadastros/servicos', { params: query });
    const d = response.data;
    return {
      servicos: d.servicos ?? [],
      total: Number(d.total ?? 0),
      page: Number(d.page ?? 0),
      limit: Number(d.limit ?? 10),
    };
  },

  get: async (id: string): Promise<Servico> => {
    const response = await api.get(`/tenant/cadastros/servicos/${id}`);
    return response.data;
  },

  create: async (dados: ServicoForm): Promise<{ id: string }> => {
    const response = await api.post('/tenant/cadastros/servicos', payload(dados));
    return response.data;
  },

  update: async (id: string, dados: Partial<ServicoForm>): Promise<void> => {
    await api.put(`/tenant/cadastros/servicos/${id}`, payload(dados));
  },

  delete: async (id: string): Promise<void> => {
    await api.delete(`/tenant/cadastros/servicos/${id}`);
  },
};
