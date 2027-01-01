import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Marca from '../Marca';
import Vias from './Vias';

interface Props {
  titulo: string;
  descricao?: ReactNode;
  /** Painel com a ilustração à direita. Só no login e no cadastro. */
  painel?: boolean;
  children?: ReactNode;
  rodape?: ReactNode;
}

/** Moldura das telas fora do sistema: login, cadastro, senha, pagamento e avisos. */
export default function TelaEntrada({ titulo, descricao, painel = false, children, rodape }: Props) {
  return (
    <div className={`min-h-screen bg-white dark:bg-slate-900 ${painel ? 'lg:grid lg:grid-cols-[minmax(440px,1fr)_1.25fr]' : ''}`}>
      <div className="min-h-screen flex flex-col px-6 sm:px-10 py-6">
        <Link to="/" className="flex items-center gap-2.5 w-fit text-slate-900 dark:text-white">
          <Marca className="w-8 h-8" />
          <span className="font-semibold text-lg">SISCR</span>
        </Link>

        <main className="flex-1 flex items-center justify-center py-10">
          <div className="w-full max-w-[400px]">
            <h1 className="text-[26px] leading-8 font-semibold text-slate-900 dark:text-slate-50">{titulo}</h1>
            {descricao && <div className="mt-2 text-[15px] leading-6 text-slate-600 dark:text-slate-300">{descricao}</div>}
            {children && <div className="mt-7">{children}</div>}
            {rodape && (
              <div className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-700 text-sm text-slate-600 dark:text-slate-300">
                {rodape}
              </div>
            )}
          </div>
        </main>

        <p className="text-xs text-slate-500 dark:text-slate-400">© {new Date().getFullYear()} SISCR, LP Software</p>
      </div>

      {painel && (
        <aside className="hidden lg:flex flex-col justify-center bg-carbono text-white px-12 xl:px-20 py-14 overflow-hidden">
          <div className="w-full max-w-[560px] mx-auto">
            <p className="text-[32px] leading-[1.15] font-semibold [font-stretch:88%] max-w-[16ch]">
              Você emite a nota. O SISCR preenche o resto.
            </p>
            <p className="mt-4 text-[15px] leading-6 text-slate-300 max-w-[46ch]">
              Ao faturar, o estoque é baixado e a conta a receber já fica lançada.
            </p>
            <Vias className="mt-12" />
          </div>
        </aside>
      )}
    </div>
  );
}

/** Mensagem de erro dos formulários de entrada. */
export function ErroEntrada({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="mb-5 px-3 py-2.5 rounded-control border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-sm text-red-800 dark:text-red-200">
      {children}
    </p>
  );
}

/** Espera de tela cheia, usada enquanto a sessão ou o pagamento é conferido. */
export function Espera({ texto }: { texto: string }) {
  return (
    <div role="status" className="min-h-screen flex flex-col items-center justify-center gap-3 bg-white dark:bg-slate-900">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-slate-200 dark:border-slate-700 border-t-brand-600 dark:border-t-brand-400" />
      <p className="text-sm text-slate-600 dark:text-slate-300">{texto}</p>
    </div>
  );
}
