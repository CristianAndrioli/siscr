import Button from './Button';
import Modal from './Modal';
import { Icon, icons } from '../icons';
import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import {
  saveGridPreferences,
  loadGridPreferences,
  clearGridPreferences,
  DEFAULT_GRID_PAGE_SIZE,
  GRID_PAGE_SIZE_OPTIONS,
  type GridSort,
} from '../../utils/gridPreferences';

// ─── Column definition ────────────────────────────────────────────────────────

export interface SmartColumn<T = object> {
  key: string;
  label: string;
  width?: number;
  minWidth?: number;
  sortable?: boolean;      // default: true
  filterable?: boolean;    // default: true
  required?: boolean;      // always visible, cannot be hidden
  align?: 'left' | 'center' | 'right';
  render?: (value: unknown, row: T) => React.ReactNode;
}

// ─── Props ────────────────────────────────────────────────────────────────────

/** Paginação no servidor: `data` deve conter só a página actual. */
export interface SmartGridServerPagination {
  total: number;
  /** 0-based */
  page: number;
  pageSize: number;
  onPageChange: (page: number) => void;
  /** Deve repor a página para 0 quando o tamanho mudar (evita pedidos duplicados). */
  onPageSizeChange: (pageSize: number) => void;
  options?: readonly number[];
}

interface SmartGridProps<T extends object> {
  gridId: string;
  data: T[];
  columns: SmartColumn<T>[];
  defaultSort?: GridSort;
  onRowClick?: (row: T) => void;
  onCreate?: () => void;
  createLabel?: string;
  loading?: boolean;
  emptyMessage?: string;
  /** Filtros próprios da tela (select de situação, busca), no início da barra da tabela. */
  filtros?: React.ReactNode;
  /** Render custom action buttons per row (receives the row, should stopPropagation) */
  actions?: (row: T) => React.ReactNode;
  /** Optional extra CSS class for a row */
  getRowClass?: (row: T) => string;
  /**
   * Lista paginada no servidor. Desactiva filtros por coluna (dados incompletos).
   * Persiste `pageSize` e `listPage` nas preferências da grelha.
   */
  serverPagination?: SmartGridServerPagination;
}

// ─── Icons (inline SVG helpers) ───────────────────────────────────────────────

/** Seta só na coluna ordenada; nas demais aparece ao passar o mouse. */
const IconSort = ({ dir }: { dir: 'asc' | 'desc' | null }) => (
  <svg
    aria-hidden
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2.5}
    className={`w-3 h-3 flex-none transition-opacity ${dir === 'desc' ? 'rotate-180' : ''} ${
      dir ? 'text-brand-600 dark:text-brand-300' : 'opacity-0 group-hover:opacity-50'
    }`}
  >
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 19V5m0 0l-6 6m6-6l6 6" />
  </svg>
);

const IconColumns = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 4.5v15m6-15v15M3 9h18M3 15h18" />
  </svg>
);

const IconFilter = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 4.5h14.25M3 9h9.75M3 13.5h5.25m5.25-.75L17.25 9m0 0L21 12.75M17.25 9v12" />
  </svg>
);

const IconReset = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
  </svg>
);

const IconDelete = () => (
  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
    <path strokeLinecap="round" strokeLinejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
  </svg>
);

// ─── Component ────────────────────────────────────────────────────────────────

