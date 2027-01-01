import { fmtDateISO } from '../../utils/format';
import type { RelatorioQueryResult, RelatorioVisualizacao, FonteInfo } from '../../services/relatorios';

/** Fatias do gráfico de pizza, em ordem fixa (validadas para daltonismo nos dois temas). */
const CORES = [
  'var(--serie-1)', 'var(--serie-2)', 'var(--serie-3)', 'var(--serie-4)', 'var(--serie-5)',
];

function fmtValue(v: unknown, type: 'text' | 'number' | 'date' | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  if (type === 'number') {
    const n = Number(v);
    return Number.isFinite(n) ? n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(v);
  }
  const texto = String(v);
  if (type === 'date' || /^\d{4}-\d{2}-\d{2}(T|$)/.test(texto)) return fmtDateISO(texto);
  return rotular(texto);
}

const ROTULOS: Record<string, string> = { receber: 'A receber', pagar: 'A pagar', pendente_emissao: 'XML gerado', emitida: 'Faturada', execucao: 'Em execução' };

/** Códigos internos ("parcialmente_pago") viram texto de tela; o resto passa como veio. */
function rotular(texto: string): string {
  if (!/^[a-z]+(_[a-z]+)*$/.test(texto)) return texto;
  return ROTULOS[texto] ?? texto[0].toUpperCase() + texto.slice(1).replace(/_/g, ' ');
}

interface GroupRow { grupo: string; registros: number; total?: number }

export default function ReportPreview({
  result, visualizacao, fonteInfo, colunas,
}: {
  result: RelatorioQueryResult | null;
  visualizacao: RelatorioVisualizacao;
  fonteInfo: FonteInfo | null;
  colunas: string[];
}) {
  if (!result) {
    return <p className="text-sm text-slate-600 dark:text-slate-400 py-16 text-center">Escolha a fonte de dados e ao menos uma coluna.</p>;
  }

  if (result.linhas.length === 0) {
    return <p className="text-sm text-slate-600 dark:text-slate-400 py-16 text-center">Nenhum registro neste período.</p>;
  }

  if (result.agrupado) {
    const rows = result.linhas as unknown as GroupRow[];
    const hasTotal = rows.some(r => r.total !== undefined && r.total !== null);

    if (visualizacao === 'barras') return <BarChart rows={rows} hasTotal={hasTotal} />;
    if (visualizacao === 'linha') return <LineChart rows={rows} hasTotal={hasTotal} />;
    if (visualizacao === 'pizza') return <PieChart rows={rows} hasTotal={hasTotal} />;
    return <GroupTable rows={rows} hasTotal={hasTotal} />;
  }

  if (hasChartSupport(visualizacao)) {
    return (
      <p className="text-sm text-slate-600 dark:text-slate-400 py-16 text-center">
        Escolha uma opção em “Agrupar por” para ver este relatório como gráfico.
      </p>
    );
  }

  return <RowsTable rows={result.linhas} colunas={colunas} fonteInfo={fonteInfo} />;
}

function hasChartSupport(v: RelatorioVisualizacao) {
  return v === 'barras' || v === 'linha' || v === 'pizza';
}

