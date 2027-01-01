import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { notasService, type NotaFiscal, type NFStatus } from '../../services/faturamentoService';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import { fmtBRL, fmtDate } from '../../utils/format';
import PageContainer from '../../components/common/PageContainer';

const fmtPct = (v?: number | null) => (v != null ? `${v}%` : '—');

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
  pendente_emissao: 'XML/DPS gerado',
  autorizada: 'Autorizada, sem faturar',
  emitida: 'Faturada',
  cancelada: 'Cancelada',
  inutilizada: 'Inutilizada',
};

export function NFSePage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [notas, setNotas] = useState<NotaFiscal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busca, setBusca] = useState('');
  const [statusFiltro, setStatusFiltro] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setNotas(await notasService.list({ tipo: 'nfse' }));
    } catch {
      setError('Erro ao carregar NFS-e.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Compat: ?id= → página de detalhe fixa
  useEffect(() => {
    const notaId = searchParams.get('id');
    if (notaId) {
      navigate(`/faturamento/nfse/${notaId}`, { replace: true });
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams, navigate]);

  const filtered = notas.filter((n) => {
    const matchBusca =
      !busca ||
      n.destinatario?.toLowerCase().includes(busca.toLowerCase()) ||
      String(n.numero ?? '').includes(busca) ||
      n.descricao_servico?.toLowerCase().includes(busca.toLowerCase());
    const matchStatus = !statusFiltro || n.status === statusFiltro;
    return matchBusca && matchStatus;
  });

  const totalEmitido = notas
    .filter((n) => n.status === 'emitida')
    .reduce((s, n) => s + (n.valor_total ?? 0), 0);
  const totalIssEmitido = notas
    .filter((n) => n.status === 'emitida')
    .reduce((s, n) => s + (n.valor_iss ?? 0), 0);

  return (
    <PageContainer variant="list" className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="titulo-pagina">NFS-e</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Gere a declaração, envie ao Emissor Nacional e fature para lançar no financeiro.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/configuracoes/nfse"
            className="btn-secondary"
          >
            Configurar emissão
          </Link>
          <Link
            to="/faturamento/nfse/nova"
            className="btn-primary"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            Nova NFS-e
          </Link>
        </div>
      </div>

      <Resumo
        itens={[
          { rotulo: 'Todas', valor: notas.length, ativo: !statusFiltro, onClick: () => setStatusFiltro('') },
          { rotulo: 'Faturadas', valor: notas.filter((n) => n.status === 'emitida').length, ativo: statusFiltro === 'emitida', onClick: () => setStatusFiltro('emitida') },
          { rotulo: 'Valor faturado', valor: fmtBRL(totalEmitido) },
          { rotulo: 'ISS das faturadas', valor: fmtBRL(totalIssEmitido) },
        ]}
      />

      <Alert type="error" message={error} className="mb-0" />

      <div className="flex flex-wrap gap-3">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por tomador, número ou serviço..."
          className="input flex-1 min-w-[200px]"
        />
        <select
          value={statusFiltro}
          onChange={(e) => setStatusFiltro(e.target.value)}
          className="input w-auto"
        >
          <option value="">Todas as situações</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => (
            <option key={k} value={k}>
              {v}
            </option>
          ))}
        </select>
      </div>

      <div className="card overflow-hidden">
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
          <div className="text-center py-16 text-slate-500 dark:text-slate-400 text-sm">
            Nenhuma NFS-e encontrada.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                  {['Número', 'Tomador', 'Serviço', 'Alíq. ISS', 'Total', 'Status', 'Data', ''].map(
                    (h) => (
                      <th
                        key={h}
                        className="text-left px-4 py-2 text-xs font-medium text-slate-500 dark:text-slate-400"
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
                    onClick={() => navigate(`/faturamento/nfse/${n.id}`)}
                  >
                    <td className="px-4 py-2 tabular-nums text-xs font-semibold text-slate-700 dark:text-slate-300">
                      {n.numero ? String(n.numero).padStart(6, '0') : 'Rascunho'}
                    </td>
                    <td className="px-4 py-2 font-medium text-slate-800 dark:text-slate-100">
                      {n.destinatario || (
                        <span className="text-slate-400 italic">Sem tomador</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-slate-500 dark:text-slate-400 text-xs max-w-[200px] truncate">
                      {n.descricao_servico || '—'}
                    </td>
                    <td className="px-4 py-2 text-slate-500 dark:text-slate-400 text-xs">
                      {fmtPct(n.aliquota_iss)}
                    </td>
                    <td className="px-4 py-2 font-bold text-slate-800 dark:text-slate-100 tabular-nums">
                      {fmtBRL(n.valor_total)}
                    </td>
                    <td className="px-4 py-2">
                      <span
                        className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_STYLE[n.status]}`}
                      >
                        {n.substituida_por_id ? 'Substituída' : STATUS_LABEL[n.status]}
                      </span>
                      {n.substitui_nota_id && (
                        <span className="ml-1.5 inline-flex px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 text-xs font-semibold">
                          Substituta
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-slate-500 dark:text-slate-400 text-xs">
                      {fmtDate(n.created_at)}
                    </td>
                    <td className="px-4 py-2">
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
          </div>
        )}
      </div>
    </PageContainer>
  );
}

export default NFSePage;
