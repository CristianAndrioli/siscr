import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  mensagemErro,
  substituicaoNfseService,
  type InfoSubstituicao,
  type PedidoSubstituicao,
} from '../../services/nfeEventosService';
import { fmtBRL } from '../../utils/formatters';

const XMOTIVO_MIN = 15;
const XMOTIVO_MAX = 255;
const data = (iso: string) => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10).split('-').reverse().join('/') : iso || '—');
const doc = (d: string) =>
  d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : d || 'não identificado';

/**
 * Substituição de NFS-e (Sistema Nacional): escolhe o motivo e corrige só o que a regra deixa mudar;
 * cria a NFS-e substituta em rascunho (depois: gerar DPS e transmitir na tela dela).
 */
export function SubstituirNfseModal({ notaId, onClose, onCriada }: { notaId: string; onClose: () => void; onCriada: (id: string) => void }) {
  const [info, setInfo] = useState<InfoSubstituicao | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [cMotivo, setCMotivo] = useState('99');
  const [xMotivo, setXMotivo] = useState('');
  const [descricao, setDescricao] = useState('');
  const [codigo, setCodigo] = useState('');
  const [aliquota, setAliquota] = useState('');
  const [retido, setRetido] = useState(false);
  const [valor, setValor] = useState('');

  useEffect(() => {
    let vivo = true;
    substituicaoNfseService
      .info(notaId)
      .then((i) => {
        if (!vivo) return;
        setInfo(i);
        setDescricao(i.original.descricao);
        setCodigo(i.original.codigoServico);
        setAliquota(i.original.aliquotaIss == null ? '' : String(i.original.aliquotaIss));
        setRetido(i.original.issRetido);
        setValor(String(i.original.valor));
      })
      .catch(async (e) => vivo && setErro(await mensagemErro(e, 'Não foi possível carregar a NFS-e.')));
    return () => {
      vivo = false;
    };
  }, [notaId]);

  const travado = (c: InfoSubstituicao['travados'][number]) => info?.travados.includes(c) ?? true;
  const nX = xMotivo.replace(/\s+/g, ' ').trim().length;
  const motivoOk = cMotivo !== '99' || (nX >= XMOTIVO_MIN && nX <= XMOTIVO_MAX);
  const valorNum = Number(valor.replace(',', '.'));
  const podeValor = info && !travado('valor') && info.original.itens <= 1;
  const valorOk = !podeValor || valorNum > 0;
  const ok = info && !info.substitutaEmAndamento && motivoOk && valorOk && descricao.trim().length > 0;

  const salvar = async () => {
    if (!info) return;
    setSalvando(true);
    setErro('');
    const p: PedidoSubstituicao = {
      cMotivo,
      ...(cMotivo === '99' ? { xMotivo } : {}),
      descricaoServico: descricao,
      ...(aliquota !== '' ? { aliquotaIss: Number(aliquota.replace(',', '.')) } : {}),
      issRetido: retido,
      ...(!travado('codigoServico') && codigo ? { codigoServico: codigo } : {}),
      ...(podeValor && valorNum !== info.original.valor ? { valor: valorNum } : {}),
    };
    try {
      const r = await substituicaoNfseService.substituir(notaId, p);
      onCriada(r.id);
    } catch (e) {
      setErro(await mensagemErro(e, 'Não foi possível criar a NFS-e substituta.'));
    } finally {
      setSalvando(false);
    }
  };

  const fixo = (rotulo: string, valorTxt: string) => (
    <div>
      <span className="block text-xs font-medium text-slate-500">{rotulo}</span>
      <span className="text-sm text-slate-800 dark:text-slate-100" title="A regra do Sistema Nacional não deixa mudar este campo na substituição">
        🔒 {valorTxt}
      </span>
    </div>
  );
  const input = 'w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <div>
          <h2 className="text-lg font-bold">Substituir NFS-e{info ? ` nº ${info.original.numero}` : ''}</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Cria uma NFS-e nova com a correção. Quando ela for autorizada, a Sefin cancela esta por substituição e os títulos dela passam para a
            nova.
          </p>
        </div>

        {!info && !erro && <p className="text-sm text-slate-500">Carregando…</p>}

        {info?.substitutaEmAndamento && (
          <div className="text-sm rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-900 px-3 py-2">
            Já existe uma substituta em andamento (nº {info.substitutaEmAndamento.numero ?? '—'}).{' '}
            <Link to={`/faturamento/nfse/${info.substitutaEmAndamento.id}`} className="underline font-medium">
              Abrir a substituta
            </Link>
          </div>
        )}

        {info && !info.substitutaEmAndamento && (
          <>
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Motivo
                <select value={cMotivo} onChange={(e) => setCMotivo(e.target.value)} className={`${input} mt-1`}>
                  {info.motivos.map((m) => (
                    <option key={m.codigo} value={m.codigo}>
                      {m.codigo} — {m.descricao}
                    </option>
                  ))}
                </select>
              </label>
              {cMotivo === '99' && (
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  <span className="flex justify-between">
                    <span>Descreva o motivo (vai para a Sefin)</span>
                    <span className={nX >= XMOTIVO_MIN ? 'text-slate-400' : 'text-amber-600'}>{nX < XMOTIVO_MIN ? `faltam ${XMOTIVO_MIN - nX}` : `${nX}/${XMOTIVO_MAX}`}</span>
                  </span>
                  <input type="text" value={xMotivo} onChange={(e) => setXMotivo(e.target.value)} placeholder="Ex.: Descrição do serviço corrigida" className={`${input} mt-1`} />
                </label>
              )}
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 px-3 py-2 grid sm:grid-cols-3 gap-3">
              {fixo('Competência', data(info.original.competencia))}
              {travado('tomador') ? fixo('Tomador (CPF/CNPJ)', doc(info.original.tomadorDoc)) : fixo('Tomador', doc(info.original.tomadorDoc))}
              {podeValor ? (
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Valor do serviço
                  <input type="text" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} className={`${input} mt-1`} />
                </label>
              ) : (
                fixo('Valor do serviço', fmtBRL(info.original.valor))
              )}
            </div>
            {travado('valor') && (
              <p className="text-[11px] text-slate-500 -mt-2">
                No Simples Nacional a substituta não pode mudar competência, tomador nem valor. Para isso, cancele a NFS-e e emita outra.
              </p>
            )}

            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400">
              Descrição do serviço
              <textarea rows={4} value={descricao} onChange={(e) => setDescricao(e.target.value)} className={`${input} mt-1`} />
            </label>

            <div className="grid sm:grid-cols-3 gap-3">
              {travado('codigoServico') ? (
                fixo('Código de tributação nacional', info.original.codigoServico || '—')
              ) : (
                <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Código de tributação nacional
                  <input type="text" value={codigo} onChange={(e) => setCodigo(e.target.value)} className={`${input} mt-1 font-mono`} />
                </label>
              )}
              <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                Alíquota do ISS (%)
                <input type="text" inputMode="decimal" value={aliquota} onChange={(e) => setAliquota(e.target.value)} className={`${input} mt-1`} />
              </label>
              <label className="flex items-center gap-2 text-sm mt-5">
                <input type="checkbox" checked={retido} onChange={(e) => setRetido(e.target.checked)} />
                ISS retido pelo tomador
              </label>
            </div>
          </>
        )}

        {erro && <p className="text-sm text-red-600 dark:text-red-400">{erro}</p>}

        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={salvando} className="flex-1 border rounded-lg py-2 text-sm">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => void salvar()}
            disabled={salvando || !ok}
            className="flex-1 bg-brand-600 hover:bg-brand-700 text-white rounded-lg py-2 text-sm font-medium disabled:opacity-50"
          >
            {salvando ? 'Criando…' : 'Criar NFS-e substituta'}
          </button>
        </div>
      </div>
    </div>
  );
}
