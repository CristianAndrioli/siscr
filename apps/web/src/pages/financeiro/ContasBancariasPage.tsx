import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import Alert from '../../components/common/Alert';
import { bancarioService, type ContaBancaria, type ContaBancariaForm } from '../../services/bancario';
import { fmtBRL as fmt } from '../../utils/format';
import { useErrorNotification } from '../../context/ErrorNotificationContext';
import { formatApiError } from '../../utils/helpers';
import CurrencyInput from '../../components/common/CurrencyInput';

const TIPO_LABEL: Record<string, string> = {
  corrente: 'Conta corrente',
  poupanca: 'Poupança',
  caixa: 'Caixa físico',
  investimento: 'Investimento',
};


// Lista de bancos mais comuns no Brasil
const BANCOS = [
  { codigo: '001', nome: 'Banco do Brasil' },
  { codigo: '033', nome: 'Santander' },
  { codigo: '104', nome: 'Caixa Econômica Federal' },
  { codigo: '237', nome: 'Bradesco' },
  { codigo: '341', nome: 'Itaú' },
  { codigo: '356', nome: 'Banco Real' },
  { codigo: '389', nome: 'Banco Mercantil' },
  { codigo: '422', nome: 'Safra' },
  { codigo: '453', nome: 'Rural' },
  { codigo: '745', nome: 'Citibank' },
  { codigo: '756', nome: 'Sicoob' },
  { codigo: '748', nome: 'Sicredi' },
  { codigo: '260', nome: 'Nu Pagamentos (Nubank)' },
  { codigo: '290', nome: 'PagSeguro' },
  { codigo: '323', nome: 'Mercado Pago' },
  { codigo: '336', nome: 'C6 Bank' },
  { codigo: '077', nome: 'Inter' },
  { codigo: '212', nome: 'Banco Original' },
  { codigo: '999', nome: 'Outro' },
];

const EMPTY: ContaBancariaForm = {
  nome: '', banco_codigo: '', banco_nome: '', agencia: '', conta: '',
  tipo: 'corrente', saldo_inicial: 0,
};

