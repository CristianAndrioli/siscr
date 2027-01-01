import { Link } from 'react-router-dom';
import { HUB_MODULES, gruposVisiveis } from '../../config/hubConfig';
import { usePermissions } from '../../hooks/usePermissions';
import { useUserPreferences } from '../../hooks/useUserPreferences';
import AccessDenied from '../common/AccessDenied';
import PageContainer from '../common/PageContainer';

/**
 * Índice do módulo: cada grupo é uma coluna com as telas e o que se faz nelas.
 * Dirigido pela config em `config/hubConfig.ts`; para um módulo novo, adicione
 * a entrada lá em vez de criar uma página.
 */
export default function ModuleHub({ moduleKey }: { moduleKey: string }) {
  const mod = HUB_MODULES[moduleKey];
  const { trackRecentItem } = useUserPreferences();
  const { hasModuleAccess } = usePermissions();

  if (!mod) {
    return <p className="py-10 text-center text-sm text-slate-500 dark:text-slate-400">Módulo não encontrado.</p>;
  }

  const groups = gruposVisiveis(mod, hasModuleAccess);
  if (groups.length === 0) {
    return <AccessDenied message="Você não tem acesso a este módulo. Peça ao administrador para ajustar seu perfil." />;
  }

  return (
    <PageContainer className="space-y-5">
      <div>
        <h1 className="titulo-pagina">{mod.label}</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">{mod.description}</p>
      </div>

      <div className="folha" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))' }}>
        {groups.map(group => (
          <section key={group.title} className="p-2">
            <h2 className="titulo-bloco px-2.5 pt-2 pb-1.5">{group.title}</h2>
            <ul>
              {group.items.map(item => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    onClick={() => trackRecentItem({ label: `${mod.label} — ${item.label}`, to: item.to, icon: mod.icon })}
                    className="block px-2.5 py-2 rounded-control hover:bg-brand-50 dark:hover:bg-slate-800 transition-colors"
                  >
                    <span className="block text-sm font-medium text-brand-700 dark:text-brand-300">{item.label}</span>
                    {item.description && <span className="block text-[13px] text-slate-500 dark:text-slate-400">{item.description}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </PageContainer>
  );
}
