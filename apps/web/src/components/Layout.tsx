import { useState, useEffect, ReactNode } from 'react';
import { Link, useNavigate, useLocation } from 'react-router-dom';
import { authService } from '../services/auth';
import { sessionStore } from '../services/sessionStore';
import { usePermissions } from '../hooks/usePermissions';
import { useTheme } from '../hooks/useTheme';
import { useUserPreferences } from '../hooks/useUserPreferences';
import OnboardingEmpresaGate from './OnboardingEmpresaGate';
import SupportChatWidget from './SupportChatWidget';
import CommandPalette from './commandPalette/CommandPalette';
import Marca from './Marca';
import ModuleBar from './ModuleBar';
import Menu, { MENU_ITEM } from './common/Menu';
import { icons, Icon } from './icons';
import { CREATE_ACTIONS, HUB_MODULES, SIDEBAR_SECTIONS, gruposVisiveis, moduleForPath } from '../config/hubConfig';

interface LayoutProps { children: ReactNode }

const SHELL_BUTTON =
  'inline-flex items-center justify-center gap-1.5 h-8 rounded-control text-sm text-white/85 hover:text-white hover:bg-white/10 focus-visible:outline-amber-400 transition-colors';

/**
 * Moldura do sistema: barra superior (busca, lançamento rápido, ajuda e
 * configurações), lateral com os módulos e a conta de quem está logado no
 * rodapé e, abaixo da barra, as telas do módulo atual.
 */
