import api from './api';
import { baixarBlob, nomeDoContentDisposition } from '../utils/arquivo';

const BASE = '/tenant/faturamento';

export interface CartaCorrecao {
  id: string;
  sequencia: number;
  texto: string;
  protocolo: string | null;
  data_registro: string | null;
  cstat: string | null;
  xmotivo: string | null;
  created_at: string;
}

export interface Inutilizacao {
  id: string;
  ambiente: number;
  serie: string;
  numero_inicial: number;
  numero_final: number;
  justificativa: string;
  protocolo: string | null;
  data_registro: string | null;
  nota_fiscal_id: string | null;
  created_at: string;
}

export interface SituacaoNumeracao {
  empresaId: string;
  serie: string;
  ambiente: number;
  ultimoNumero: number;
  faixas: { inicio: number; fim: number }[];
  inutilizacoes: Inutilizacao[];
}

export const CCE_TEXTO_MIN = 15;
export const CCE_TEXTO_MAX = 1000;
export const JUSTIFICATIVA_MIN = 15;
export const JUSTIFICATIVA_MAX = 255;

/** Mensagem de erro da API (inclusive quando a resposta veio como Blob). */
export async function mensagemErro(err: unknown, padrao: string): Promise<string> {
  const data = (err as { response?: { data?: unknown } }).response?.data;
  if (data instanceof Blob) {
    try {
      return (JSON.parse(await data.text()) as { error?: string }).error ?? padrao;
    } catch {
      return padrao;
    }
  }
  return (data as { error?: string } | undefined)?.error ?? padrao;
}

async function baixarXml(url: string, nomePadrao: string) {
  const res = await api.get(url, { responseType: 'blob' });
  baixarBlob(res.data as Blob, nomeDoContentDisposition(res.headers['content-disposition'] as string | undefined) ?? nomePadrao);
}

export const nfeEventosService = {
  cartasCorrecao: async (notaId: string): Promise<CartaCorrecao[]> => {
    const res = await api.get(`${BASE}/notas/${notaId}/cartas-correcao`);
    return (res.data as { cartas: CartaCorrecao[] }).cartas;
  },
  registrarCartaCorrecao: async (notaId: string, texto: string): Promise<{ carta: CartaCorrecao; message: string }> => {
    const res = await api.post(`${BASE}/notas/${notaId}/carta-correcao`, { texto });
    return res.data as { carta: CartaCorrecao; message: string };
  },
  baixarXmlCartaCorrecao: (notaId: string, sequencia: number) =>
    baixarXml(`${BASE}/notas/${notaId}/cartas-correcao/${sequencia}/xml`, `CCe-${sequencia}.xml`),
  inutilizarNumeroDaNota: async (notaId: string, justificativa: string): Promise<{ inutilizacao: Inutilizacao; message: string }> => {
    const res = await api.post(`${BASE}/notas/${notaId}/inutilizar`, { justificativa });
    return res.data as { inutilizacao: Inutilizacao; message: string };
  },
  situacaoNumeracao: async (empresaId?: string): Promise<SituacaoNumeracao> => {
    const res = await api.get(`${BASE}/nfe/inutilizacao`, { params: empresaId ? { empresaId } : {} });
    return res.data as SituacaoNumeracao;
  },
  inutilizarFaixa: async (payload: { empresaId?: string; serie: string; inicio: number; fim: number; justificativa: string }) => {
    const res = await api.post(`${BASE}/nfe/inutilizacao`, payload);
    return res.data as { inutilizacao: Inutilizacao; message: string };
  },
  baixarXmlInutilizacao: (id: string) => baixarXml(`${BASE}/nfe/inutilizacao/${id}/xml`, `Inutilizacao-${id}.xml`),
};

// ─── Substituição de NFS-e ────────────────────────────────────────────────────

export type CampoTravado = 'competencia' | 'tomador' | 'valor' | 'codigoServico' | 'localPrestacao';

export interface InfoSubstituicao {
  motivos: { codigo: string; descricao: string }[];
  travados: CampoTravado[];
  opSimpNacOriginal: 1 | 2 | 3;
  opSimpNacAtual: 1 | 2 | 3;
  original: {
    numero: string;
    chave: string;
    competencia: string;
    valor: number;
    tomadorDoc: string;
    descricao: string;
    codigoServico: string;
    nbs: string;
    aliquotaIss: number | null;
    issRetido: boolean;
    itens: number;
  };
  substitutaEmAndamento: { id: string; numero: number | null } | null;
}

export interface PedidoSubstituicao {
  cMotivo: string;
  xMotivo?: string;
  descricaoServico?: string;
  codigoServico?: string;
  nbs?: string;
  aliquotaIss?: number;
  issRetido?: boolean;
  valor?: number;
}

export const substituicaoNfseService = {
  info: async (notaId: string): Promise<InfoSubstituicao> => {
    const res = await api.get(`${BASE}/notas/${notaId}/substituicao`);
    return res.data as InfoSubstituicao;
  },
  substituir: async (notaId: string, p: PedidoSubstituicao): Promise<{ id: string; numero: number; message: string }> => {
    const res = await api.post(`${BASE}/notas/${notaId}/substituir`, p);
    return res.data as { id: string; numero: number; message: string };
  },
};
