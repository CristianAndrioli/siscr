import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../services/api';
import { fmtBRL } from '../../utils/format';
import { diaLongo, preencherDias, resumirCaixa, type FluxoCaixa } from '../../utils/caixa';
import { hojeLocal } from '../../utils/dataLocal';
import GraficoCaixa, { LegendaCaixa } from '../charts/GraficoCaixa';
import Esqueleto from './Esqueleto';

const PERIODOS = [7, 15, 30, 60];

/** Dia sem o nome da semana: "12 de janeiro". */
const noDia = (dia: string) => diaLongo(dia).split(', ').pop();

/** Resposta direta à pergunta "vai faltar dinheiro?". */
function Leitura({ resumo }: { resumo: ReturnType<typeof resumirCaixa> }) {
  const { primeiroNegativo, menor } = resumo;
  if (primeiroNegativo) {
    return (
      <p className="text-lg leading-7 text-slate-900 dark:text-slate-50 max-w-[60ch]">
        <span className="bg-amber-200 dark:bg-amber-400 dark:text-slate-900 px-1 rounded-sm font-semibold">
          Falta dinheiro a partir de {noDia(primeiroNegativo.dia)}.
        </span>{' '}
        O pior dia é {noDia(menor.dia)}, com {fmtBRL(menor.saldo)}.
      </p>
    );
  }
  return (
    <p className="text-lg leading-7 text-slate-900 dark:text-slate-50 max-w-[60ch]">
      <span className="font-semibold">O caixa cobre todos os vencimentos.</span>{' '}
      {menor.dia === hojeLocal()
        ? 'O saldo não fica abaixo do de hoje em nenhum dia.'
        : `O ponto mais baixo é ${fmtBRL(menor.saldo)}, em ${noDia(menor.dia)}.`}
    </p>
  );
}

export default function PainelCaixa({ atrasados }: { atrasados: number }) {
  const [periodo, setPeriodo] = useState(30);
  const [fluxo, setFluxo] = useState<FluxoCaixa | null>(null);
  const [falhou, setFalhou] = useState(false);

  useEffect(() => {
    let vivo = true;
    setFalhou(false);
    api.get('/tenant/financeiro/fluxo-caixa', { params: { dias: periodo } })
      .then(r => vivo && setFluxo(r.data))
      .catch(() => vivo && setFalhou(true));
    return () => { vivo = false; };
  }, [periodo]);

  const dias = useMemo(() => (fluxo ? preencherDias(fluxo) : []), [fluxo]);
  const resumo = useMemo(() => (dias.length ? resumirCaixa(dias) : null), [dias]);

  return (
    <div className="p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <h2 className="titulo-bloco">Caixa previsto</h2>
        <div className="alternador" role="group" aria-label="Período da previsão">
          {PERIODOS.map(p => (
            <button key={p} type="button" aria-pressed={periodo === p} onClick={() => setPeriodo(p)}>{p} dias</button>
          ))}
        </div>
      </div>

      {falhou ? (
        <p className="text-sm text-slate-600 dark:text-slate-400 py-12">Não foi possível carregar a previsão. Atualize a página para tentar de novo.</p>
      ) : !fluxo || !resumo ? (
        <Esqueleto linhas={8} />
      ) : (
        <>
          <Leitura resumo={resumo} />
          <dl className="grid grid-cols-2 lg:grid-cols-4 gap-y-3 my-4 lg:divide-x divide-slate-200 dark:divide-slate-700/70">
            <Campo rotulo="Saldo hoje" valor={fluxo.saldo_inicial} />
            <Campo rotulo="Entradas previstas" valor={resumo.entradas} tom="text-positive dark:text-positive-dark" />
            <Campo rotulo="Saídas previstas" valor={resumo.saidas} tom="text-negative dark:text-negative-dark" />
            <Campo rotulo={`Saldo em ${periodo} dias`} valor={resumo.final} />
          </dl>
          <GraficoCaixa dias={dias} />
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mt-3">
            <LegendaCaixa />
            <Link to="/financeiro/fluxo-caixa" className="link text-[13px]">Ver dia a dia em tabela</Link>
          </div>
          {atrasados > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-2">
              Títulos em atraso entram na conta como se fossem pagos hoje.
            </p>
          )}
        </>
      )}
    </div>
  );
}

function Campo({ rotulo, valor, tom = '' }: { rotulo: string; valor: number; tom?: string }) {
  return (
    <div className="lg:px-4 lg:first:pl-0">
      <dt className="rotulo">{rotulo}</dt>
      <dd className={`valor ${tom}`}>{fmtBRL(valor)}</dd>
    </div>
  );
}
