import { plural } from '../../utils/format';
import { useState, useEffect, useCallback } from 'react';
import api from '../../services/api';
import { usePermissions } from '../../hooks/usePermissions';
import { PerfisPersonalizadosSection } from './PerfisPersonalizadosSection';

type Role = 'admin' | 'manager' | 'user' | 'viewer';

const ROLES: { role: Role; label: string; description: string }[] = [
  { role: 'admin', label: 'Administrador', description: 'Acesso completo ao sistema, incluindo configurações, usuários e todas as funcionalidades.' },
  { role: 'manager', label: 'Gerente', description: 'Acesso a todos os módulos operacionais (CRM, Vendas, Compras, Estoque, Financeiro e Cadastros). Não pode acessar configurações do sistema.' },
  { role: 'user', label: 'Usuário', description: 'Acesso aos módulos operacionais com permissão de criar e editar registros. Sem acesso a exclusão ou relatórios avançados.' },
  { role: 'viewer', label: 'Visualizador', description: 'Somente leitura. Pode visualizar todos os registros mas não pode criar, editar ou excluir.' },
];

const MODULOS = [
  { id: 'cadastros', label: 'Cadastros', desc: 'Pessoas, Produtos, Serviços' },
  { id: 'financeiro', label: 'Financeiro', desc: 'Contas a pagar, contas a receber, dashboard' },
  { id: 'faturamento', label: 'CRM, Vendas e Compras', desc: 'Funil, cotações, pedidos, notas emitidas e de entrada' },
  { id: 'estoque', label: 'Estoque', desc: 'Posição, movimentações, transferências, locais' },
  { id: 'configuracoes', label: 'Configurações', desc: 'Usuários, empresas, filiais, permissões' },
];

const PERM_MAP: Record<Role, Record<string, { ver: boolean; editar: boolean }>> = {
  admin: Object.fromEntries(MODULOS.map(m => [m.id, { ver: true, editar: true }])),
  manager: {
    cadastros: { ver: true, editar: true },
    financeiro: { ver: true, editar: true },
    faturamento: { ver: true, editar: true },
    estoque: { ver: true, editar: true },
    configuracoes: { ver: false, editar: false },
  },
  user: {
    cadastros: { ver: true, editar: true },
    financeiro: { ver: true, editar: true },
    faturamento: { ver: true, editar: true },
    estoque: { ver: true, editar: true },
    configuracoes: { ver: false, editar: false },
  },
  viewer: Object.fromEntries(
    MODULOS.map((m) => [
      m.id,
      m.id === 'configuracoes' ? { ver: false, editar: false } : { ver: true, editar: false },
    ])
  ),
};

interface Usuario {
  id: string;
  email: string;
  nome: string;
  role: Role;
  ativo: number;
  custom_role_id?: string | null;
  custom_role_nome?: string | null;
}

type TabKey = 'sistema' | 'personalizados';

