import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { notasService, type NotaFiscal, type NFStatus } from '../../services/faturamentoService';
import { fmtBRL, fmtDate } from '../../utils/format';
import PageContainer from '../../components/common/PageContainer';
import { InutilizacaoNumeracaoModal } from '../../components/faturamento/NfeEventosModals';
import { mensagemErro, nfeEventosService, type SituacaoNumeracao } from '../../services/nfeEventosService';
import { useErrorNotification } from '../../context/ErrorNotificationContext';

const STATUS_STYLE: Record<NFStatus, string> = {
  rascunho: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  pendente_emissao: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  autorizada: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  emitida: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelada: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  inutilizada: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};
const STATUS_LABEL: Record<NFStatus, string> = {
  rascunho: 'Rascunho',
  pendente_emissao: 'XML gerado',
  autorizada: 'Autorizada — sem financeiro',
  emitida: 'Faturada (ERP)',
  cancelada: 'Cancelada',
  inutilizada: 'Inutilizada',
};

export function NFVendaPage() {
  const navigate = useNavigate();
  const [notas, setNotas] = useState<NotaFiscal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busca, setBusca] = useState('');
  const [statusFiltro, setStatusFiltro] = useState('');
  const [numeracao, setNumeracao] = useState<SituacaoNumeracao | null>(null);
  const [inutAberto, setInutAberto] = useState(false);
  const [inutBusy, setInutBusy] = useState(false);
  const [inutErro, setInutErro] = useState('');
  const { notify } = useErrorNotification();

  // Números pulados na sequência da NF-e (precisam ser inutilizados na Sefaz).
  const carregarNumeracao = useCallback(async () => {
    try {
      setNumeracao(await nfeEventosService.situacaoNumeracao());
    } catch {
      setNumeracao(null);
    }
  }, []);
  useEffect(() => {
    void carregarNumeracao();
  }, [carregarNumeracao]);

  const inutilizar = async (faixa: { inicio: number; fim: number }, justificativa: string) => {
    if (!numeracao) return;
    setInutBusy(true);
    setInutErro('');
    try {
      const r = await nfeEventosService.inutilizarFaixa({ empresaId: numeracao.empresaId, serie: numeracao.serie, ...faixa, justificativa });
      notify(r.message, 'success');
      await carregarNumeracao();
    } catch (e) {
      setInutErro(await mensagemErro(e, 'Erro ao inutilizar a numeração.'));
    } finally {
      setInutBusy(false);
    }
  };
  const pulados = (numeracao?.faixas ?? []).reduce((t, f) => t + f.fim - f.inicio + 1, 0);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setNotas(await notasService.list({ tipo: 'nfe' }));
    } catch {
      setError('Erro ao carregar notas fiscais.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = notas.filter((n) => {
    const matchBusca =
      !busca ||
      n.destinatario?.toLowerCase().includes(busca.toLowerCase()) ||
      String(n.numero ?? '').includes(busca);
    const matchStatus = !statusFiltro || n.status === statusFiltro;
    return matchBusca && matchStatus;
  });

  // Devoluções (finalidade 4) não somam como venda emitida.
  const totalEmitido = notas
    .filter((n) => n.status === 'emitida' && Number(n.finalidade ?? 1) !== 4)
    .reduce((s, n) => s + (n.valor_total ?? 0), 0);

  return (
    <PageContainer variant="list" className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 font-display">
            NF-e Venda
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Notas fiscais eletrônicas de venda de mercadorias
          </p>
        </div>
        <Link
          to="/faturamento/nf-venda/nova"
          className="flex items-center gap-2 px-4 py-2 bg-brand-600 hover:bg-brand-700 text-white text-sm font-medium rounded-lg transition-colors"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          Nova NF-e
        </Link>
      </div>

      {numeracao && pulados > 0 && (
        <div className="rounded-xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-amber-900 dark:text-amber-200">
            <strong>{pulados} número(s) pulado(s)</strong> na numeração da NF-e (série {numeracao.serie}). Inutilize na Sefaz até o dia 10 do mês
            seguinte.
          </p>
          <button
            type="button"
            onClick={() => {
              setInutErro('');
              setInutAberto(true);
            }}
            className="px-3 py-1.5 text-xs font-medium rounded-lg bg-amber-600 hover:bg-amber-700 text-white"
          >
            Inutilizar numeração
          </button>
        </div>
      )}
      {numeracao && pulados === 0 && numeracao.inutilizacoes.length > 0 && (
        <div className="flex justify-end -mt-3">
          <button type="button" onClick={() => setInutAberto(true)} className="text-xs text-slate-500 hover:underline">
            Inutilizações de numeração ({numeracao.inutilizacoes.length})
          </button>
        </div>
      )}
      {inutAberto && numeracao && (
        <InutilizacaoNumeracaoModal
          situacao={numeracao}
          saving={inutBusy}
          erro={inutErro}
          onClose={() => setInutAberto(false)}
          onInutilizar={(f, j) => void inutilizar(f, j)}
          onBaixarXml={(id) => void nfeEventosService.baixarXmlInutilizacao(id).catch(async (e) => setInutErro(await mensagemErro(e, 'Erro ao baixar o XML.')))}
        />
      )}

      <div className="bg-brand-50 dark:bg-brand-950 border border-brand-200 dark:border-brand-800 rounded-xl px-4 py-3 flex gap-3 items-start">
        <svg
          className="w-5 h-5 text-brand-600 dark:text-brand-400 mt-0.5 shrink-0"
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
          strokeWidth={2}
        >
          <path
            strokeLinecap="round"
            strokeLinejoin="round"
            d="M11.25 11.25l.041-.02a.75.75 0 011.063.852l-.708 2.836a.75.75 0 001.063.853l.041-.021M21 12a9 9 0 11-18 0 9 9 0 0118 0zm-9-3.75h.008v.008H12V8.25z"
          />
        </svg>
        <div>
          <p className="text-sm font-semibold text-brand-800 dark:text-brand-200">
            Fluxo da NF-e neste sistema
          </p>
          <p className="text-xs text-brand-600 dark:text-brand-400 mt-0.5 leading-relaxed">
            <strong className="text-brand-800 dark:text-brand-200">XML gerado</strong> →{' '}
            <strong className="text-brand-800 dark:text-brand-200">Autorizada (SEFAZ)</strong> →{' '}
            <strong className="text-brand-800 dark:text-brand-200">Faturada (ERP)</strong>{' '}
            (estoque/financeiro). Clique na nota para abrir a tela completa.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        {(
          [
            ['Total', notas.length],
            ['XML gerado', notas.filter((n) => n.status === 'pendente_emissao').length],
            ['Autorizadas', notas.filter((n) => n.status === 'autorizada').length],
            ['Faturadas (ERP)', notas.filter((n) => n.status === 'emitida').length],
            ['Canceladas', notas.filter((n) => n.status === 'cancelada').length],
          ] as const
        ).map(([label, val]) => (
          <div
            key={label}
            className="border border-slate-200 dark:border-slate-800 rounded-xl p-4 bg-slate-50/50 dark:bg-slate-800/40"
          >
            <p className="text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              {label}
            </p>
            <p className="text-xl font-bold mt-1 text-slate-800 dark:text-slate-100">{val}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-lg text-sm">
          {error}
        </div>
      )}

      <div className="flex flex-wrap gap-3">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por destinatário ou número..."
          className="flex-1 min-w-[200px] border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
        />
        <select
          value={statusFiltro}
          onChange={(e) => setStatusFiltro(e.target.value)}
          className="border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500"
        >
          <option value="">Todos os status</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <svg className="animate-spin w-7 h-7 text-brand-500" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-slate-400 dark:text-slate-500 text-sm">
            Nenhuma NF-e encontrada.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                  {['Número', 'Destinatário', 'Natureza Op.', 'Total', 'Status', 'Data', ''].map(
                    (h) => (
                      <th
                        key={h}
                        className="text-left px-4 py-3 text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide"
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((n) => (
                  <tr
                    key={n.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    onClick={() => navigate(`/faturamento/nf-venda/${n.id}`)}
                  >
                    <td className="px-4 py-3 font-mono text-xs font-bold text-slate-700 dark:text-slate-300">
                      {n.numero
                        ? `${String(n.numero).padStart(6, '0')}/${n.serie ?? '1'}`
                        : 'Rascunho'}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                      {n.destinatario || (
                        <span className="text-slate-400 italic">Sem destinatário</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-slate-500 dark:text-slate-400 text-xs max-w-[180px] truncate">
                      {Number(n.finalidade ?? 1) === 4 && (
                        <span className="mr-1.5 inline-flex px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-[10px] font-semibold">
                          {Number(n.tipo_operacao ?? 1) === 0 ? 'Devolução · entrada' : 'Devolução'}
                        </span>
                      )}
                      {n.natureza_operacao || '—'}
                    </td>
                    <td className="px-4 py-3 font-bold text-slate-800 dark:text-slate-100 tabular-nums">
                      {fmtBRL(n.valor_total)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold ${STATUS_STYLE[n.status] ?? STATUS_STYLE.rascunho}`}
                      >
                        {STATUS_LABEL[n.status] ?? n.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-400 dark:text-slate-500 text-xs">
                      {fmtDate(n.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <svg
                        className="w-4 h-4 text-slate-400"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={2}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                      </svg>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {totalEmitido > 0 && (
              <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end">
                <span className="text-sm font-bold text-slate-700 dark:text-slate-300">
                  Total faturado (ERP):{' '}
                  <span className="text-emerald-600 dark:text-emerald-400">
                    {fmtBRL(totalEmitido)}
                  </span>
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </PageContainer>
  );
}

export default NFVendaPage;
