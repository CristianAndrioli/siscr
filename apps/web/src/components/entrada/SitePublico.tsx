import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import Marca from '../Marca';

/** Cabeçalho e rodapé das páginas públicas (site, planos e assinatura). */
export default function SitePublico({ children, links }: { children: ReactNode; links?: ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col bg-white dark:bg-slate-900">
      <header className="bg-carbono text-white">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 h-16 flex items-center gap-8">
          <Link to="/" className="flex items-center gap-2.5">
            <Marca sobreEscuro />
            <span className="font-semibold text-lg">SISCR</span>
          </Link>
          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-200 [&_a:hover]:text-white">{links}</nav>
          <div className="ml-auto flex items-center gap-2">
            <Link to="/login" className="h-9 px-3 inline-flex items-center rounded-control text-sm font-medium hover:bg-carbono-claro">Entrar</Link>
            <Link to="/signup" className="h-9 px-4 inline-flex items-center rounded-control bg-white text-carbono text-sm font-medium hover:bg-slate-100">
              Criar conta
            </Link>
          </div>
        </div>
      </header>

      <div className="flex-1">{children}</div>

      <footer className="border-t border-slate-200 dark:border-slate-700">
        <div className="max-w-[1160px] mx-auto px-5 sm:px-8 py-8 flex flex-wrap gap-x-8 gap-y-3 text-sm text-slate-600 dark:text-slate-300">
          <span>© {new Date().getFullYear()} SISCR, LP Software</span>
          <a href="mailto:contato@siscr.com.br" className="hover:underline">contato@siscr.com.br</a>
          <span className="flex gap-6 sm:ml-auto">
            <Link to="/plans" className="hover:underline">Planos</Link>
            <Link to="/login" className="hover:underline">Entrar</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
