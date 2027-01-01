import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import BaseListPage from '../../components/common/BaseListPage';
import Button from '../../components/common/Button';
import Alert from '../../components/common/Alert';
import { inventariosService, STATUS_LABEL, type Inventario, type InventarioStatus } from '../../services/inventarios';
import { exportRowsToCsv } from '../../utils/exportCsv';

const STATUS_CLS: Record<InventarioStatus, string> = {
  aberto: 'bg-brand-100 dark:bg-brand-950 text-brand-700 dark:text-brand-300',
  aplicado: 'bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300',
  cancelado: 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400',
};

export default function InventariosPage() {
  const navigate = useNavigate();
  const [inventarios, setInventarios] = useState<Inventario[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    inventariosService.list()
      .then(setInventarios)
      .catch(() => setError('Erro ao carregar inventários.'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { load(); }, [load]);

  return (
    <BaseListPage
      title="Inventário"
      description="Abra a contagem, preencha as quantidades e aplique os ajustes"
      onExport={() => exportRowsToCsv('inventarios', [
        { label: 'Descrição', value: (r: Inventario) => r.descricao },
        { label: 'Local', value: (r: Inventario) => r.location ?? 'Todos' },
        { label: 'Status', value: (r: Inventario) => STATUS_LABEL[r.status] },
        { label: 'Itens', value: (r: Inventario) => r.num_itens },
        { label: 'Criado em', value: (r: Inventario) => r.created_at },
      ], inventarios)}
    >
      <div className="flex justify-end">
        <Button variant="primary" onClick={() => navigate('/estoque/inventario/novo')}>Novo inventário</Button>
      </div>

      {error && <Alert type="error" message={error} onClose={() => setError('')} />}

      {loading ? (
        <div className="space-y-2">{[...Array(3)].map((_, i) => <div key={i} className="h-14 bg-slate-100 dark:bg-slate-800 rounded-lg animate-pulse" />)}</div>
      ) : inventarios.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Nenhum inventário aberto ainda</p>
          <Button variant="primary" size="sm" onClick={() => navigate('/estoque/inventario/novo')} className="mt-4">Abrir primeiro inventário</Button>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-800">
            <thead className="bg-slate-50 dark:bg-slate-800/60">
              <tr>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400">Descrição</th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400">Local</th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400">Itens</th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400">Status</th>
                <th className="px-4 py-2.5 text-left text-xs font-medium text-slate-500 dark:text-slate-400">Criado em</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {inventarios.map(inv => (
                <tr key={inv.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer" onClick={() => navigate(`/estoque/inventario/${inv.id}`)}>
                  <td className="px-4 py-2.5 text-sm font-medium text-slate-800 dark:text-slate-100">{inv.descricao}</td>
                  <td className="px-4 py-2.5 text-sm text-slate-600 dark:text-slate-300">{inv.location ?? 'Todos'}</td>
                  <td className="px-4 py-2.5 text-sm tabular-nums text-slate-500 dark:text-slate-400">{inv.num_itens}</td>
                  <td className="px-4 py-2.5 text-sm">
                    <span className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_CLS[inv.status]}`}>{STATUS_LABEL[inv.status]}</span>
                  </td>
                  <td className="px-4 py-2.5 text-sm text-slate-500 dark:text-slate-400">{new Date(inv.created_at).toLocaleDateString('pt-BR')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </BaseListPage>
  );
}