export function ContasBancariasPage() {
  const { reportError } = useErrorNotification();
  const [contas, setContas] = useState<ContaBancaria[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const [editing, setEditing] = useState<ContaBancaria | null>(null);
  const [form, setForm] = useState<ContaBancariaForm>({ ...EMPTY });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const load = () => {
    setLoading(true);
    setLoadError('');
    bancarioService.listContas()
      .then(data => { setContas(data ?? []); })
      .catch((err) => {
        const msg = err?.response?.data?.error ?? err?.message ?? 'Erro desconhecido';
        setLoadError(msg);
        setContas([]);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => { load(); }, []);

  const openNew = () => {
    setEditing(null);
    setForm({ ...EMPTY });
    setFormError('');
    setShowModal(true);
  };

  const openEdit = (conta: ContaBancaria) => {
    setEditing(conta);
    setForm({
      nome: conta.nome,
      banco_codigo: conta.banco_codigo ?? '',
      banco_nome: conta.banco_nome ?? '',
      agencia: conta.agencia ?? '',
      conta: conta.conta ?? '',
      tipo: conta.tipo,
      saldo_inicial: conta.saldo_inicial,
    });
    setFormError('');
    setShowModal(true);
  };

  const handleBancoChange = (codigo: string) => {
    const banco = BANCOS.find(b => b.codigo === codigo);
    setForm(f => ({
      ...f,
      banco_codigo: codigo,
      banco_nome: banco ? banco.nome : f.banco_nome,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nome) { setFormError('Informe o nome da conta.'); return; }
    setSaving(true); setFormError('');
    try {
      if (editing) {
        await bancarioService.updateConta(editing.id, form);
      } else {
        await bancarioService.createConta(form);
      }
      setShowModal(false);
      load();
    } catch (err) {
      const msg = formatApiError(err, 'Erro ao salvar conta bancária.');
      reportError(msg, err, 'Contas bancárias');
      setFormError(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Desativar esta conta bancária?')) return;
    try {
      await bancarioService.deleteConta(id);
      load();
    } catch (err) {
      const msg = formatApiError(err, 'Erro ao desativar conta bancária.');
      reportError(msg, err, 'Contas bancárias');
      setFormError(msg);
    }
  };

  const totalDisponivel = contas.reduce((sum, c) => sum + (c.saldo_atual ?? 0), 0);

  return (
    <div className="space-y-6">
      {/* Cabeçalho */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="titulo-pagina">Contas bancárias</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Saldo de cada conta, caixa e aplicação</p>
        </div>
        <button
          onClick={openNew}
          className="btn-primary"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
          </svg>
          Nova conta
        </button>
      </div>

      <Alert type="error" message={loadError} className="mb-0" />

      {/* Lista de contas */}
      {loading ? (
        <div className="flex items-center justify-center min-h-40">
          <svg className="animate-spin w-7 h-7 text-brand-500" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
          </svg>
        </div>
      ) : contas.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          <svg className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto mb-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 8.25h19.5M2.25 9h19.5m-16.5 5.25h6m-6 2.25h3m-3.75 3h15a2.25 2.25 0 002.25-2.25V6.75A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25v10.5A2.25 2.25 0 004.5 19.5z" />
          </svg>
          <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">Nenhuma conta bancária cadastrada.</p>
          <button onClick={openNew} className="btn-primary">
            Cadastrar primeira conta
          </button>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm min-w-[640px]">
            <thead>
              <tr className="text-left text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-700 [&>th]:font-medium [&>th]:h-9 [&>th]:px-4">
                <th>Conta</th>
                <th>Agência e número</th>
                <th>Tipo</th>
                <th className="text-right">Saldo</th>
                <th><span className="sr-only">Ações</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 [&_td]:px-4 [&_td]:py-2.5">
              {contas.map(conta => (
                <tr key={conta.id}>
                  <td>
                    <Link to={`/financeiro/contas-bancarias/${conta.id}`} className="link">{conta.nome}</Link>
                    {conta.banco_nome && (
                      <span className="block text-[13px] text-slate-500 dark:text-slate-400">
                        {conta.banco_codigo ? `${conta.banco_codigo} ` : ''}{conta.banco_nome}
                      </span>
                    )}
                  </td>
                  <td className="text-slate-600 dark:text-slate-400">{[conta.agencia, conta.conta].filter(Boolean).join(' / ')}</td>
                  <td className="text-slate-600 dark:text-slate-400">{TIPO_LABEL[conta.tipo] ?? conta.tipo}</td>
                  <td className={`text-right whitespace-nowrap font-medium ${(conta.saldo_atual ?? 0) < 0 ? 'text-negative dark:text-negative-dark' : 'text-slate-900 dark:text-slate-100'}`}>
                    {fmt(conta.saldo_atual ?? 0)}
                  </td>
                  <td className="text-right whitespace-nowrap">
                    <Link to={`/financeiro/conciliacao/nova?contaId=${conta.id}`} className="btn-ghost h-8 px-2.5 text-[13px]">Conciliar</Link>
                    <button type="button" onClick={() => openEdit(conta)} className="btn-ghost h-8 px-2.5 text-[13px]">Editar</button>
                    <button type="button" onClick={() => handleDelete(conta.id)} className="btn-ghost h-8 px-2.5 text-[13px] text-red-700 dark:text-red-300">Excluir</button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="linha-total [&>td]:px-4 [&>td]:py-2.5">
                <td colSpan={3}>Total disponível</td>
                <td className="text-right whitespace-nowrap">{fmt(totalDisponivel)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {/* Modal — Criar / Editar */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-pop w-full max-w-lg">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 dark:border-slate-800">
              <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                {editing ? 'Editar conta bancária' : 'Nova conta bancária'}
              </h2>
              <button onClick={() => setShowModal(false)} className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form onSubmit={handleSubmit} className="p-6 space-y-4">
              {/* Nome */}
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Nome da conta <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={form.nome}
                  onChange={e => setForm(f => ({ ...f, nome: e.target.value }))}
                  placeholder="Ex.: Bradesco C/C Principal"
                  className="input"
                />
              </div>

              {/* Tipo */}
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Tipo</label>
                <select
                  value={form.tipo}
                  onChange={e => setForm(f => ({ ...f, tipo: e.target.value as ContaBancariaForm['tipo'] }))}
                  className="input"
                >
                  <option value="corrente">Conta corrente</option>
                  <option value="poupanca">Poupança</option>
                  <option value="caixa">Caixa físico</option>
                  <option value="investimento">Investimento</option>
                </select>
              </div>

              {/* Banco (apenas se não for caixa) */}
              {form.tipo !== 'caixa' && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Banco</label>
                    <select
                      value={form.banco_codigo ?? ''}
                      onChange={e => handleBancoChange(e.target.value)}
                      className="input"
                    >
                      <option value="">Selecione...</option>
                      {BANCOS.map(b => (
                        <option key={b.codigo} value={b.codigo}>{b.codigo} · {b.nome}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Agência</label>
                    <input
                      type="text"
                      value={form.agencia ?? ''}
                      onChange={e => setForm(f => ({ ...f, agencia: e.target.value }))}
                      placeholder="1234-5"
                      className="input"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Número da conta</label>
                    <input
                      type="text"
                      value={form.conta ?? ''}
                      onChange={e => setForm(f => ({ ...f, conta: e.target.value }))}
                      placeholder="00012345-6"
                      className="input"
                    />
                  </div>
                </div>
              )}

              {/* Saldo inicial */}
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Saldo inicial (R$)
                </label>
                <CurrencyInput
                  value={form.saldo_inicial}
                  onChange={v => setForm(f => ({ ...f, saldo_inicial: v }))}
                />
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">Saldo que a conta já tinha antes de usar o sistema.</p>
              </div>

              {formError && (
                <div className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-3 py-2 rounded-lg text-sm">{formError}</div>
              )}

              <div className="flex gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="btn-secondary flex-1"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="btn-primary flex-1"
                >
                  {saving ? 'Salvando...' : editing ? 'Salvar' : 'Criar conta'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default ContasBancariasPage;
