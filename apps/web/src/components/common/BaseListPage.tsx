import { ReactNode } from 'react';
import { icons, Icon } from '../icons';
import PageContainer from './PageContainer';

interface BaseListPageProps {
  title: string;
  description?: string;
  /** Badge opcional ao lado do título (ex.: "DEV"). */
  badge?: string;
  /** Mostra o aviso de tela em desenvolvimento acima do título. */
  dev?: boolean;
  /** Se informado, mostra o botão secundário "Exportar" no header. */
  onExport?: () => void;
  children: ReactNode;
}

/**
 * Moldura compartilhada por todas as telas de listagem/cadastro: título +
 * badge opcional + ação Exportar, banner de "em desenvolvimento", e o
 * conteúdo da tela (busca própria da página + `SmartGrid`) como children.
 * Não substitui o `SmartGrid` — ele já resolve toolbar/paginação/colunas.
 */
export default function BaseListPage({ title, description, badge, dev, onExport, children }: BaseListPageProps) {
  return (
    <PageContainer variant="list" className="space-y-4">
      {dev && (
        <p role="status" className="px-4 py-2.5 rounded-card bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-100 text-sm">
          Esta tela ainda está em desenvolvimento e pode mostrar dados parciais.
        </p>
      )}

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="titulo-pagina">{title}</h1>
            {badge && (
              <span className="badge bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300">{badge}</span>
            )}
          </div>
          {description && <p className="text-sm text-slate-600 dark:text-slate-400 mt-0.5">{description}</p>}
        </div>

        {onExport && (
          <button type="button" onClick={onExport} className="btn-secondary">
            <Icon d={icons.download} className="w-4 h-4" />
            Exportar
          </button>
        )}
      </div>

      {children}
    </PageContainer>
  );
}
