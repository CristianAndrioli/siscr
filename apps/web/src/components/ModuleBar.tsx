import { Link, useLocation } from 'react-router-dom';
import { Icon, icons } from './icons';
import Menu, { MENU_ITEM } from './common/Menu';
import { gruposVisiveis, moduleForPath, type HubItem } from '../config/hubConfig';
import { useUserPreferences } from '../hooks/useUserPreferences';
import { usePermissions } from '../hooks/usePermissions';

/** Acima disto as telas do módulo não cabem numa linha e viram um menu por grupo. */
const MAX_LINKS = 8;

const isOn = (pathname: string, to: string) => pathname === to || pathname.startsWith(`${to}/`);

/**
 * Telas do módulo atual numa barra fixa, para trocar de tela sem voltar ao
 * índice do módulo. Módulos grandes (Cadastros, Configurações) mostram um menu
 * por grupo no desktop.
 */
export default function ModuleBar() {
  const { pathname } = useLocation();
  const { trackRecentItem } = useUserPreferences();
  const { hasModuleAccess } = usePermissions();
  const mod = moduleForPath(pathname);

  const groups = mod ? gruposVisiveis(mod, hasModuleAccess) : [];

  if (!mod || groups.length === 0) return null;

  const total = groups.reduce((n, g) => n + g.items.length, 0);
  const asMenus = total > MAX_LINKS;
  const track = (item: HubItem) =>
    trackRecentItem({ label: `${mod.label} — ${item.label}`, to: item.to, icon: mod.icon });

  const linkClass = (active: boolean) =>
    `inline-flex items-center gap-1 h-10 px-2.5 text-[13px] whitespace-nowrap border-b-2 transition-colors ${
      active
        ? 'border-brand-600 dark:border-brand-400 text-slate-900 dark:text-white font-semibold'
        : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-300 dark:hover:border-slate-600'
    }`;

  const links = groups.map((group, i) => (
    <div key={group.title} className={`flex ${i > 0 ? 'ml-1.5 pl-1.5 relative before:absolute before:left-0 before:top-3 before:bottom-3 before:w-px before:bg-slate-300 dark:before:bg-slate-600' : ''}`}>
      {group.items.map(item => (
        <Link
          key={item.to}
          to={item.to}
          onClick={() => track(item)}
          aria-current={isOn(pathname, item.to) ? 'page' : undefined}
          className={linkClass(isOn(pathname, item.to))}
        >
          {item.label}
        </Link>
      ))}
    </div>
  ));

  return (
    <nav
      aria-label={`Telas de ${mod.label}`}
      className="sticky top-12 z-20 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700/70 print:hidden"
    >
      {/* Linha de links: sempre no celular; no desktop, só em módulos que cabem */}
      <div className={`flex px-2.5 lg:px-3.5 overflow-x-auto [scrollbar-width:none] ${asMenus ? 'lg:hidden' : ''}`}>{links}</div>

      {asMenus && (
        <div className="hidden lg:flex px-3.5">
          {groups.map(group => {
            const current = group.items.find(item => isOn(pathname, item.to));
            return (
              <Menu
                key={group.title}
                panelClassName="w-64"
                buttonClassName={linkClass(!!current)}
                label={
                  <>
                    {group.title}
                    {current && <span className="font-normal text-slate-500 dark:text-slate-400">/ {current.label}</span>}
                    <Icon d={icons.chevron} className="w-3 h-3 ml-0.5" />
                  </>
                }
              >
                {group.items.map(item => (
                  <Link key={item.to} to={item.to} onClick={() => track(item)} aria-current={item === current ? 'page' : undefined} className={`${MENU_ITEM} ${item === current ? 'font-semibold text-brand-700 dark:text-brand-300' : ''}`}>
                    {item.label}
                  </Link>
                ))}
              </Menu>
            );
          })}
        </div>
      )}
    </nav>
  );
}
