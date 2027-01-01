import { useEffect, useMemo, useState } from 'react';
import Layout from '../../components/Layout';
import PageContainer from '../../components/common/PageContainer';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import GraficoCaixa, { LegendaCaixa } from '../../components/charts/GraficoCaixa';
import Esqueleto from '../../components/home/Esqueleto';
import api from '../../services/api';
import { fmtBRL } from '../../utils/format';
import { diaRelativo, preencherDias, resumirCaixa, type FluxoCaixa } from '../../utils/caixa';

const PERIODOS = [30, 60, 90];

export default function FluxoCaixaPage() {
  const [periodo, setPeriodo] = useState(30);
  const [fluxo, setFluxo] = useState<FluxoCaixa | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    setError('');
    api.get('/tenant/financeiro/fluxo-caixa', { params: { dias: periodo } })
      .then(r => vivo && setFluxo(r.data))
      .catch(() => vivo && setError('Não foi possível carregar a previsão. Atualize a página para tentar de novo.'));
    return () => { vivo = false; };
  }, [periodo]);

  const dias = useMemo(() => (fluxo ? preencherDias(fluxo) : []), [fluxo]);
  const resumo = useMemo(() => (dias.length ? resumirCaixa(dias) : null), [dias]);
  const serie = fluxo?.serie ?? [];

  return (
    <Layout>
      <PageContainer variant="list" className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="titulo-pagina">Fluxo de caixa</h1>
            <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">
              Saldo das contas bancárias mais o que há para receber e para pagar. Títulos em atraso contam como se fossem pagos hoje.
            </p>
          </div>
          <div className="alternador" role="group" aria-label="Período da previsão">
            {PERIODOS.map(p => (
              <button key={p} type="button" aria-pressed={periodo === p} onClick={() => setPeriodo(p)}>{p} dias</button>
            ))}
          </div>
        </div>

        <Alert type="error" message={error} className="mb-0" />

        {!error && (!fluxo || !resumo) ? <Esqueleto linhas={10} /> : null}
        {fluxo && resumo && (
          <>
            <Resumo
              itens={[
                { rotulo: 'Saldo hoje', valor: fmtBRL(fluxo.saldo_inicial) },
                { rotulo: 'Entradas previstas', valor: fmtBRL(resumo.entradas), tom: 'entrada' },
                { rotulo: 'Saídas previstas', valor: fmtBRL(resumo.saidas), tom: 'saida' },
                { rotulo: 'Menor saldo no período', valor: fmtBRL(resumo.menor.saldo), detalhe: diaRelativo(resumo.menor.dia), tom: resumo.menor.saldo < 0 ? 'saida' : undefined },
                { rotulo: `Saldo em ${periodo} dias`, valor: fmtBRL(resumo.final) },
              ]}
            />

            <section className="card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <h2 className="titulo-bloco">Saldo dia a dia</h2>
                <LegendaCaixa />
              </div>
              <GraficoCaixa dias={dias} />
            </section>

            <section className="card overflow-x-auto">
              <h2 className="titulo-bloco px-5 pt-4 pb-2">Dias com movimento</h2>
              {serie.length === 0 ? (
                <p className="text-sm text-slate-600 dark:text-slate-400 px-5 pb-5">Nenhuma conta em aberto vence neste período.</p>
              ) : (
                <table className="w-full text-sm min-w-[520px]">
                  <thead>
                    <tr className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 border-y border-slate-200 dark:border-slate-700 [&>th]:font-medium [&>th]:h-9 [&>th]:px-5">
                      <th className="text-left">Data</th>
                      <th className="text-right">Entradas</th>
                      <th className="text-right">Saídas</th>
                      <th className="text-right">Saldo</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 [&_td]:px-5 [&_td]:py-2">
                    {serie.map(d => (
                      <tr key={d.dia}>
                        <td>{diaRelativo(d.dia)}</td>
                        <td className="text-right text-positive dark:text-positive-dark">{d.entradas > 0 ? fmtBRL(d.entradas) : ''}</td>
                        <td className="text-right text-negative dark:text-negative-dark">{d.saidas > 0 ? fmtBRL(d.saidas) : ''}</td>
                        <td className={`text-right font-medium ${d.saldo_acumulado < 0 ? 'text-negative dark:text-negative-dark' : 'text-slate-900 dark:text-slate-100'}`}>{fmtBRL(d.saldo_acumulado)}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="linha-total [&>td]:px-5 [&>td]:py-2">
                      <td>Total do período</td>
                      <td className="text-right">{fmtBRL(resumo.entradas)}</td>
                      <td className="text-right">{fmtBRL(resumo.saidas)}</td>
                      <td className="text-right">{fmtBRL(resumo.final)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </section>
          </>
        )}
      </PageContainer>
    </Layout>
  );
}
