import api from '../api';

/** Buscas fiscais do cadastro de produtos (tabelas oficiais na API: /tenant/cadastros/fiscal). */

export type CstIbsCbs = { cst: string; descricao: string; reducao: boolean; diferimento: boolean; monofasica: boolean };

export type ClassTrib = {
  cst: string;
  cClassTrib: string;
  nome: string;
  descricao: string;
  dispositivo: string;
  tipoAliquota: string;
  pRedIBS: number;
  pRedCBS: number;
};

export type SugestaoClassTrib = ClassTrib & { motivo: string; condicao: string | null; especificidade: number };
export type SugestaoCest = { cest: string; segmento: string; ncm: string[]; descricao: string; especificidade: number };
export type SugestoesNcm = { ncm: string; cClassTrib: SugestaoClassTrib[]; cest: SugestaoCest[] };

export type SugestaoNcm = {
  ncm: string;
  descricao: string;
  caminho: string;
  confianca: 'alta' | 'media' | 'baixa';
  motivo: string | null;
};
export type ResultadoSugestaoNcm = { fonte: 'ia' | 'catalogo'; modelo?: string; sugestoes: SugestaoNcm[] };

export type ResultadoGtin = {
  cStat: string;
  xMotivo: string;
  encontrado: boolean;
  gtin: string;
  descricao: string | null;
  ncm: string | null;
  cest: string[];
  cache?: boolean;
  sugestoes: SugestoesNcm | null;
};

const BASE = '/tenant/cadastros/fiscal';

export const fiscalService = {
  cstIbsCbs: async (): Promise<CstIbsCbs[]> => (await api.get(`${BASE}/ibs-cbs/cst`)).data.cst ?? [],

  buscarClassTrib: async (q: string, cst?: string): Promise<ClassTrib[]> =>
    (await api.get(`${BASE}/ibs-cbs/classificacoes`, { params: { q, cst: cst || undefined } })).data.itens ?? [],

  sugestoesPorNcm: async (ncm: string): Promise<SugestoesNcm> =>
    (await api.get(`${BASE}/sugestoes/ncm/${encodeURIComponent(ncm)}`)).data,

  sugerirNcm: async (descricao: string): Promise<ResultadoSugestaoNcm> =>
    (await api.post(`${BASE}/ncm/sugerir`, { descricao })).data,

  consultarGtin: async (gtin: string): Promise<ResultadoGtin> =>
    (await api.get(`${BASE}/gtin/${encodeURIComponent(gtin)}`)).data,
};

/** "01.001.00" a partir de "0100100". */
export function formatarCest(cest: string): string {
  const d = cest.replace(/\D/g, '');
  return d.length === 7 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}` : cest;
}

/** "7318.15.00" a partir de "73181500". */
export function formatarNcm(ncm: string): string {
  const d = ncm.replace(/\D/g, '');
  return d.length === 8 ? `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}` : ncm;
}
