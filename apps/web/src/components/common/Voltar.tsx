import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

/** Link de retorno acima do título. O texto é o nome da tela de destino. */
export default function Voltar({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      className="w-fit flex items-center gap-1.5 mb-1 text-[13px] text-slate-600 dark:text-slate-400 hover:text-brand-700 dark:hover:text-brand-300"
    >
      <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
      </svg>
      {children}
    </Link>
  );
}