export function SmartGrid<T extends object>({
  gridId,
  data,
  columns,
  defaultSort,
  onRowClick,
  onCreate,
  createLabel = 'Novo',
  loading = false,
  emptyMessage = 'Nenhum registro encontrado.',
  actions,
  getRowClass,
  serverPagination,
  filtros,
}: SmartGridProps<T>) {
  const pageSizeOptions = serverPagination?.options ?? GRID_PAGE_SIZE_OPTIONS;
  // ── State ──────────────────────────────────────────────────────────────────

  const [sort, setSort] = useState<GridSort | null>(defaultSort ?? null);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [showFilters, setShowFilters] = useState(false);
  const [showColumnModal, setShowColumnModal] = useState(false);

  // Column order: array of column keys
  const [columnOrder, setColumnOrder] = useState<string[]>(() => columns.map(c => c.key));
  // Column widths overrides
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  // Visible columns
  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => columns.map(c => c.key));

  // Drag-to-reorder
  const dragKeyRef = useRef<string | null>(null);

  // Column resize
  const resizingRef = useRef<{ key: string; startX: number; startW: number } | null>(null);

  // Preferences loaded flag
  const prefsLoaded = useRef(false);

  // ── Load preferences on mount ──────────────────────────────────────────────

  useEffect(() => {
    if (prefsLoaded.current) return;
    prefsLoaded.current = true;

    const prefs = loadGridPreferences(gridId);
    if (!prefs) return;

    if (prefs.sort !== undefined) setSort(prefs.sort ?? null);
    if (prefs.filters) setFilters(prefs.filters);
    if (prefs.columnWidths) setColumnWidths(prefs.columnWidths);

    const allKeys = columns.map(c => c.key);
    const requiredKeys = columns.filter(c => c.required).map(c => c.key);

    if (prefs.columnOrder?.length) {
      // Keep order but include any new columns not in saved prefs
      const saved = prefs.columnOrder.filter(k => allKeys.includes(k));
      const added = allKeys.filter(k => !saved.includes(k));
      setColumnOrder([...saved, ...added]);
    }

    if (prefs.visibleColumns?.length) {
      const visible = [...new Set([...requiredKeys, ...prefs.visibleColumns.filter(k => allKeys.includes(k))])];
      setVisibleColumns(visible);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gridId]);

  // ── Save preferences on change ─────────────────────────────────────────────

  const savePrefs = useCallback(() => {
    saveGridPreferences(gridId, {
      sort,
      filters,
      columnOrder,
      columnWidths,
      visibleColumns,
      ...(serverPagination != null
        ? { pageSize: serverPagination.pageSize, listPage: serverPagination.page }
        : {}),
    });
  }, [
    gridId,
    sort,
    filters,
    columnOrder,
    columnWidths,
    visibleColumns,
    serverPagination?.page,
    serverPagination?.pageSize,
  ]);

  useEffect(() => {
    if (!prefsLoaded.current) return;
    savePrefs();
  }, [savePrefs]);

  // ── Derived columns ────────────────────────────────────────────────────────

  const orderedVisibleColumns = useMemo(() => {
    const colMap = Object.fromEntries(columns.map(c => [c.key, c]));
    return columnOrder
      .filter(k => visibleColumns.includes(k))
      .map(k => colMap[k])
      .filter(Boolean) as SmartColumn<T>[];
  }, [columns, columnOrder, visibleColumns]);

  // ── Filtering (client-side per column) ────────────────────────────────────

  const filteredData = useMemo(() => {
    if (serverPagination) return data;

    const activeFilters = Object.entries(filters).filter(([, v]) => v.trim() !== '');
    if (!activeFilters.length) return data;

    return data.filter(row =>
      activeFilters.every(([key, val]) => {
        const cell = (row as Record<string, unknown>)[key];
        if (cell === null || cell === undefined) return false;
        return String(cell).toLowerCase().includes(val.toLowerCase());
      }),
    );
  }, [data, filters, serverPagination]);

  // ── Sorting (client-side) ─────────────────────────────────────────────────

  const sortedData = useMemo(() => {
    if (!sort) return filteredData;

    return [...filteredData].sort((a, b) => {
      const aVal = (a as Record<string, unknown>)[sort.key];
      const bVal = (b as Record<string, unknown>)[sort.key];

      if (aVal === null || aVal === undefined) return 1;
      if (bVal === null || bVal === undefined) return -1;

      const aNum = Number(aVal);
      const bNum = Number(bVal);
      const numericCmp = !isNaN(aNum) && !isNaN(bNum) ? aNum - bNum : String(aVal).localeCompare(String(bVal), 'pt-BR');

      return sort.dir === 'asc' ? numericCmp : -numericCmp;
    });
  }, [filteredData, sort]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleSort = (key: string) => {
    setSort(prev => {
      if (prev?.key !== key) return { key, dir: 'asc' };
      if (prev.dir === 'asc') return { key, dir: 'desc' };
      return defaultSort ?? null; // cycle back to default
    });
  };

  const handleFilterChange = (key: string, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  };

  const handleReset = () => {
    clearGridPreferences(gridId);
    setSort(defaultSort ?? null);
    setFilters({});
    setColumnOrder(columns.map(c => c.key));
    setColumnWidths({});
    setVisibleColumns(columns.map(c => c.key));
    setShowFilters(false);
    if (serverPagination) {
      serverPagination.onPageChange(0);
      serverPagination.onPageSizeChange(DEFAULT_GRID_PAGE_SIZE);
    }
  };

  // Drag reorder
  const handleDragStart = (key: string) => { dragKeyRef.current = key; };
  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); };
  const handleDrop = (targetKey: string) => {
    const fromKey = dragKeyRef.current;
    if (!fromKey || fromKey === targetKey) return;
    setColumnOrder(prev => {
      const next = [...prev];
      const fromIdx = next.indexOf(fromKey);
      const toIdx = next.indexOf(targetKey);
      if (fromIdx === -1 || toIdx === -1) return prev;
      next.splice(fromIdx, 1);
      next.splice(toIdx, 0, fromKey);
      return next;
    });
    dragKeyRef.current = null;
  };

  // Column resize
  const handleResizeMouseDown = (e: React.MouseEvent, key: string) => {
    e.preventDefault();
    e.stopPropagation();
    const col = columns.find(c => c.key === key);
    const startW = columnWidths[key] ?? col?.width ?? 150;
    resizingRef.current = { key, startX: e.clientX, startW };

    const onMove = (ev: MouseEvent) => {
      if (!resizingRef.current) return;
      const { key: k, startX, startW: sw } = resizingRef.current;
      const col = columns.find(c => c.key === k);
      const newW = Math.max(col?.minWidth ?? 60, sw + ev.clientX - startX);
      setColumnWidths(prev => ({ ...prev, [k]: newW }));
    };
    const onUp = () => {
      resizingRef.current = null;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const getWidth = (key: string) => {
    const col = columns.find(c => c.key === key);
    return columnWidths[key] ?? col?.width ?? 150;
  };

  const hasActiveFilters = Object.values(filters).some(v => v.trim() !== '');
  const activeFilterCount = Object.values(filters).filter(v => v.trim() !== '').length;

  const layoutAlterado =
    hasActiveFilters ||
    Object.keys(columnWidths).length > 0 ||
    visibleColumns.length !== columns.length ||
    columnOrder.some((k, i) => k !== columns[i]?.key) ||
    sort?.key !== defaultSort?.key ||
    sort?.dir !== defaultSort?.dir;

  const pageCount =
    serverPagination != null
      ? Math.max(1, Math.ceil(serverPagination.total / Math.max(serverPagination.pageSize, 1)))
      : 1;
  const canPrevPage = serverPagination != null && serverPagination.page > 0;
  const canNextPage = serverPagination != null && serverPagination.page < pageCount - 1;

  // ── Render ─────────────────────────────────────────────────────────────────

  const ferramenta =
    'inline-flex items-center gap-1.5 h-8 px-2.5 rounded-control text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors';
  const plural = (n: number) => `${n.toLocaleString('pt-BR')} registro${n !== 1 ? 's' : ''}`;

  return (
    <div className="card overflow-hidden">

      {/* Barra da tabela */}
      <div className={`flex items-center gap-1 ${filtros ? 'pl-2' : 'pl-4'} pr-2 py-2 border-b border-slate-200 dark:border-slate-700/70 flex-wrap`}>
        {filtros}
        <span className={`text-[13px] text-slate-500 dark:text-slate-400 mr-auto ${filtros ? 'pl-2' : ''}`}>
          {serverPagination
            ? plural(serverPagination.total)
            : data.length !== sortedData.length
              ? `${sortedData.length} de ${plural(data.length)}`
              : plural(data.length)}
        </span>

        {/* Limpa filtros, ordem e larguras: só aparece quando há o que desfazer */}
        {layoutAlterado && (
          <button type="button" onClick={handleReset} title="Voltar à ordem, às colunas e às larguras originais" className={ferramenta}>
            <IconReset />
            Restaurar
          </button>
        )}

        {/* Filtros por coluna: só no modo cliente (todos os registros em memória) */}
        {!serverPagination && (
          <button
            type="button"
            onClick={() => setShowFilters(f => !f)}
            aria-pressed={showFilters}
            className={`${ferramenta} ${showFilters || hasActiveFilters ? 'bg-brand-50 dark:bg-brand-900/50 text-brand-700 dark:text-brand-200' : ''}`}
          >
            <IconFilter />
            {activeFilterCount > 0 ? `Filtros (${activeFilterCount})` : 'Filtros'}
          </button>
        )}

        <button type="button" onClick={() => setShowColumnModal(true)} className={ferramenta}>
          <IconColumns />
          Colunas
        </button>

        {onCreate && (
          <button type="button" onClick={onCreate} className="btn-primary h-8 px-3 ml-1.5">
            <Icon d={icons.plus} className="w-4 h-4" />
            {createLabel}
          </button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm" style={{ tableLayout: 'fixed', minWidth: orderedVisibleColumns.reduce((s, c) => s + getWidth(c.key), 0) + (actions ? 80 : 0) }}>
          <colgroup>
            {orderedVisibleColumns.map(col => (
              <col key={col.key} style={{ width: getWidth(col.key) }} />
            ))}
            {actions && <col style={{ width: 80 }} />}
          </colgroup>

          <thead>
            {/* Header row */}
            <tr className="border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/50">
              {orderedVisibleColumns.map(col => (
                <th
                  key={col.key}
                  aria-sort={sort?.key === col.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : undefined}
                  className={`group relative px-3 first:pl-4 h-9 text-xs font-medium text-slate-600 dark:text-slate-400 select-none ${
                    col.sortable !== false ? 'hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer' : 'cursor-grab active:cursor-grabbing'
                  }`}
                  draggable
                  onDragStart={() => handleDragStart(col.key)}
                  onDragOver={handleDragOver}
                  onDrop={() => handleDrop(col.key)}
                  onClick={() => col.sortable !== false && handleSort(col.key)}
                  style={{ width: getWidth(col.key) }}
                >
                  <span
                    className={`flex items-center gap-1 ${
                      col.align === 'right' ? 'flex-row-reverse' : col.align === 'center' ? 'justify-center' : ''
                    }`}
                  >
                    <span className="truncate">{col.label}</span>
                    {col.sortable !== false && (
                      <IconSort dir={sort?.key === col.key ? sort.dir : null} />
                    )}
                  </span>

                  {/* Resize handle */}
                  <div
                    className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-brand-400/40 dark:hover:bg-brand-600/40"
                    onMouseDown={e => handleResizeMouseDown(e, col.key)}
                    onClick={e => e.stopPropagation()}
                    draggable={false}
                  />
                </th>
              ))}
              {actions && (
                <th className="px-3 pr-4 h-9 text-xs font-medium text-slate-600 dark:text-slate-400 text-right">
                  Ações
                </th>
              )}
            </tr>

            {/* Filter row */}
            {showFilters && !serverPagination && (
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40">
                {orderedVisibleColumns.map(col => (
                  <td key={col.key} className="px-2 py-1.5">
                    {col.filterable !== false ? (
                      <input
                        type="text"
                        value={filters[col.key] ?? ''}
                        onChange={e => handleFilterChange(col.key, e.target.value)}
                        placeholder="Filtrar"
                        aria-label={`Filtrar por ${col.label}`}
                        className="input h-7 px-2 text-xs"
                      />
                    ) : (
                      <span />
                    )}
                  </td>
                ))}
                {actions && <td />}
              </tr>
            )}
          </thead>

          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {loading ? (
              <tr>
                <td colSpan={orderedVisibleColumns.length + (actions ? 1 : 0)} className="py-16 text-center">
                  <svg className="animate-spin w-6 h-6 text-brand-500 mx-auto" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                  </svg>
                </td>
              </tr>
            ) : sortedData.length === 0 ? (
              <tr>
                <td colSpan={orderedVisibleColumns.length + (actions ? 1 : 0)} className="py-14 px-4 text-center text-slate-500 dark:text-slate-400 text-sm">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              sortedData.map((row, idx) => {
                const rid = (row as Record<string, unknown>).id;
                const rowKey = rid != null && rid !== '' ? String(rid) : idx;
                const extraClass = getRowClass ? getRowClass(row) : '';
                return (
                  <tr
                    key={rowKey}
                    onClick={() => onRowClick?.(row)}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={e => {
                      if (onRowClick && e.key === 'Enter' && e.target === e.currentTarget) onRowClick(row);
                    }}
                    className={`transition-colors ${onRowClick ? 'cursor-pointer hover:bg-brand-50/70 dark:hover:bg-slate-800/60 focus-visible:-outline-offset-2' : ''} ${extraClass}`}
                  >
                    {orderedVisibleColumns.map(col => (
                      <td
                        key={col.key}
                        className={`px-3 first:pl-4 py-2 text-slate-700 dark:text-slate-200 overflow-hidden ${
                          col.align === 'right' ? 'text-right' : col.align === 'center' ? 'text-center' : 'text-left'
                        }`}
                        style={{ maxWidth: getWidth(col.key) }}
                      >
                        <div className="truncate">
                          {col.render
                            ? col.render((row as Record<string, unknown>)[col.key], row)
                            : ((row as Record<string, unknown>)[col.key] !== null &&
                                (row as Record<string, unknown>)[col.key] !== undefined
                                ? String((row as Record<string, unknown>)[col.key])
                                : '—')}
                        </div>
                      </td>
                    ))}
                    {actions && (
                      <td
                        className="px-3 pr-4 py-2 text-right"
                        onClick={e => e.stopPropagation()}
                      >
                        {actions(row)}
                      </td>
                    )}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {serverPagination && serverPagination.total > 0 && (
        <div className="pl-4 pr-2 py-2 border-t border-slate-200 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px] text-slate-600 dark:text-slate-400">
          <label className="flex items-center gap-2">
            Linhas por página
            <select
              value={serverPagination.pageSize}
              onChange={e => serverPagination.onPageSizeChange(Number(e.target.value))}
              className="input w-auto h-8 px-2 text-[13px]"
            >
              {pageSizeOptions.map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <div className="flex items-center gap-1">
            <span className="mr-2">
              {serverPagination.page * serverPagination.pageSize + 1} a{' '}
              {Math.min((serverPagination.page + 1) * serverPagination.pageSize, serverPagination.total)} de{' '}
              {serverPagination.total.toLocaleString('pt-BR')}
            </span>
            <button
              type="button"
              disabled={!canPrevPage || loading}
              onClick={() => serverPagination.onPageChange(serverPagination.page - 1)}
              className="btn-ghost h-8 disabled:opacity-40 disabled:pointer-events-none"
            >
              Anterior
            </button>
            <button
              type="button"
              disabled={!canNextPage || loading}
              onClick={() => serverPagination.onPageChange(serverPagination.page + 1)}
              className="btn-ghost h-8 disabled:opacity-40 disabled:pointer-events-none"
            >
              Próxima
            </button>
          </div>
        </div>
      )}

      <Modal
        isOpen={showColumnModal}
        onClose={() => setShowColumnModal(false)}
        title="Colunas visíveis"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVisibleColumns(columns.map(c => c.key))}>Mostrar todas</Button>
            <Button onClick={() => setShowColumnModal(false)}>Concluir</Button>
          </>
        }
      >
        <p className="text-sm text-slate-600 dark:text-slate-400 mb-3">
          Para mudar a ordem, arraste o título da coluna na própria tabela.
        </p>
        <div className="-mx-2">
          {columns.map(col => (
            <label
              key={col.key}
              className={`flex items-center gap-3 px-2 h-9 rounded-control text-sm ${col.required ? 'text-slate-500' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800'}`}
            >
              <input
                type="checkbox"
                checked={visibleColumns.includes(col.key)}
                disabled={col.required}
                onChange={() =>
                  setVisibleColumns(prev =>
                    prev.includes(col.key) ? prev.filter(k => k !== col.key) : [...prev, col.key],
                  )
                }
                className="w-4 h-4 accent-brand-600"
              />
              {col.label}
              {col.required && <span className="ml-auto text-xs">Sempre visível</span>}
            </label>
          ))}
        </div>
      </Modal>
    </div>
  );
}

// ─── Delete action helper ─────────────────────────────────────────────────────

interface DeleteBtnProps {
  onClick: (e: React.MouseEvent) => void;
  title?: string;
}

export function GridDeleteBtn({ onClick, title = 'Excluir' }: DeleteBtnProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      className="inline-flex items-center justify-center w-7 h-7 rounded-control text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:text-red-300 dark:hover:bg-red-950 transition-colors align-middle"
    >
      <IconDelete />
    </button>
  );
}

export default SmartGrid;
