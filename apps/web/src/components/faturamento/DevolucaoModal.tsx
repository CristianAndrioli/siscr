import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  criarDevolucao,
  FINALIDADES_COMPRA,
  opcoesDoItem,
  saldoDevolucao,
  type FinalidadeCompra,
  type SaldoDevolucao,
  type TipoDevolucao,
} from '../../services/devolucaoService';
import { fmtBRL } from '../../utils/formatters';

const msgErro = (err: unknown, padrao: string) =>
  (err as { response?: { data?: { error?: string } } }).response?.data?.error ?? padrao;

/**
 * Devolução de mercadoria (NF-e finalidade 4): escolhe itens e quantidades da nota de origem
 * (até o saldo ainda não devolvido) e cria a NF-e de devolução em rascunho.
 * compra → NF-e de saída ao fornecedor; venda → NF-e de entrada (cliente sem IE devolveu).
 */
export function DevolucaoModal({
  tipo,
  origemId,
  onClose,
  onCriada,
}: {
  tipo: TipoDevolucao;
  origemId: string;
  onClose: () => void;
  onCriada: (id: string) => void;
}) {
  const [dados, setDados] = useState<SaldoDevolucao | null>(null);
  const [erro, setErro] = useState('');
  const [qtd, setQtd] = useState<Record<number, string>>({});
  const [cfop, setCfop] = useState<Record<number, string>>({});
  const [motivo, setMotivo] = useState('');
  const [finalidade, setFinalidade] = useState<FinalidadeCompra>('revenda');
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    let vivo = true;
    saldoDevolucao(tipo, origemId)
      .then((d) => {
        if (!vivo) return;
        setDados(d);
        const f = d.finalidadeSugerida ?? 'revenda';
        setFinalidade(f);
        setCfop(Object.fromEntries(d.itens.map((i) => [i.nItem, i.cfops?.[f] ?? i.cfopSugerido])));
      })
      .catch((e) => vivo && setErro(msgErro(e, 'Não foi possível carregar a nota de origem.')));
    return () => {
      vivo = false;
    };
  }, [tipo, origemId]);

  const escolhidos = useMemo(
    () =>
      (dados?.itens ?? [])
        .map((i) => ({ item: i, q: Number(String(qtd[i.nItem] ?? '').replace(',', '.')) || 0 }))
        .filter((x) => x.q > 0),
    [dados, qtd],
  );
  const opcoes = dados?.opcoesCfop ?? [];
  // Cada item só oferece a família de CFOP que combina com ele (com ou sem ST na compra).
  const opcoesItem = (comSt: boolean) => opcoesDoItem(opcoes, comSt);
  const permitido = (c: string | undefined, comSt: boolean) => opcoesItem(comSt).some((o) => o.cfop === c);
  const invalido =
    escolhidos.some((x) => x.q > x.item.saldo + 1e-9) || escolhidos.some((x) => !permitido(cfop[x.item.nItem], x.item.comSt));

  /** Troca a finalidade da compra: recalcula o CFOP de todos os itens (com ST onde a origem tinha). */
  const trocarFinalidade = (f: FinalidadeCompra) => {
    setFinalidade(f);
    setCfop(Object.fromEntries((dados?.itens ?? []).map((i) => [i.nItem, i.cfops?.[f] ?? i.cfopSugerido])));
  };
  const total = escolhidos.reduce((s, x) => s + x.q * x.item.valorUnitario, 0);

  const salvar = async () => {
    setSalvando(true);
    setErro('');
    try {
      const r = await criarDevolucao({
        tipo,
        origemId,
        itens: escolhidos.map((x) => ({ nItem: x.item.nItem, quantidade: x.q, cfop: cfop[x.item.nItem] })),
        ...(tipo === 'compra' ? { finalidade } : {}),
        motivo: motivo.trim() || undefined,
      });
      onCriada(r.id);
    } catch (e) {
      setErro(msgErro(e, 'Não foi possível criar a nota de devolução.'));
    } finally {
      setSalvando(false);
    }
  };

  const titulo = tipo === 'compra' ? 'Devolver ao fornecedor' : 'Registrar devolução do cliente';
  const explicacao =
    tipo === 'compra'
      ? 'Gera uma NF-e de saída (finalidade devolução) para o fornecedor, com os impostos da nota de compra na proporção da quantidade. Depois de autorizada, sai do estoque e abate as contas a pagar em aberto desta entrada.'
      : 'Gera uma NF-e de entrada (finalidade devolução) em nome do cliente, que não emite nota. Depois de autorizada, volta ao estoque e abate as parcelas em aberto da venda; o que já foi recebido vira reembolso a pagar.';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-xl p-6 w-full max-w-4xl max-h-[90vh] overflow-y-auto space-y-4">
        <div>
          <h2 className="text-lg font-bold">{titulo}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">{explicacao}</p>
        </div>

        {!dados && !erro && <p className="text-sm text-slate-500">Carregando a nota de origem…</p>}

        {dados && (
          <>
            <p className="text-xs text-slate-500">
              NF-e nº {dados.origem.numero}, série {dados.origem.serie}
              {dados.origem.destinatario ? ` — ${dados.origem.destinatario}` : ''} · chave{' '}
              <span className="font-mono">{dados.origem.chave}</span>
            </p>
            <div className="flex flex-wrap items-end justify-between gap-3">
              {tipo === 'compra' && !dados.mei ? (
                <label className="text-xs text-slate-600 dark:text-slate-300">
                  <span className="block font-medium mb-1">Esta compra foi para</span>
                  <select
                    value={finalidade}
                    onChange={(e) => trocarFinalidade(e.target.value as FinalidadeCompra)}
                    className="border rounded-lg px-2 py-1.5 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
                  >
                    {FINALIDADES_COMPRA.map((f) => (
                      <option key={f.value} value={f.value}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                  <span className="block text-[11px] text-slate-500 mt-1">
                    Define o CFOP de todos os itens (o de devolução espelha o de entrada); itens com ST usam a variante com ST.
                  </span>
                </label>
              ) : (
                <span className="text-[11px] text-slate-500">{dados.mei ? 'MEI: na devolução só são aceitos os CFOP x202 (e x553 no ativo).' : ''}</span>
              )}
              <button
                type="button"
                onClick={() => setQtd(Object.fromEntries(dados.itens.map((i) => [i.nItem, i.saldo ? String(i.saldo) : ''])))}
                className="text-xs text-brand-600 dark:text-brand-400 hover:underline"
              >
                Devolver tudo o que resta
              </button>
            </div>
            <div className="overflow-x-auto border rounded-lg dark:border-slate-700">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 dark:bg-slate-800 text-slate-500">
                  <tr>
                    {['#', 'Descrição', 'Qtd. nota', 'Já devolvido', 'Saldo', 'Devolver', 'CFOP', 'Valor'].map((h) => (
                      <th key={h} className="text-left px-2 py-2 font-semibold">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {dados.itens.map((i) => {
                    const q = Number(String(qtd[i.nItem] ?? '').replace(',', '.')) || 0;
                    const acima = q > i.saldo + 1e-9;
                    return (
                      <tr key={i.nItem} className={i.saldo <= 0 ? 'opacity-50' : ''}>
                        <td className="px-2 py-1.5 tabular-nums">{i.nItem}</td>
                        <td className="px-2 py-1.5 max-w-[220px] truncate" title={i.descricao}>
                          {i.descricao}
                          {i.comSt && (
                            <span className="ml-1 inline-flex px-1 rounded bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-200 text-[10px] font-semibold" title="A nota de origem tinha ICMS-ST neste item">
                              ST
                            </span>
                          )}
                          {!i.produtoId && <span className="block text-[10px] text-amber-600">sem produto vinculado: não mexe no estoque</span>}
                        </td>
                        <td className="px-2 py-1.5 tabular-nums">
                          {i.quantidade} {i.unidade}
                        </td>
                        <td className="px-2 py-1.5 tabular-nums">{i.jaDevolvido || '—'}</td>
                        <td className="px-2 py-1.5 tabular-nums font-medium">{i.saldo}</td>
                        <td className="px-2 py-1.5">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={qtd[i.nItem] ?? ''}
                            disabled={i.saldo <= 0}
                            onChange={(e) => setQtd((s) => ({ ...s, [i.nItem]: e.target.value }))}
                            className={`w-20 border rounded px-2 py-1 bg-white dark:bg-slate-800 dark:border-slate-600 ${acima ? 'border-red-500' : ''}`}
                            aria-label={`Quantidade a devolver do item ${i.nItem}`}
                          />
                        </td>
                        <td className="px-2 py-1.5">
                          <select
                            value={cfop[i.nItem] ?? ''}
                            disabled={i.saldo <= 0}
                            onChange={(e) => setCfop((s) => ({ ...s, [i.nItem]: e.target.value }))}
                            title={opcoes.find((o) => o.cfop === cfop[i.nItem])?.descricao}
                            className="max-w-[210px] border rounded px-1.5 py-1 text-xs bg-white dark:bg-slate-800 dark:border-slate-600"
                            aria-label={`CFOP do item ${i.nItem}`}
                          >
                            {!permitido(cfop[i.nItem], i.comSt) && <option value={cfop[i.nItem] ?? ''}>{cfop[i.nItem] || 'Escolha'}</option>}
                            {opcoesItem(i.comSt).map((o) => (
                              <option key={o.cfop} value={o.cfop} title={o.descricao}>
                                {o.cfop} — {o.rotulo}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-2 py-1.5 tabular-nums">{q > 0 ? fmtBRL(q * i.valorUnitario) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-[11px] text-slate-500">
              O valor final da nota inclui o ICMS-ST e o IPI devolvidos, quando a nota de origem tiver.
            </p>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Motivo (vai nas informações complementares)</label>
              <input
                type="text"
                value={motivo}
                maxLength={500}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Ex.: mercadoria com defeito"
                className="w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
              />
            </div>
            {dados.devolucoes.length > 0 && (
              <div className="text-xs text-slate-500">
                Devoluções desta nota:{' '}
                {dados.devolucoes.map((d, k) => (
                  <span key={d.id}>
                    {k > 0 && ', '}
                    <Link to={`/faturamento/nf-venda/${d.id}`} className="text-brand-600 dark:text-brand-400 hover:underline">
                      NF-e {d.numero}
                    </Link>{' '}
                    ({d.status})
                  </span>
                ))}
              </div>
            )}
          </>
        )}

        {erro && <p className="text-sm text-red-600 dark:text-red-400">{erro}</p>}

        <div className="flex gap-3 items-center">
          <span className="text-sm font-semibold mr-auto">{escolhidos.length > 0 && `Itens: ${fmtBRL(total)}`}</span>
          <button type="button" onClick={onClose} disabled={salvando} className="border rounded-lg px-4 py-2 text-sm">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => void salvar()}
            disabled={salvando || !dados || escolhidos.length === 0 || invalido}
            className="bg-brand-600 hover:bg-brand-700 text-white rounded-lg px-4 py-2 text-sm font-medium disabled:opacity-50"
          >
            {salvando ? 'Criando…' : 'Criar nota de devolução'}
          </button>
        </div>
      </div>
    </div>
  );
}
