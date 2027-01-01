import { useState, useEffect, useCallback } from 'react';
import { estoqueService, type ItemEstoque } from '../../services/estoqueService';
import SmartGrid, { type SmartColumn } from '../../components/common/SmartGrid';
import BaseListPage from '../../components/common/BaseListPage';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import { exportRowsToCsv, smartColumnsToCsv } from '../../utils/exportCsv';
import {
  loadGridListPage,
  loadGridPreferences,
  normalizeGridPageSize,
  type GridPageSize,
} from '../../utils/gridPreferences';

const GRID_ID = 'estoque-atual-list';

const fmtQtd = (v: number) =>
  Number(v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 3 });

const TIPO_COLOR: Record<string, string> = {
  GERAL: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  ALMOXARIFADO: 'bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300',
  LOJA: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  ARMAZEM: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  DEPOSITO: 'bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300',
  EXTERNO: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
};

const COLUMNS: SmartColumn<ItemEstoque>[] = [
  { key: 'produto', label: 'Produto', width: 240, required: true,
    render: v => <span className="font-medium text-slate-800 dark:text-slate-100">{String(v ?? '—')}</span> },
  { key: 'codigo', label: 'Código', width: 90,
    render: v => <span className="tabular-nums text-xs text-slate-500 dark:text-slate-400">{v != null && v !== '' ? String(v) : '—'}</span> },
  { key: 'location', label: 'Local', width: 140,
    render: v => (
      <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold ${TIPO_COLOR[String(v)] ?? TIPO_COLOR.GERAL}`}>
        {String(v ?? '—')}
      </span>
    ) },
  { key: 'unidade', label: 'Unid.', width: 70 },
  { key: 'quantidade', label: 'Quantidade', width: 110, align: 'right',
    render: (v, row) => (
      <span className={`font-bold tabular-nums ${Number(v) <= 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-800 dark:text-slate-100'}`}>
        {fmtQtd(Number(v ?? 0))}
        {row.unidade && <span className="ml-1 text-xs text-slate-400">{String(row.unidade)}</span>}
      </span>
    ) },
  { key: 'updated_at', label: 'Atualizado', width: 110, filterable: false,
    render: v => <span className="text-xs text-slate-500 dark:text-slate-400">{v ? new Date(String(v)).toLocaleDateString('pt-BR') : '—'}</span> },
];

export function EstoqueAtualList() {
  const [itens, setItens] = useState<ItemEstoque[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(() => loadGridListPage(GRID_ID));
  const [pageSize, setPageSize] = useState<GridPageSize>(() =>
    normalizeGridPageSize(loadGridPreferences(GRID_ID)?.pageSize),
  );
  const [meta, setMeta] = useState({ com_saldo: 0, zerados: 0, locais: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await estoqueService.posicao({ page, limit: pageSize });
      setItens(r.estoque);
      setTotal(r.total);
      setMeta(r.meta);
      const maxPage = Math.max(0, Math.ceil(r.total / Math.max(r.limit, 1)) - 1);
      if (page > maxPage) setPage(maxPage);
    } catch {
      setError('Erro ao carregar posição de estoque.');
    } finally {
      setLoading(false);
    }
  }, [page, pageSize]);

  useEffect(() => {
    load();
  }, [load]);

  const comSaldo = meta.com_saldo;
  const totalZerado = meta.zerados;
  const locaisCount = meta.locais;

  return (
    <BaseListPage
      title="Posição atual"
      description="Saldo de estoque por produto e local"
      onExport={() => exportRowsToCsv('estoque-atual', smartColumnsToCsv(COLUMNS), itens)}
    >
      <Resumo
        itens={[
          { rotulo: 'Com saldo', valor: comSaldo },
          { rotulo: 'Zerados ou negativos', valor: totalZerado, tom: totalZerado > 0 ? 'saida' : undefined },
          { rotulo: 'Locais de estoque', valor: locaisCount },
        ]}
      />

      <Alert type="error" message={error} className="mb-0" />

      <SmartGrid<ItemEstoque>
        gridId={GRID_ID}
        data={itens}
        columns={COLUMNS}
        defaultSort={{ key: 'produto', dir: 'asc' }}
        loading={loading}
        emptyMessage="Nenhum item de estoque. Registre uma entrada em Movimentações."
        filtros={<button type="button" onClick={load} className="btn-ghost h-8 px-2.5 text-[13px]">Atualizar</button>}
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

export default EstoqueAtualList;
