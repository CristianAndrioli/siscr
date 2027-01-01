import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import Resumo from '../../components/common/Resumo';
import Alert from '../../components/common/Alert';
import api from '../../services/api';
import { authService } from '../../services/auth';
import { formatApiError } from '../../utils/helpers';

const fmtDate = (s?: string) => (s ? new Date(s).toLocaleDateString('pt-BR') : '—');

type Role = 'admin' | 'manager' | 'user' | 'viewer';

const ROLE_LABEL: Record<Role, string> = {
  admin: 'Administrador',
  manager: 'Gerente',
  user: 'Usuário',
  viewer: 'Visualizador',
};
const ROLE_STYLE: Record<Role, string> = {
  admin: 'bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300',
  manager: 'bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300',
  user: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  viewer: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};

interface Usuario {
  id: string;
  email: string;
  nome: string;
  role: Role;
  ativo: number;
  created_at: string;
  custom_role_id?: string | null;
  custom_role_nome?: string | null;
}

export function UsuariosPage() {
  const navigate = useNavigate();
  const [usuarios, setUsuarios] = useState<Usuario[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<string | null>(null);
  const [busca, setBusca] = useState('');
  const currentUserId = authService.getLocalUser()?.id;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await api.get('/tenant/info/usuarios');
      setUsuarios(res.data.usuarios ?? []);
    } catch {
      setError('Erro ao carregar usuários.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleDelete = async (id: string) => {
    try {
      await api.delete(`/tenant/info/usuarios/${id}`);
      setDeleteConfirm(null);
      load();
    } catch (err: unknown) {
      setError(formatApiError(err, 'Erro ao excluir.'));
    }
  };

  const filtered = usuarios.filter(
    (u) =>
      !busca ||
      u.nome.toLowerCase().includes(busca.toLowerCase()) ||
      u.email.toLowerCase().includes(busca.toLowerCase()),
  );

  const ativos = usuarios.filter((u) => u.ativo === 1).length;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="titulo-pagina">Usuários</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Quem entra no sistema e o que cada pessoa pode ver e alterar
          </p>
        </div>
        <button
          onClick={() => navigate('/configuracoes/usuarios/novo')}
          className="btn-primary"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          Novo usuário
        </button>
      </div>

      <Resumo
        itens={[
          { rotulo: 'Usuários', valor: usuarios.length },
          { rotulo: 'Ativos', valor: ativos },
          { rotulo: 'Inativos', valor: usuarios.length - ativos },
        ]}
      />

      <Alert type="error" message={error} className="mb-0" />

      <input
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
        placeholder="Buscar por nome ou e-mail..."
        className="input max-w-sm"
      />

      <div className="card overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center py-16">
            <svg className="animate-spin w-7 h-7 text-brand-500" fill="none" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path
                className="opacity-75"
                fill="currentColor"
                d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
              />
            </svg>
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 text-slate-500 dark:text-slate-400 text-sm">
            Nenhum usuário encontrado.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50">
                {['Usuário', 'E-mail', 'Perfil', 'Permissão extra', 'Status', 'Desde', ''].map((h) => (
                  <th
                    key={h}
                    className="text-left px-4 py-2 text-xs font-medium text-slate-500 dark:text-slate-400"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.map((u) => (
                <tr key={u.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors">
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-full bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300 flex items-center justify-center text-xs font-semibold flex-none">
                        {u.nome.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <p className="font-medium text-slate-800 dark:text-slate-100">{u.nome}</p>
                        {u.id === currentUserId && (
                          <span className="text-xs text-brand-500 font-medium">Você</span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400">{u.email}</td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${ROLE_STYLE[u.role]}`}
                    >
                      {ROLE_LABEL[u.role]}
                    </span>
                  </td>
                  <td
                    className="px-4 py-2 text-xs text-slate-500 dark:text-slate-400 max-w-[140px] truncate"
                    title={u.custom_role_nome ?? ''}
                  >
                    {u.role === 'admin' ? '—' : u.custom_role_nome || 'Padrão do perfil'}
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${u.ativo === 1 ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}
                    >
                      {u.ativo === 1 ? 'Ativo' : 'Inativo'}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-slate-500 dark:text-slate-400 text-xs">
                    {fmtDate(u.created_at)}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex gap-2">
                      <button
                        onClick={() => navigate(`/configuracoes/usuarios/${u.id}`)}
                        className="text-xs text-brand-600 dark:text-brand-400 hover:underline font-medium"
                      >
                        Editar
                      </button>
                      {u.id !== currentUserId && (
                        <button
                          onClick={() => setDeleteConfirm(u.id)}
                          className="text-xs text-red-500 hover:underline font-medium"
                        >
                          Excluir
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {deleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-pop p-6 w-full max-w-sm space-y-4">
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Excluir usuário?</h2>
            <p className="text-sm text-slate-500 dark:text-slate-400">
              O usuário perderá acesso imediatamente. Esta ação não pode ser desfeita.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => setDeleteConfirm(null)}
                className="btn-secondary flex-1"
              >
                Cancelar
              </button>
              <button
                onClick={() => handleDelete(deleteConfirm!)}
                className="btn-danger flex-1"
              >
                Excluir
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default UsuariosPage;
