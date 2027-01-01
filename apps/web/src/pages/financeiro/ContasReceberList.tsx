import { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { contasReceberService, financeiroService, type ContaReceber } from '../../services/financeiro';
import { fmtBRL as fmt, fmtDate } from '../../utils/format';
import { useErrorNotification } from '../../context/ErrorNotificationContext';
import { formatApiError } from '../../utils/helpers';
import SmartGrid, { GridDeleteBtn, type SmartColumn } from '../../components/common/SmartGrid';
import BaseListPage from '../../components/common/BaseListPage';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import { hojeLocal } from '../../utils/dataLocal';
import { exportRowsToCsv, smartColumnsToCsv } from '../../utils/exportCsv';
import {
  loadGridListPage,
  loadGridPreferences,
  normalizeGridPageSize,
  type GridPageSize,
} from '../../utils/gridPreferences';

const GRID_ID = 'contas-receber-list';

const STATUS_STYLE: Record<string, string> = {
  pendente: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  parcialmente_pago: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  pago: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelado: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
};
const STATUS_LABEL: Record<string, string> = { pendente: 'Pendente', parcialmente_pago: 'Parc. pago', pago: 'Pago', cancelado: 'Cancelado' };

const COLUMNS: SmartColumn<ContaReceber>[] = [
  { key: 'codigo', label: '#', width: 70, required: true, align: 'center',
    render: v => <span className="tabular-nums text-xs font-semibold text-slate-500 dark:text-slate-400">{v != null && v !== '' ? String(v) : '—'}</span> },
  { key: 'descricao', label: 'Descrição', width: 220, required: true,
    render: v => <span className="font-medium text-slate-800 dark:text-slate-100">{String(v ?? '—')}</span> },
  { key: 'cliente', label: 'Cliente', width: 180 },
  { key: 'valor', label: 'Valor', width: 120, align: 'right',
    render: v => <span className="font-semibold tabular-nums">{fmt(Number(v ?? 0))}</span> },
  { key: 'vencimento', label: 'Vencimento', width: 120,
    render: (v, row) => {
      const vencida = (row.status === 'pendente' || row.status === 'parcialmente_pago') && String(v).slice(0, 10) < hojeLocal();
      return (
        <span className={vencida ? 'text-red-600 dark:text-red-400 font-semibold' : ''}>
          {fmtDate(String(v ?? ''))}
        </span>
      );
    } },
  { key: 'status', label: 'Status', width: 110, filterable: false,
    render: v => (
      <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_STYLE[String(v)] ?? ''}`}>
        {STATUS_LABEL[String(v)] ?? String(v)}
      </span>
    ) },
  { key: 'conciliado', label: 'Conciliado', width: 100, align: 'center', filterable: false,
    render: v => v === 1 || v === '1' ? (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-300">
        <svg className="w-3 h-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M2 6l3 3 5-5" />
        </svg>
        Sim
      </span>
    ) : (
      <span className="text-slate-400 dark:text-slate-600 text-xs">—</span>
    ) },
];

export function ContasReceberList() {
  const navigate = useNavigate();
  const { reportError } = useErrorNotification();
  const [contas, setContas] = useState<ContaReceber[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(() => loadGridListPage(GRID_ID));
  const [pageSize, setPageSize] = useState<GridPageSize>(() =>
    normalizeGridPageSize(loadGridPreferences(GRID_ID)?.pageSize),
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchParams] = useSearchParams();
  /** '' = todos; 'vencidas' é um recorte por data, os demais são status do título. */
  const [statusFiltro, setStatusFiltro] = useState(() => (searchParams.get('vencidas') ? 'vencidas' : ''));
  const [resumo, setResumo] = useState<{ pendente: number; recebido: number; vencido: number } | null>(null);

  const loadResumo = useCallback(async () => {
    try {
      const d = await financeiroService.dashboard();
      const r = d.receber as { pendente?: number; recebido?: number; vencido?: number };
      setResumo({
        pendente: Number(r.pendente ?? 0),
        recebido: Number(r.recebido ?? 0),
        vencido: Number(r.vencido ?? 0),
      });
    } catch {
      setResumo(null);
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await contasReceberService.list({
        ...(statusFiltro === 'vencidas' ? { vencidas: 1 as const } : { status: statusFiltro || undefined }),
        page,
        limit: pageSize,
      });
      setContas(r.contas);
      setTotal(r.total);
      const maxPage = Math.max(0, Math.ceil(r.total / Math.max(r.limit, 1)) - 1);
      if (page > maxPage) setPage(maxPage);
    } catch {
      setError('Erro ao carregar contas a receber.');
    } finally {
      setLoading(false);
    }
  }, [statusFiltro, page, pageSize]);

  useEffect(() => {
    loadResumo();
  }, [loadResumo]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDelete = async (id: string) => {
    if (!window.confirm('Excluir esta conta?')) return;
    try {
      await contasReceberService.delete(id);
      await load();
      await loadResumo();
    } catch (err) {
      const msg = formatApiError(err, 'Erro ao excluir conta a receber.');
      reportError(msg, err, 'Contas a receber');
      setError(msg);
    }
  };

  const filtrar = (valor: string) => {
    setStatusFiltro(valor);
    setPage(0);
  };

  return (
    <BaseListPage
      title="Contas a receber"
      onExport={() => exportRowsToCsv('contas-receber', smartColumnsToCsv(COLUMNS), contas)}
    >
      <Resumo
        itens={[
          { rotulo: 'Em aberto', valor: fmt(resumo?.pendente) },
          {
            rotulo: 'Em atraso',
            valor: fmt(resumo?.vencido),
            tom: resumo?.vencido ? 'saida' : undefined,
            ativo: statusFiltro === 'vencidas',
            onClick: () => filtrar(statusFiltro === 'vencidas' ? '' : 'vencidas'),
          },
          { rotulo: 'Recebido', valor: fmt(resumo?.recebido) },
        ]}
      />

      <Alert type="error" message={error} className="mb-0" />

      <SmartGrid<ContaReceber>
        gridId={GRID_ID}
        data={contas}
        columns={COLUMNS}
        defaultSort={{ key: 'vencimento', dir: 'asc' }}
        loading={loading}
        emptyMessage={statusFiltro ? 'Nenhuma conta com este filtro.' : 'Nenhuma conta lançada ainda.'}
        onRowClick={c => navigate(`/financeiro/contas-receber/${c.id}`)}
        onCreate={() => navigate('/financeiro/contas-receber/novo')}
        createLabel="Nova conta"
        filtros={
          <select
            value={statusFiltro}
            onChange={e => filtrar(e.target.value)}
            aria-label="Situação"
            className="input w-auto h-8 text-[13px]"
          >
            <option value="">Todas as situações</option>
            <option value="vencidas">Em atraso</option>
            <option value="pendente">Pendente</option>
            <option value="parcialmente_pago">Parcialmente recebida</option>
            <option value="pago">Recebida</option>
            <option value="cancelado">Cancelada</option>
          </select>
        }
        actions={c => (
          <GridDeleteBtn onClick={e => { e.stopPropagation(); handleDelete(String(c.id)); }} />
        )}
        serverPagination={{
          total,
          page,
          pageSize,
          onPageChange: setPage,
          onPageSizeChange: (n) => {
            setPageSize(normalizeGridPageSize(n));
            setPage(0);
          },
        }}
      />
    </BaseListPage>
  );
}

export default ContasReceberList;
