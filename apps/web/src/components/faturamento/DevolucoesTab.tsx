import { plural } from '../../utils/format';
import { Link } from 'react-router-dom';
import type { ResumoDevolucoes } from '../../services/devolucaoService';
import { fmtBRL } from '../../utils/formatters';

const SITUACAO: Record<string, { rotulo: string; cor: string }> = {
  rascunho: { rotulo: 'Rascunho', cor: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300' },
  pendente_emissao: { rotulo: 'XML gerado', cor: 'bg-brand-100 text-brand-800 dark:bg-brand-900/50 dark:text-brand-200' },
  autorizada: { rotulo: 'Autorizada', cor: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' },
  emitida: { rotulo: 'Autorizada', cor: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-200' },
  cancelada: { rotulo: 'Cancelada', cor: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-200' },
  inutilizada: { rotulo: 'Inutilizada', cor: 'bg-red-100 text-red-700 dark:bg-red-900/50 dark:text-red-200' },
};

const data = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const qtd = (n: number) => (n ? n.toLocaleString('pt-BR', { maximumFractionDigits: 4 }) : '—');

/**
 * Aba "Devoluções" da nota de origem (entrada de compra ou NF-e de venda): as NF-e de devolução
 * emitidas a partir dela e o saldo que ainda pode ser devolvido em cada item.
 */
export function DevolucoesTab({
  resumo,
  podeDevolver,
  onNovaDevolucao,
}: {
  resumo: ResumoDevolucoes;
  podeDevolver?: boolean;
  onNovaDevolucao?: () => void;
}) {
  const temSaldo = resumo.itens.some((i) => i.saldo > 0);
  const emAndamento = resumo.itens.some((i) => i.emAndamento > 0);
  const totalAutorizado = resumo.devolucoes
    .filter((d) => d.status === 'autorizada' || d.status === 'emitida')
    .reduce((s, d) => s + Number(d.valor_total || 0), 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {plural(resumo.devolucoes.length, 'nota de devolução', 'notas de devolução')}, {fmtBRL(totalAutorizado)} autorizados
          {!temSaldo && <span className="ml-2 font-medium text-slate-800 dark:text-slate-100">· nota totalmente devolvida</span>}
        </p>
        {onNovaDevolucao && podeDevolver && temSaldo && (
          <button
            type="button"
            onClick={onNovaDevolucao}
            className="btn-primary h-8 px-3 text-[13px]"
          >
            Nova devolução
          </button>
        )}
      </div>

      <div className="overflow-x-auto border rounded-xl dark:border-slate-700">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 dark:bg-slate-800 text-xs text-slate-500">
            <tr>
              {['NF-e', 'Criada em', 'Autorizada em', 'Itens', 'Situação', 'Valor'].map((h) => (
                <th key={h} className="text-left px-3 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {resumo.devolucoes.map((d) => {
              const s = SITUACAO[d.status] ?? { rotulo: d.status, cor: SITUACAO.rascunho!.cor };
              return (
                <tr key={d.id} className={d.status === 'cancelada' ? 'opacity-60' : ''}>
                  <td className="px-3 py-2">
                    <Link to={`/faturamento/nf-venda/${d.id}`} className="text-brand-600 dark:text-brand-400 hover:underline font-medium">
                      Nº {d.numero ?? '—'}
                      {d.serie ? `/${d.serie}` : ''}
                    </Link>
                  </td>
                  <td className="px-3 py-2 tabular-nums">{data(d.created_at)}</td>
                  <td className="px-3 py-2 tabular-nums">{data(d.data_autorizacao)}</td>
                  <td className="px-3 py-2 tabular-nums">{d.itens}</td>
                  <td className="px-3 py-2">
                    <span className={`inline-flex px-1.5 py-0.5 rounded text-xs font-medium ${s.cor}`}>{s.rotulo}</span>
                  </td>
                  <td className="px-3 py-2 tabular-nums font-medium">{fmtBRL(d.valor_total)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-100 mb-2">Saldo por item</h3>
        <div className="overflow-x-auto border rounded-xl dark:border-slate-700">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 dark:bg-slate-800 text-xs text-slate-500">
              <tr>
                {['#', 'Descrição', 'Qtd. na nota', 'Devolvido', 'Em andamento', 'Saldo'].map((h) => (
                  <th key={h} className="text-left px-3 py-2 font-semibold">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {resumo.itens.map((i) => (
                <tr key={i.nItem}>
                  <td className="px-3 py-2 tabular-nums">{i.nItem}</td>
                  <td className="px-3 py-2 max-w-[260px] truncate" title={i.descricao}>
                    {i.descricao}
                  </td>
                  <td className="px-3 py-2 tabular-nums">
                    {qtd(i.quantidade)} {i.unidade}
                  </td>
                  <td className="px-3 py-2 tabular-nums">{qtd(i.devolvido)}</td>
                  <td className="px-3 py-2 tabular-nums">{qtd(i.emAndamento)}</td>
                  <td className={`px-3 py-2 tabular-nums font-semibold ${i.saldo > 0 ? '' : 'text-slate-400'}`}>{qtd(i.saldo) === '—' ? '0' : qtd(i.saldo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {emAndamento && (
          <p className="text-xs text-slate-500 mt-1">
            "Em andamento" são devoluções ainda não autorizadas: já reservam o saldo. Excluir o rascunho ou cancelar a nota libera a quantidade.
          </p>
        )}
      </div>
    </div>
  );
}