export default function Layout({ children }: LayoutProps) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [supportOpen, setSupportOpen] = useState(false);
  const [permAlert, setPermAlert] = useState<string | null>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { permissions, hasModuleAccess, hasModuleAction } = usePermissions();
  const { isDark, toggleTheme } = useTheme();
  const { updatePrefs } = useUserPreferences();

  const handleToggleTheme = () => {
    updatePrefs({ theme: isDark ? 'light' : 'dark' });
    toggleTheme();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    const fn = (e: Event) => {
      const d = (e as CustomEvent<{ message?: string }>).detail;
      setPermAlert(d?.message || 'Sem permissão para esta ação.');
      window.setTimeout(() => setPermAlert(null), 6000);
    };
    window.addEventListener('siscr:forbidden', fn);
    return () => window.removeEventListener('siscr:forbidden', fn);
  }, []);

  useEffect(() => {
    const status = sessionStore.getTenantStatus();
    if (status && status !== 'active' && !location.pathname.startsWith('/subscription-expired')) {
      navigate('/subscription-expired');
    }
  }, [location.pathname, navigate]);

  const handleLogout = async () => {
    await authService.logout();
    navigate('/login');
  };

  const userName = sessionStore.getUserNome() || 'Usuário';
  const userInitials = userName.split(' ').slice(0, 2).map(n => n[0]).join('').toUpperCase() || 'U';
  const tenantSlug = sessionStore.getTenantSlug() || '';
  const tenantNome = sessionStore.getTenantNome() || tenantSlug;
  const modKey = /Mac|iPhone|iPad/i.test(navigator.platform || '') ? '⌘' : 'Ctrl ';

  const activeModule = moduleForPath(location.pathname)?.key;
  const isActive = (key: string, to: string) => key === activeModule || location.pathname === to;
  const podeConfigurar = gruposVisiveis(HUB_MODULES.configuracoes, hasModuleAccess).length > 0;
  const configurando = activeModule === 'configuracoes';

  const visibleSections = SIDEBAR_SECTIONS
    .map(section => ({
      ...section,
      items: section.items.filter(item => !item.modulo || gruposVisiveis(item.modulo, hasModuleAccess).length > 0),
    }))
    .filter(section => section.items.length > 0);

  const createGroups = CREATE_ACTIONS
    .map(group => ({ ...group, items: group.items.filter(item => hasModuleAction(item.permissionKey, 'change')) }))
    .filter(group => group.items.length > 0);

  const moduleNav = (
    <nav aria-label="Módulos" className="flex-1 overflow-y-auto px-2 py-3">
      {visibleSections.map((section, i) => (
        <ul
          key={section.title}
          aria-label={section.title}
          className={i > 0 ? 'mt-2.5 pt-2.5 border-t border-slate-200 dark:border-slate-800' : ''}
        >
          {section.items.map(item => {
            const active = isActive(item.key, item.to);
            return (
              <li key={item.key}>
                <Link
                  to={item.to}
                  onClick={() => setSidebarOpen(false)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 h-9 px-2.5 rounded-control text-sm transition-colors ${
                    active
                      ? 'bg-brand-100 dark:bg-brand-900/70 text-brand-800 dark:text-brand-100 font-semibold'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/60 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon d={icons[item.icon]} className="w-[18px] h-[18px] flex-none" />
                  <span className="truncate">{item.label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      ))}
    </nav>
  );

  const conta = (
    <div className="flex-none p-2 border-t border-slate-200 dark:border-slate-800">
      <Menu
        side="top"
        ariaLabel={`Conta de ${userName}`}
        buttonClassName="flex w-full items-center gap-2.5 px-2 py-1.5 rounded-control text-left hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors"
        panelClassName="w-full"
        label={
          <>
            <span className="inline-flex items-center justify-center w-8 h-8 flex-none rounded-full bg-carbono text-white text-xs font-semibold">{userInitials}</span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold text-slate-900 dark:text-slate-50">{userName}</span>
              <span className="block truncate text-xs text-slate-500 dark:text-slate-400" title={tenantNome}>{tenantNome}</span>
            </span>
          </>
        }
      >
        <p className="px-3.5 pt-0.5 pb-2 mb-1.5 border-b border-slate-200 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400">{permissions.role_display}</p>
        <Link to="/perfil" onClick={() => setSidebarOpen(false)} className={MENU_ITEM}><Icon d={icons.person} className="w-4 h-4" />Meu perfil</Link>
        <button type="button" onClick={handleToggleTheme} className={MENU_ITEM}>
          <Icon d={isDark ? icons.sun : icons.moon} className="w-4 h-4" />
          {isDark ? 'Usar tema claro' : 'Usar tema escuro'}
        </button>
        <button type="button" onClick={handleLogout} className={MENU_ITEM}><Icon d={icons.logout} className="w-4 h-4" />Sair</button>
      </Menu>
    </div>
  );

  return (
    <div className="min-h-screen bg-white dark:bg-slate-900">
      <OnboardingEmpresaGate />

      <header className="sticky top-0 z-40 h-12 flex items-center gap-2 px-2.5 lg:px-3.5 bg-carbono text-white print:hidden">
        <button type="button" aria-label="Abrir menu" onClick={() => setSidebarOpen(true)} className={`${SHELL_BUTTON} lg:hidden w-9`}>
          <Icon d={icons.menu} className="w-5 h-5" />
        </button>

        <Link to="/app" className="flex items-center gap-2 flex-none rounded-control focus-visible:outline-amber-400" aria-label="SISCR, ir para o início">
          <Marca className="w-7 h-7" sobreEscuro />
          <span className="hidden sm:inline text-[15px] font-bold tracking-tight">SISCR</span>
        </Link>

        <div className="flex-1 flex justify-end lg:justify-center min-w-0">
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="inline-flex items-center gap-2 h-8 px-2.5 lg:w-full lg:max-w-md rounded-control bg-carbono-claro border border-carbono-linha text-sm text-white/75 hover:text-white hover:border-white/40 focus-visible:outline-amber-400 transition-colors"
          >
            <Icon d={icons.search} className="w-4 h-4 flex-none" />
            <span className="hidden md:inline truncate">Buscar telas e ações</span>
            <kbd className="hidden lg:inline ml-auto font-sans text-xs text-white/60">{modKey}K</kbd>
          </button>
        </div>

        {createGroups.length > 0 && (
          <Menu
            align="right"
            ariaLabel="Novo lançamento"
            buttonClassName="inline-flex items-center gap-1.5 h-8 px-2.5 sm:pr-3 rounded-control bg-white text-carbono text-sm font-semibold hover:bg-slate-100 focus-visible:outline-amber-400 transition-colors"
            label={<><Icon d={icons.plus} className="w-4 h-4" /><span className="hidden sm:inline">Novo</span></>}
            panelClassName="w-64 max-h-[calc(100vh-5rem)] overflow-y-auto"
          >
            {createGroups.map((group, i) => (
              <div key={group.title} className={i > 0 ? 'mt-1.5 pt-1.5 border-t border-slate-200 dark:border-slate-700' : ''}>
                <p className="px-3.5 py-1 text-xs text-slate-500 dark:text-slate-400">{group.title}</p>
                {group.items.map(item => <Link key={item.to} to={item.to} className={MENU_ITEM}>{item.label}</Link>)}
              </div>
            ))}
          </Menu>
        )}

        <button type="button" onClick={() => setSupportOpen(v => !v)} aria-expanded={supportOpen} className={`${SHELL_BUTTON} px-2`}>
          <Icon d={icons.help} className="w-5 h-5" />
          <span className="hidden xl:inline">Ajuda</span>
        </button>

        {podeConfigurar && (
          <Link
            to="/configuracoes"
            aria-label="Configurações"
            title="Configurações"
            aria-current={configurando ? 'page' : undefined}
            className={`${SHELL_BUTTON} w-9 flex-none ${configurando ? 'bg-white/15 text-white' : ''}`}
          >
            <Icon d={icons.gear} className="w-5 h-5" />
          </Link>
        )}
      </header>

      <div className="flex">
        <aside className="hidden lg:flex flex-col w-52 flex-none sticky top-12 h-[calc(100vh-3rem)] bg-slate-50 dark:bg-slate-950 border-r border-slate-200 dark:border-slate-800 print:hidden">
          {moduleNav}
          {conta}
        </aside>

        {sidebarOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex print:hidden" role="dialog" aria-modal="true" aria-label="Menu">
            <div className="w-64 flex flex-col bg-slate-50 dark:bg-slate-950 shadow-pop">
              <div className="h-12 flex-none flex items-center justify-between pl-3.5 pr-1.5 bg-carbono text-white">
                <span className="text-sm font-semibold">Menu</span>
                <button type="button" aria-label="Fechar menu" onClick={() => setSidebarOpen(false)} className={`${SHELL_BUTTON} w-9`}>
                  <Icon d={icons.close} className="w-5 h-5" />
                </button>
              </div>
              {moduleNav}
              {conta}
            </div>
            <button type="button" aria-label="Fechar menu" tabIndex={-1} className="flex-1 bg-slate-950/50" onClick={() => setSidebarOpen(false)} />
          </div>
        )}

        <div className="flex-1 min-w-0">
          <ModuleBar />

          {permAlert && (
            <div role="alert" className="mx-4 mt-4 lg:mx-6 px-4 py-3 rounded-card border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950 text-amber-900 dark:text-amber-200 text-sm font-medium">
              {permAlert}
            </div>
          )}

          <main className="p-4 lg:px-6 lg:py-5">{children}</main>
        </div>
      </div>

      <SupportChatWidget open={supportOpen} onClose={() => setSupportOpen(false)} />
      <CommandPalette open={commandPaletteOpen} onClose={() => setCommandPaletteOpen(false)} />
    </div>
  );
}
