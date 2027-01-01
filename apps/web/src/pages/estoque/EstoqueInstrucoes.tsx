import type { ReactNode } from 'react';

const PASSOS: [string, string][] = [
  ['Cadastre os locais', 'Depósito, loja, veículo. É opcional: sem locais, tudo fica no GERAL.'],
  ['Registre o saldo inicial', 'Em Movimentações, lance uma entrada com a quantidade de cada produto em cada local.'],
  ['Registre o dia a dia', 'Cada venda ou consumo é uma saída no local de onde o produto saiu.'],
  ['Transfira entre locais', 'Para abastecer a loja a partir do depósito, use Transferências.'],
  ['Confira e ajuste', 'Depois da contagem física, lance um ajuste para corrigir a diferença.'],
];

export function EstoqueInstrucoes() {
  return (
    <div className="max-w-3xl space-y-5 text-[15px] leading-6 text-slate-700 dark:text-slate-200">
      <div>
        <h1 className="titulo-pagina">Como funciona o estoque</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">Locais, movimentações e transferências.</p>
      </div>

      <section className="card p-6">
        <h2 className="titulo-bloco">Por onde começar</h2>
        <ol className="mt-3">
          {PASSOS.map(([titulo, desc], i) => (
            <li key={titulo} className="grid grid-cols-[24px_1fr] py-2.5 border-t border-slate-200 dark:border-slate-700">
              <span className="text-slate-500 dark:text-slate-400">{i + 1}</span>
              <span><strong className="font-semibold text-slate-900 dark:text-slate-50">{titulo}.</strong> {desc}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="card p-6 space-y-3">
        <h2 className="titulo-bloco">Locais e posição atual</h2>
        <p>O mesmo produto pode estar em vários locais, cada um com o seu saldo. A tela Posição atual soma tudo o que foi lançado e mostra o saldo por local.</p>
        <Tabela
          cabeca={['Caneta azul', 'Saldo']}
          linhas={[['GERAL', '50'], ['LOJA-CENTRO', '20'], ['DEPOSITO', '130']]}
          total={['Total', '200']}
        />
        <p>Saldo zero ou negativo aparece em vermelho.</p>
      </section>

      <section className="card p-6 space-y-3">
        <h2 className="titulo-bloco">Movimentações</h2>
        <Tabela
          cabeca={['Tipo', 'O que faz', 'Quando usar']}
          linhas={[
            ['Entrada', 'Aumenta o saldo', 'Compra, recebimento, devolução de cliente'],
            ['Saída', 'Diminui o saldo', 'Venda, consumo interno, devolução ao fornecedor'],
            ['Ajuste', 'Soma ou subtrai', 'Correção depois do inventário'],
          ]}
        />
        <p>Uma movimentação registrada não pode ser editada nem excluída, para manter o histórico. Se errou, lance um ajuste.</p>
      </section>

      <section className="card p-6 space-y-3">
        <h2 className="titulo-bloco">Transferências</h2>
        <p>Movem o produto de um local para outro de uma vez só. O total da empresa não muda.</p>
        <Tabela
          cabeca={['Transferência de 10 canetas', 'Movimento']}
          linhas={[['DEPOSITO', '−10'], ['LOJA-CENTRO', '+10']]}
          total={['Total', '0']}
        />
        <p>Se o saldo na origem não for suficiente, a transferência é bloqueada.</p>
      </section>
    </div>
  );
}

function Tabela({ cabeca, linhas, total }: { cabeca: string[]; linhas: string[][]; total?: string[] }) {
  const numerica = cabeca.length === 2;
  const celula = (i: number): string => `py-1.5 pr-4 ${numerica && i === 1 ? 'text-right pr-0' : ''}`;
  const linha = (c: ReactNode[]) => c.map((v, i) => <td key={i} className={celula(i)}>{v}</td>);
  return (
    <table className={`text-sm w-full ${numerica ? 'max-w-sm' : ''}`}>
      <thead>
        <tr className="border-b border-slate-300 dark:border-slate-600 text-left text-slate-600 dark:text-slate-300">
          {cabeca.map((c, i) => <th key={c} className={`font-medium ${celula(i)}`}>{c}</th>)}
        </tr>
      </thead>
      <tbody>
        {linhas.map((l) => <tr key={l[0]} className="border-b border-slate-200 dark:border-slate-700">{linha(l)}</tr>)}
      </tbody>
      {total && <tfoot><tr className="linha-total">{linha(total)}</tr></tfoot>}
    </table>
  );
}

export default EstoqueInstrucoes;
