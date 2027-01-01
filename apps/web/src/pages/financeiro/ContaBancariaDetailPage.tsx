import { useEffect, useState } from 'react';
import { useParams, useSearchParams, Link } from 'react-router-dom';
import Layout from '../../components/Layout';
import { bancarioService, ContaBancaria, ConciliacaoSessao } from '../../services/bancario';
import Voltar from '../../components/common/Voltar';
import Alert from '../../components/common/Alert';
import LoadingSpinner from '../../components/common/LoadingSpinner';
import PageContainer from '../../components/common/PageContainer';
import Resumo from '../../components/common/Resumo';

// ─── Helpers ──────────────────────────────────────────────────────

function fmtCurrency(v: number) {
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function fmtDate(d: string) {
  if (!d) return '';
  const [y, m, day] = d.split('-');
  return `${day}/${m}/${y}`;
}

function fmtDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const TIPO_LABEL: Record<string, string> = {
  corrente:    'Conta corrente',
  poupanca:    'Poupança',
  caixa:       'Caixa',
  investimento:'Investimento',
};

const STATUS_LABEL: Record<string, string> = {
  finalizado: 'Finalizada',
  em_andamento: 'Em andamento',
  cancelado: 'Cancelada',
};

// ─── Main page ────────────────────────────────────────────────────

export function ContaBancariaDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams] = useSearchParams();

  const [conta, setConta] = useState<ContaBancaria | null>(null);
  const [historico, setHistorico] = useState<ConciliacaoSessao[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const successConcId = searchParams.get('conciliacao');
  const ok = searchParams.get('ok');

  useEffect(() => {
    if (!id) return;
    setLoading(true);
    Promise.all([
      bancarioService.getConta(id),
      bancarioService.listConciliacoes(id),
    ]).then(([c, hist]) => {
      setConta(c);
      setHistorico(hist);
    }).catch(() => {
      setError('Não foi possível carregar os dados da conta.');
    }).finally(() => setLoading(false));
  }, [id]);

  if (loading) {
    return (
      <Layout>
        <LoadingSpinner fullScreen text="Carregando a conta…" />
      </Layout>
    );
  }

  if (error || !conta) {
    return (
      <Layout>
        <Voltar to="/financeiro/contas-bancarias">Contas bancárias</Voltar>
        <p className="mt-4 text-slate-700 dark:text-slate-200">{error ?? 'Conta não encontrada.'}</p>
      </Layout>
    );
  }

  const novaConciliacao = `/financeiro/conciliacao/nova?contaId=${conta.id}`;
  const dados = [
    conta.banco_nome,
    conta.agencia && `agência ${conta.agencia}`,
    conta.conta && `conta ${conta.conta}`,
    TIPO_LABEL[conta.tipo] ?? conta.tipo,
  ].filter(Boolean).join(', ');

  return (
    <Layout>
      <PageContainer variant="detail" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <Voltar to="/financeiro/contas-bancarias">Contas bancárias</Voltar>
            <h1 className="titulo-pagina">{conta.nome}</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">{dados}</p>
          </div>
          <Link to={novaConciliacao} className="btn-primary">Conciliar extrato</Link>
        </div>

        {ok && successConcId && <Alert type="success" message="Conciliação finalizada. Os vínculos foram registrados." />}

        <Resumo
          itens={[
            { rotulo: 'Saldo atual', valor: fmtCurrency(conta.saldo_atual) },
            {
              rotulo: 'Última conciliação',
              valor: historico[0] ? fmtDateTime(historico[0].created_at).slice(0, 10) : 'Nenhuma',
            },
            { rotulo: 'Extratos importados', valor: String(historico.length) },
          ]}
        />

        <section className="card overflow-x-auto">
          <h2 className="titulo-bloco px-4 pt-4 pb-3">Conciliações</h2>
          {historico.length === 0 ? (
            <p className="px-4 pb-6 text-sm text-slate-600 dark:text-slate-300">
              Nenhum extrato conciliado ainda. <Link to={novaConciliacao} className="link">Importar um arquivo OFX</Link>
            </p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60 text-left text-xs text-slate-600 dark:text-slate-300">
                  <th className="px-4 py-2 font-medium">Arquivo</th>
                  <th className="px-4 py-2 font-medium">Período</th>
                  <th className="px-4 py-2 font-medium text-right">Vinculados</th>
                  <th className="px-4 py-2 font-medium text-right">Manuais</th>
                  <th className="px-4 py-2 font-medium text-right">Ignorados</th>
                  <th className="px-4 py-2 font-medium text-right">Tratados</th>
                  <th className="px-4 py-2 font-medium">Situação</th>
                </tr>
              </thead>
              <tbody className="text-slate-800 dark:text-slate-100">
                {historico.map((c) => {
                  const tratados = c.itens_conciliados + c.itens_ignorados + c.itens_manuais;
                  return (
                    <tr key={c.id} className="border-t border-slate-200 dark:border-slate-700">
                      <td className="px-4 py-2">
                        {c.arquivo_nome ?? 'Importação manual'}
                        <span className="block text-xs text-slate-600 dark:text-slate-400">{fmtDateTime(c.created_at)}</span>
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">{c.data_inicio && c.data_fim ? `${fmtDate(c.data_inicio)} a ${fmtDate(c.data_fim)}` : '—'}</td>
                      <td className="px-4 py-2 text-right">{c.itens_conciliados}</td>
                      <td className="px-4 py-2 text-right">{c.itens_manuais}</td>
                      <td className="px-4 py-2 text-right">{c.itens_ignorados}</td>
                      <td className="px-4 py-2 text-right">{tratados} de {c.total_itens}</td>
                      <td className="px-4 py-2">
                        <span className={`badge ${c.status === 'finalizado' ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200'}`}>
                          {STATUS_LABEL[c.status] ?? c.status}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
      </PageContainer>
    </Layout>
  );
}

export default ContaBancariaDetailPage;