export function PermissoesPage() {
  const { refresh: refreshPermissions } = usePermissions();
  const [tab, setTab] = useState<TabKey>('sistema');
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [loading, setLoading] = useState(true);
  const [showUsers, setShowUsers] = useState<Role | null>(null);
  const [changingRole, setChangingRole] = useState<{ userId: string; newRole: Role } | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const isAdmin =
    (() => {
      try {
        return JSON.parse(localStorage.getItem('user') || '{}').role === 'admin';
      } catch {
        return false;
      }
    })();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.get('/tenant/info/usuarios');
      setUsuarios(res.data.usuarios ?? []);
    } catch { /* silent */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);

  const usersWithRole = (role: Role) => usuarios.filter(u => u.role === role);

  const applyRoleChange = async () => {
    if (!changingRole) return;
    setSaving(true);
    try {
      const body: { role: Role; customRoleId?: null } = { role: changingRole.newRole };
      if (changingRole.newRole === 'admin') body.customRoleId = null;
      await api.put(`/tenant/info/usuarios/${changingRole.userId}`, body);
      setMsg({ type: 'success', text: 'Perfil atualizado com sucesso.' });
      setChangingRole(null);
      load();
      refreshPermissions();
    } catch {
      setMsg({ type: 'error', text: 'Erro ao atualizar perfil.' });
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (msg) { const t = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(t); }
  }, [msg]);

  return (
    <div className="space-y-8 max-w-4xl">
      <div>
        <h1 className="titulo-pagina">Permissões</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Perfis de acesso e o que cada um pode fazer no sistema</p>
      </div>

      <div className="flex gap-2 border-b border-slate-200 dark:border-slate-800 pb-px">
        {(
          [
            ['sistema', 'Perfis do sistema'],
            ['personalizados', 'Perfis personalizados'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg border-b-2 -mb-px transition-colors ${
              tab === k
                ? 'border-brand-600 text-brand-700 dark:text-brand-300 bg-slate-50 dark:bg-slate-800/80'
                : 'border-transparent text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'personalizados' && (
        <PerfisPersonalizadosSection isAdmin={isAdmin} onChanged={refreshPermissions} />
      )}

      {tab === 'sistema' && (
        <>
      {msg && (
        <div className={`px-4 py-3 rounded-lg text-sm border ${msg.type === 'success' ? 'bg-emerald-50 dark:bg-emerald-950 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300' : 'bg-red-50 dark:bg-red-950 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'}`}>
          {msg.text}
        </div>
      )}

      <div className="space-y-4">
        {ROLES.map(({ role, label, description }) => {
          const roleUsers = usersWithRole(role);
          const isOpen = showUsers === role;
          const perms = PERM_MAP[role];

          return (
            <div key={role} className="card overflow-hidden">
              <div className="px-5 py-4">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <h2 className="titulo-bloco">{label}</h2>
                    <span className="text-xs text-slate-500 dark:text-slate-400">
                      {loading ? '...' : plural(roleUsers.length, 'usuário')}
                    </span>
                  </div>
                  {roleUsers.length > 0 && (
                    <button onClick={() => setShowUsers(isOpen ? null : role)} className="text-xs text-brand-600 dark:text-brand-400 hover:underline font-medium">
                      {isOpen ? 'Ocultar usuários' : 'Ver usuários'}
                    </button>
                  )}
                </div>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-2">{description}</p>
              </div>

              <div className="px-5 py-4">
                <table className="w-full text-xs">
                  <thead>
                    <tr>
                      <th className="text-left text-slate-500 dark:text-slate-400 font-medium pb-2 w-40">Módulo</th>
                      {['Visualizar', 'Criar/Editar'].map(h => (
                        <th key={h} className="text-center text-slate-500 dark:text-slate-400 font-medium pb-2 w-24">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {MODULOS.map(m => (
                      <tr key={m.id}>
                        <td className="py-1.5 pr-4">
                          <p className="font-medium text-slate-700 dark:text-slate-300">{m.label}</p>
                          <p className="text-slate-500 dark:text-slate-400">{m.desc}</p>
                        </td>
                        <td className="text-center py-1.5">
                          {perms[m.id]?.ver
                            ? <svg className="w-4 h-4 text-emerald-500 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                            : <svg className="w-4 h-4 text-slate-300 dark:text-slate-600 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>}
                        </td>
                        <td className="text-center py-1.5">
                          {perms[m.id]?.editar
                            ? <svg className="w-4 h-4 text-emerald-500 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" /></svg>
                            : <svg className="w-4 h-4 text-slate-300 dark:text-slate-600 mx-auto" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {isOpen && roleUsers.length > 0 && (
                <div className="border-t border-slate-100 dark:border-slate-800 px-5 py-3">
                  <h2 className="titulo-bloco mb-2">Usuários com este perfil</h2>
                  <div className="space-y-1.5">
                    {roleUsers.map(u => (
                      <div key={u.id} className="flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <div className="w-6 h-6 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 flex items-center justify-center text-xs font-semibold">
                            {u.nome.charAt(0).toUpperCase()}
                          </div>
                          <span className="text-sm text-slate-700 dark:text-slate-300">{u.nome}</span>
                          <span className="text-xs text-slate-500 dark:text-slate-400">{u.email}</span>
                        </div>
                        <select
                          value={u.role}
                          onChange={e => setChangingRole({ userId: u.id, newRole: e.target.value as Role })}
                          className="input h-8 px-2 w-auto text-xs"
                        >
                          {ROLES.map(r => <option key={r.role} value={r.role}>{r.label}</option>)}
                        </select>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-xl px-5 py-4 text-sm text-amber-700 dark:text-amber-300">
        <strong>Nota:</strong> As permissões exibidas refletem o comportamento padrão do sistema por perfil. Para permissões por módulo sob medida, use a aba <strong>Perfis personalizados</strong> e atribua o perfil em <strong>Usuários</strong>.
      </div>
        </>
      )}

      {/* Confirm role change */}
      {changingRole && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-pop p-6 w-full max-w-sm space-y-4">
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Alterar perfil?</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              O usuário receberá o perfil de <strong>{ROLES.find(r => r.role === changingRole.newRole)?.label}</strong> imediatamente.
            </p>
            <div className="flex gap-3">
              <button onClick={() => setChangingRole(null)} className="btn-secondary flex-1">Cancelar</button>
              <button onClick={applyRoleChange} disabled={saving} className="btn-primary flex-1">{saving ? 'Salvando...' : 'Confirmar'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default PermissoesPage;
