import type { ReactNode } from 'react';

export interface ItemResumo {
  rotulo: string;
  valor: ReactNode;
  detalhe?: ReactNode;
  /** Cor só quando o número pede leitura rápida: dinheiro que entra, que sai ou atraso. */
  tom?: 'entrada' | 'saida';
  /** Com `onClick` a célula vira filtro da lista abaixo; `ativo` marca o filtro em uso. */
  onClick?: () => void;
  ativo?: boolean;
}

const TOM = {
  entrada: 'text-positive dark:text-positive-dark',
  saida: 'text-negative dark:text-negative-dark',
};

/** Faixa de totais no topo das listagens: células que dividem a mesma linha. */
export default function Resumo({ itens, className = '' }: { itens: ItemResumo[]; className?: string }) {
  return (
    <div className={`folha ${className}`} style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
      {itens.map(({ rotulo, valor, detalhe, tom, onClick, ativo }) => {
        const conteudo = (
          <>
            <span className="rotulo block">{rotulo}</span>
            <span className={`valor block ${tom ? TOM[tom] : ''}`}>{valor}</span>
            {detalhe && <span className="block text-xs text-slate-500 dark:text-slate-400 mt-0.5">{detalhe}</span>}
          </>
        );
        return onClick ? (
          <button
            key={rotulo}
            type="button"
            onClick={onClick}
            aria-pressed={!!ativo}
            className={`celula text-left transition-colors focus-visible:-outline-offset-2 ${
              ativo
                ? 'bg-brand-50 dark:bg-brand-900/40 shadow-[inset_0_-2px_0_rgb(var(--brand-600))]'
                : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
            }`}
          >
            {conteudo}
          </button>
        ) : (
          <div key={rotulo} className="celula">{conteudo}</div>
        );
      })}
    </div>
  );
}
