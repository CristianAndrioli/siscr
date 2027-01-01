import { useEffect, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { contasPagarService, type ContaPagar, type ContaForm, type PagamentoHistorico } from '../../services/financeiro';
import { pessoasService, type Pessoa } from '../../services/cadastros/pessoas';
import { bancarioService, type ContaBancaria } from '../../services/bancario';

import { fmtBRL as fmt, fmtDate } from '../../utils/format';
import { hojeLocal } from '../../utils/dataLocal';
import { formatApiError } from '../../utils/helpers';
import CurrencyInput from '../../components/common/CurrencyInput';
import { useErrorNotification } from '../../context/ErrorNotificationContext';
import Voltar from '../../components/common/Voltar';

const STATUS_STYLE: Record<string, string> = {
  pendente: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  parcialmente_pago: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  pago: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelado: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400',
};

const STATUS_LABEL: Record<string, string> = {
  pendente: 'Pendente',
  parcialmente_pago: 'Parcialmente pago',
  pago: 'Pago',
  cancelado: 'Cancelado',
};

const CATEGORIAS = ['Fornecedor', 'Aluguel', 'Salário', 'Imposto', 'Serviço', 'Financiamento', 'Outros'];
const ESPECIES = ['DM', 'DS', 'NP', 'NS', 'LC', 'CH', 'BO', 'DP', 'RC', 'OUT'];
const ESPECIES_LABEL: Record<string, string> = {
  DM: 'DM - Duplicata Mercantil', DS: 'DS - Duplicata de Serviço',
  NP: 'NP - Nota Promissória', NS: 'NS - Nota de Seguro',
  LC: 'LC - Letra de Câmbio', CH: 'CH - Cheque',
  BO: 'BO - Boleto', DP: 'DP - Duplicata Rural',
  RC: 'RC - Recibo', OUT: 'OUT - Outros',
};
const MOEDAS = ['BRL', 'USD', 'EUR'];
const EMPTY: ContaForm = {
  pessoaId: '', descricao: '', valor: 0, vencimento: '',
  categoria: '', observacoes: '', nr_documento: '',
  especie: 'DM', data_emissao: '', data_lancamento: '', moeda: 'BRL',
};

export function ContasPagarDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const isNew = id === 'novo';
  const { reportError } = useErrorNotification();

  const [record, setRecord] = useState<ContaPagar | null>(null);
  const [form, setForm] = useState<ContaForm>(() => ({ ...EMPTY, data_lancamento: hojeLocal(), vencimento: hojeLocal() }));
  const [pessoas, setPessoas] = useState<Pessoa[]>([]);
  const [isEditing, setIsEditing] = useState(isNew);
  const [loading, setLoading] = useState(!isNew);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [showPagarModal, setShowPagarModal] = useState(false);
  const [pagarData, setPagarData] = useState(() => ({ dataPagamento: hojeLocal(), valorPago: 0, contaBancariaId: '' }));
  const [contasBancarias, setContasBancarias] = useState<ContaBancaria[]>([]);
  const [pagamentos, setPagamentos] = useState<PagamentoHistorico[]>([]);

  useEffect(() => {
    pessoasService
      .list({ search: '', page: 0, limit: 200 })
      .then((r) => setPessoas(r.pessoas))
      .catch(() => {});
    bancarioService.listContas().then(setContasBancarias).catch(() => {});
    if (!isNew) {
      contasPagarService.listarPagamentos(id!).then(setPagamentos).catch(() => {});
      contasPagarService.get(id!)
        .then(data => {
          setRecord(data);
          setForm({
            pessoaId: data.pessoa_id,
            descricao: data.descricao,
            valor: data.valor,
            vencimento: data.vencimento,
            categoria: data.categoria ?? '',
            observacoes: data.observacoes ?? '',
            nr_documento: data.nr_documento ?? '',
            especie: data.especie ?? 'DM',
            data_emissao: data.data_emissao ?? '',
            data_lancamento: data.data_lancamento ?? hojeLocal(),
            moeda: data.moeda ?? 'BRL',
          });
          const saldo = Math.max(0, (data.valor ?? 0) - (data.valor_pago ?? 0));
          setPagarData(prev => ({ ...prev, valorPago: saldo }));
        })
        .catch(() => setError('Erro ao carregar registro.'))
        .finally(() => setLoading(false));
    }
  }, [id, isNew]);

  const set = (field: keyof ContaForm, value: string | number) =>
    setForm(prev => ({ ...prev, [field]: value }));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.pessoaId) { setError('Selecione o fornecedor/pessoa.'); return; }
    if (!form.descricao) { setError('Informe a descrição.'); return; }
    if (!form.valor || form.valor <= 0) { setError('Informe um valor positivo.'); return; }
    if (!form.vencimento) { setError('Informe o vencimento.'); return; }

    setSaving(true);
    setError('');
    try {
      if (isNew) {
        await contasPagarService.create(form);
        navigate('/financeiro/contas-pagar');
      } else {
        await contasPagarService.update(id!, form);
        const updated = await contasPagarService.get(id!);
        setRecord(updated);
        setIsEditing(false);
      }
    } catch (err) {
      reportError('Erro ao salvar conta a pagar. Verifique os dados.', err, 'Contas a pagar');
      setError('Erro ao salvar. Consulte o log de erros para mais detalhes.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm('Excluir esta conta?')) return;
    try {
      await contasPagarService.delete(id!);
      navigate('/financeiro/contas-pagar');
    } catch (err) {
      reportError('Erro ao excluir conta a pagar.', err, 'Contas a pagar');
      setError('Erro ao excluir. Consulte o log de erros para mais detalhes.');
    }
  };

  const handlePagar = async () => {
    if (!pagarData.valorPago || pagarData.valorPago <= 0) {
      setError('Informe um valor de pagamento maior que zero.');
      return;
    }
    setSaving(true);
    try {
      await contasPagarService.marcarPago(id!, pagarData.dataPagamento, pagarData.valorPago, pagarData.contaBancariaId || undefined);
      const [updated, historico] = await Promise.all([
        contasPagarService.get(id!),
        contasPagarService.listarPagamentos(id!),
      ]);
      setRecord(updated);
      setPagamentos(historico);
      setPagarData(prev => ({ ...prev, valorPago: Math.max(0, (updated.valor ?? 0) - (updated.valor_pago ?? 0)) }));
      setShowPagarModal(false);
    } catch (err) {
      const msg = formatApiError(err, 'Erro ao registrar pagamento.');
      reportError(msg, err, 'Contas a pagar');
      setError(msg);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-64">
        <svg className="animate-spin w-7 h-7 text-brand-500" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
        </svg>
      </div>
    );
  }

  return (
    <div className="max-w-4xl space-y-6">
      {/* Cabeçalho */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <Voltar to="/financeiro/contas-pagar">Contas a pagar</Voltar>
          <h1 className="titulo-pagina">
            {isNew ? 'Nova conta a pagar' : (record?.descricao ?? 'Detalhe')}
          </h1>
          {record && (
            <span className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium ${STATUS_STYLE[record.status] ?? ''}`}>
              {STATUS_LABEL[record.status] ?? record.status}
            </span>
          )}
        </div>
        {!isNew && !isEditing && record && (
          <div className="flex gap-2 flex-none">
            {(record.status === 'pendente' || record.status === 'parcialmente_pago') && (
              <button
                onClick={() => setShowPagarModal(true)}
                className="btn-primary"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                </svg>
                Pago
              </button>
            )}
            <button
              onClick={() => setIsEditing(true)}
              className="btn-secondary"
            >
              Editar
            </button>
            <button
              onClick={handleDelete}
              className="btn-danger-outline"
            >
              Excluir
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-lg text-sm">{error}</div>
      )}

      {/* Visualização */}
      {!isNew && !isEditing && record && (
        <>
        <div className="card p-6">
          {record.codigo && (
            <div className="mb-4">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-700 text-slate-500 dark:text-slate-400 text-xs tabular-nums font-semibold">
                # {record.codigo}
              </span>
            </div>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5">
            <div className="sm:col-span-2">
              <h2 className="titulo-bloco mb-3">Identificação</h2>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-4">
                {[
                  { label: 'Nr. Documento', value: record.nr_documento || '—' },
                  { label: 'Espécie', value: ESPECIES_LABEL[record.especie ?? ''] ?? record.especie ?? '—' },
                  { label: 'Moeda', value: record.moeda || 'BRL' },
                  { label: 'Categoria', value: record.categoria || '—' },
                ].map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className="mt-1 text-sm text-slate-800 dark:text-slate-100">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="sm:col-span-2">
              <h2 className="titulo-bloco mb-3">Datas</h2>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-4">
                {[
                  { label: 'Emissão', value: fmtDate(record.data_emissao) },
                  { label: 'Lançamento', value: fmtDate(record.data_lancamento) },
                  { label: 'Vencimento', value: fmtDate(record.vencimento) },
                  { label: 'Pagamento', value: fmtDate(record.data_pagamento) },
                ].map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className="mt-1 text-sm text-slate-800 dark:text-slate-100">{value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            <div className="sm:col-span-2">
              <h2 className="titulo-bloco mb-3">Valores</h2>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-6 gap-y-4">
                {[
                  { label: 'Fornecedor', value: record.fornecedor || '—' },
                  { label: 'Valor total', value: fmt(record.valor) },
                  { label: 'Total pago', value: record.valor_pago ? fmt(record.valor_pago) : '—' },
                  {
                    label: 'Saldo a pagar',
                    value: record.status !== 'pago' ? fmt(Math.max(0, (record.valor ?? 0) - (record.valor_pago ?? 0))) : '—',
                  },
                ].map(({ label, value }) => (
                  <div key={label}>
                    <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</dt>
                    <dd className={`mt-1 text-sm font-semibold ${label === 'Saldo a pagar' && record.status !== 'pago' ? 'text-amber-600 dark:text-amber-400' : 'text-slate-800 dark:text-slate-100'}`}>{value}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {record.observacoes && (
              <div className="sm:col-span-2">
                <dt className="text-xs font-medium text-slate-500 dark:text-slate-400">Observações</dt>
                <dd className="mt-1 text-sm text-slate-800 dark:text-slate-100">{record.observacoes}</dd>
              </div>
            )}
          </div>
        </div>

        {/* Histórico de Pagamentos */}
        {pagamentos.length > 0 && (
          <div className="card p-6">
            <h2 className="titulo-bloco mb-4">Histórico de pagamentos</h2>
            <div className="space-y-2">
              {pagamentos.map((p, i) => (
                <div key={p.id} className="flex items-center justify-between py-2 border-b border-slate-100 dark:border-slate-800 last:border-0">
                  <div className="flex items-center gap-3">
                    <span className="w-5 h-5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 flex items-center justify-center text-xs font-semibold flex-none">{i + 1}</span>
                    <div>
                      <p className="text-sm text-slate-800 dark:text-slate-100">{fmtDate(p.data_pagamento)}</p>
                      {p.conta_bancaria_nome && <p className="text-xs text-slate-500 dark:text-slate-400">{p.conta_bancaria_nome}</p>}
                    </div>
                  </div>
                  <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{fmt(p.valor)}</span>
                </div>
              ))}
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Total pago</span>
                <span className="text-sm font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">{fmt(record.valor_pago ?? 0)}</span>
              </div>
              {record.status !== 'pago' && (
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">Saldo restante</span>
                  <span className="text-sm font-semibold text-amber-600 dark:text-amber-400 tabular-nums">{fmt(Math.max(0, (record.valor ?? 0) - (record.valor_pago ?? 0)))}</span>
                </div>
              )}
            </div>
          </div>
        )}
        </>
      )}

      {/* Formulário */}
      {(isNew || isEditing) && (
        <form onSubmit={handleSubmit} className="card p-6 space-y-5">
          <div className="space-y-6">
            {/* ── Seção: Identificação ── */}
            <div>
              <h2 className="titulo-bloco mb-3">Identificação</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Fornecedor / Pessoa <span className="text-red-500">*</span>
                  </label>
                  <select
                    value={form.pessoaId}
                    onChange={e => set('pessoaId', e.target.value)}
                    className="input"
                  >
                    <option value="">Selecione...</option>
                    {pessoas.map(p => (
                      <option key={p.id} value={p.id}>{p.nome}</option>
                    ))}
                  </select>
                  {pessoas.length === 0 && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-1">
                      Nenhuma pessoa cadastrada. <a href="/cadastros/pessoas/novo" className="underline">Cadastrar pessoa</a>
                    </p>
                  )}
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Descrição <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={form.descricao}
                    onChange={e => set('descricao', e.target.value)}
                    placeholder="Ex.: Aluguel do galpão"
                    className="input"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Nr. Documento</label>
                  <input
                    type="text"
                    value={form.nr_documento ?? ''}
                    onChange={e => set('nr_documento', e.target.value)}
                    placeholder="Ex.: 000123"
                    className="input"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Espécie</label>
                  <select
                    value={form.especie ?? 'DM'}
                    onChange={e => set('especie', e.target.value)}
                    className="input"
                  >
                    {ESPECIES.map(e => <option key={e} value={e}>{ESPECIES_LABEL[e]}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Categoria</label>
                  <select
                    value={form.categoria}
                    onChange={e => set('categoria', e.target.value)}
                    className="input"
                  >
                    <option value="">Sem categoria</option>
                    {CATEGORIAS.map(cat => <option key={cat} value={cat}>{cat}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Moeda</label>
                  <select
                    value={form.moeda ?? 'BRL'}
                    onChange={e => set('moeda', e.target.value)}
                    className="input"
                  >
                    {MOEDAS.map(m => <option key={m} value={m}>{m}</option>)}
                  </select>
                </div>
              </div>
            </div>

            {/* ── Seção: Datas e Valores ── */}
            <div>
              <h2 className="titulo-bloco mb-3">Datas e valores</h2>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Valor <span className="text-red-500">*</span>
                  </label>
                  <CurrencyInput
                    value={form.valor}
                    onChange={v => set('valor', v)}
                    required
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Vencimento <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="date"
                    value={form.vencimento}
                    onChange={e => set('vencimento', e.target.value)}
                    className="input"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Data emissão</label>
                  <input
                    type="date"
                    value={form.data_emissao ?? ''}
                    onChange={e => set('data_emissao', e.target.value)}
                    className="input"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Data lançamento</label>
                  <input
                    type="date"
                    value={form.data_lancamento ?? ''}
                    onChange={e => set('data_lancamento', e.target.value)}
                    className="input"
                  />
                </div>
              </div>
            </div>

            {/* ── Observações ── */}
            <div>
              <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Observações</label>
              <textarea
                rows={3}
                value={form.observacoes}
                onChange={e => set('observacoes', e.target.value)}
                className="input h-auto py-2 resize-none"
              />
            </div>
          </div>

          <div className="flex justify-end gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <button
              type="button"
              onClick={() => isNew ? navigate('/financeiro/contas-pagar') : setIsEditing(false)}
              className="btn-secondary"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="btn-primary"
            >
              {saving ? 'Salvando...' : 'Salvar'}
            </button>
          </div>
        </form>
      )}

      {/* Modal — Registrar Pagamento */}
      {showPagarModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-pop p-6 w-full max-w-sm space-y-4">
            <div>
              <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Registrar pagamento</h2>
              {record && <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 truncate">{record.descricao}</p>}
              {record && (
                <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                  <div className="bg-slate-50 dark:bg-slate-800 rounded-lg p-2">
                    <p className="text-xs text-slate-400">Valor total</p>
                    <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{fmt(record.valor)}</p>
                  </div>
                  <div className="bg-emerald-50 dark:bg-emerald-950 rounded-lg p-2">
                    <p className="text-xs text-emerald-600 dark:text-emerald-400">Pago</p>
                    <p className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">{fmt(record.valor_pago ?? 0)}</p>
                  </div>
                  <div className="bg-amber-50 dark:bg-amber-950 rounded-lg p-2">
                    <p className="text-xs text-amber-600 dark:text-amber-400">Saldo</p>
                    <p className="text-xs font-semibold text-amber-700 dark:text-amber-300">{fmt(Math.max(0, (record.valor ?? 0) - (record.valor_pago ?? 0)))}</p>
                  </div>
                </div>
              )}
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Data do pagamento</label>
                <input
                  type="date"
                  value={pagarData.dataPagamento}
                  onChange={e => setPagarData(prev => ({ ...prev, dataPagamento: e.target.value }))}
                  className="input"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Valor pago (R$)</label>
                <CurrencyInput
                  value={pagarData.valorPago}
                  onChange={v => setPagarData(prev => ({ ...prev, valorPago: v }))}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Conta bancária
                  <span className="text-slate-400 font-normal ml-1">(de onde saiu o dinheiro)</span>
                </label>
                {contasBancarias.length === 0 ? (
                  <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 px-3 py-2 rounded-lg">
                    Nenhuma conta bancária cadastrada.{' '}
                    <a href="/financeiro/contas-bancarias" className="underline font-medium">Cadastrar agora</a>
                  </p>
                ) : (
                  <select
                    value={pagarData.contaBancariaId}
                    onChange={e => setPagarData(prev => ({ ...prev, contaBancariaId: e.target.value }))}
                    className="input"
                  >
                    <option value="">Não informar conta</option>
                    {contasBancarias.map(cb => (
                      <option key={cb.id} value={cb.id}>
                        {cb.nome}{cb.banco_nome ? ` · ${cb.banco_nome}` : ''} — {fmt(cb.saldo_atual ?? 0)}
                      </option>
                    ))}
                  </select>
                )}
                {!pagarData.contaBancariaId && (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Sem conta: o título será marcado como pago, mas o saldo bancário não será atualizado.
                  </p>
                )}
              </div>
            </div>
            <div className="flex gap-3 pt-2">
              <button onClick={() => setShowPagarModal(false)} className="btn-secondary flex-1">
                Cancelar
              </button>
              <button onClick={handlePagar} disabled={saving} className="btn-primary flex-1">
                {saving ? 'Salvando...' : 'Confirmar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default ContasPagarDetail;