function GroupTable({ rows, hasTotal }: { rows: GroupRow[]; hasTotal: boolean }) {
  const totalGeral = rows.reduce((s, r) => s + (r.total ?? 0), 0);
  const totalRegistros = rows.reduce((s, r) => s + r.registros, 0);
  return (
    <table className="min-w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200 dark:border-slate-800">
          <th className="text-left py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-400">Grupo</th>
          <th className="text-right py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-400">Registros</th>
          {hasTotal && <th className="text-right py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-400">Total</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
            <td className="py-2 px-3 text-slate-700 dark:text-slate-200">{fmtValue(r.grupo, 'text')}</td>
            <td className="py-2 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{r.registros}</td>
            {hasTotal && <td className="py-2 px-3 text-right tabular-nums text-slate-600 dark:text-slate-300">{fmtValue(r.total, 'number')}</td>}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr className="linha-total">
          <td className="py-2 px-3 text-slate-800 dark:text-slate-100">Total</td>
          <td className="py-2 px-3 text-right tabular-nums">{totalRegistros}</td>
          {hasTotal && <td className="py-2 px-3 text-right tabular-nums">{fmtValue(totalGeral, 'number')}</td>}
        </tr>
      </tfoot>
    </table>
  );
}

function RowsTable({ rows, colunas, fonteInfo }: { rows: Record<string, unknown>[]; colunas: string[]; fonteInfo: FonteInfo | null }) {
  const numericCols = colunas.filter(k => fonteInfo?.colunas[k]?.type === 'number');
  const totals = Object.fromEntries(numericCols.map(k => [k, rows.reduce((s, r) => s + (Number(r[k]) || 0), 0)]));

  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-slate-200 dark:border-slate-800">
            {colunas.map(k => (
              <th key={k} className={`${numericCols.includes(k) ? 'text-right' : 'text-left'} py-2 px-3 text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap`}>
                {fonteInfo?.colunas[k]?.label ?? k}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-slate-100 dark:border-slate-800/60 hover:bg-slate-50 dark:hover:bg-slate-800/40">
              {colunas.map(k => (
                <td key={k} className={`py-2 px-3 whitespace-nowrap ${fonteInfo?.colunas[k]?.type === 'number' ? 'text-right tabular-nums text-slate-600 dark:text-slate-300' : 'text-slate-700 dark:text-slate-200'}`}>
                  {fmtValue(r[k], fonteInfo?.colunas[k]?.type)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {numericCols.length > 0 && (
          <tfoot>
            <tr className="linha-total">
              {colunas.map((k, i) => (
                <td key={k} className={`py-2 px-3 ${numericCols.includes(k) ? 'text-right tabular-nums' : 'text-slate-800 dark:text-slate-100'}`}>
                  {i === 0 ? 'Total' : numericCols.includes(k) ? fmtValue(totals[k], 'number') : ''}
                </td>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

function BarChart({ rows, hasTotal }: { rows: GroupRow[]; hasTotal: boolean }) {
  const values = rows.map(r => (hasTotal ? (r.total ?? 0) : r.registros));
  const max = Math.max(1, ...values);
  return (
    <div className="space-y-3">
      {rows.map((r, i) => (
        <div key={i}>
          <div className="flex items-center justify-between text-xs mb-1">
            <span className="text-slate-700 dark:text-slate-200 truncate">{fmtValue(r.grupo, 'text')}</span>
            <span className="tabular-nums text-slate-500 dark:text-slate-400">{hasTotal ? fmtValue(r.total, 'number') : r.registros}</span>
          </div>
          <div className="h-3 bg-slate-100 dark:bg-slate-800">
            <div
              className="h-full rounded-r bg-brand-600 dark:bg-brand-400"
              style={{ width: `${Math.max(3, ((hasTotal ? (r.total ?? 0) : r.registros) / max) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function LineChart({ rows, hasTotal }: { rows: GroupRow[]; hasTotal: boolean }) {
  const values = rows.map(r => (hasTotal ? (r.total ?? 0) : r.registros));
  const max = Math.max(1, ...values);
  const W = 560, H = 180, PAD = 24;
  const step = rows.length > 1 ? (W - PAD * 2) / (rows.length - 1) : 0;
  const points = values.map((v, i) => {
    const x = PAD + step * i;
    const y = H - PAD - (v / max) * (H - PAD * 2);
    return [x, y] as const;
  });
  const linePath = points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
  const areaPath = `${linePath} L${points[points.length - 1][0]},${H - PAD} L${points[0][0]},${H - PAD} Z`;

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-44">
        <path d={areaPath} fill="rgb(var(--brand-500) / 0.12)" />
        <path d={linePath} fill="none" stroke="rgb(var(--brand-500))" strokeWidth={2} />
        {points.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={3} fill="rgb(var(--brand-600))" />
        ))}
      </svg>
      <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400 mt-1 px-1">
        {rows.map((r, i) => <span key={i} className="truncate max-w-[80px]">{fmtValue(r.grupo, 'text')}</span>)}
      </div>
    </div>
  );
}

function PieChart({ rows, hasTotal }: { rows: GroupRow[]; hasTotal: boolean }) {
  // Até 5 fatias: da quinta em diante tudo vira "Outros", senão as cores se repetem.
  const ordenadas = rows
    .map(r => ({ nome: fmtValue(r.grupo, 'text'), v: hasTotal ? (r.total ?? 0) : r.registros }))
    .sort((a, b) => b.v - a.v);
  const fatias = ordenadas.length <= 5 ? ordenadas : [
    ...ordenadas.slice(0, 4),
    { nome: 'Outros', v: ordenadas.slice(4).reduce((s, r) => s + r.v, 0) },
  ];
  const sum = fatias.reduce((s, f) => s + f.v, 0) || 1;
  let acc = 0;
  const segments = fatias.map((f, i) => {
    const start = (acc / sum) * 360;
    acc += f.v;
    return `${CORES[i]} ${start}deg ${(acc / sum) * 360}deg`;
  });

  return (
    <div className="flex flex-wrap items-center gap-8">
      <div
        aria-hidden
        className="w-40 h-40 rounded-full flex-none"
        style={{ background: `conic-gradient(${segments.join(', ')})` }}
      />
      <ul className="space-y-1.5 text-sm">
        {fatias.map((f, i) => (
          <li key={f.nome} className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-sm flex-none" style={{ backgroundColor: CORES[i] }} />
            <span className="text-slate-700 dark:text-slate-200">{f.nome}</span>
            <span className="text-slate-500 dark:text-slate-400">{((f.v / sum) * 100).toFixed(0)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
