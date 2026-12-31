import { useEffect, useRef, useState } from 'react';
import {
  fiscalService,
  formatarCTribNac,
  type CodigoNbs,
  type ServicoNacional,
  type SugestoesServico,
} from '../../services/cadastros/fiscal';
import type { ServicoForm } from '../../services/cadastros/servicos';
import { FieldHelp } from './FieldHelp';

/**
 * Dados fiscais do serviço para a NFS-e, com as tabelas oficiais do Sistema Nacional NFS-e:
 * código de tributação nacional (lista da LC 116), NBS e a correlação do Anexo VIII (atividade no
 * Simples Nacional, indicador de operação e cClassTrib do IBS/CBS).
 */

const INPUT =
  'w-full border border-slate-300 dark:border-slate-600 rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-700 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500';
const CAIXA = 'rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3 text-sm space-y-2';
const NOTA = 'text-xs text-slate-500 dark:text-slate-400';
const APLICAR = 'px-2 py-1 text-xs font-medium rounded-md bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50';
const LABEL = 'flex items-center text-sm font-medium text-slate-700 dark:text-slate-300 mb-1';

type Props = {
  form: ServicoForm;
  set: <K extends keyof ServicoForm>(k: K, v: ServicoForm[K]) => void;
  /** Ao menos uma empresa do ambiente no Simples/MEI (mostra o aviso de atividade impeditiva e a regra do ISS). */
  simples: boolean;
};

function useDebounce<T>(valor: T, ms = 300): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}

export function ServicoFiscalCampos({ form, set, simples }: Props) {
  const [q, setQ] = useState('');
  const [aberto, setAberto] = useState(false);
  const [lista, setLista] = useState<ServicoNacional[]>([]);
  const [sug, setSug] = useState<SugestoesServico | null>(null);
  const [qNbs, setQNbs] = useState('');
  const [listaNbs, setListaNbs] = useState<CodigoNbs[]>([]);
  const caixaRef = useRef<HTMLDivElement>(null);
  const qD = useDebounce(q);
  const qNbsD = useDebounce(qNbs);
  const cod = (form.cTribNac ?? '').replace(/\D/g, '');

  useEffect(() => {
    if (qD.trim().length < 2) {
      setLista([]);
      return;
    }
    fiscalService.buscarServicos(qD.trim()).then(setLista).catch(() => setLista([]));
  }, [qD]);

  useEffect(() => {
    if (cod.length !== 6) {
      setSug(null);
      return;
    }
    fiscalService.sugestoesServico(cod).then(setSug).catch(() => setSug(null));
  }, [cod]);

  useEffect(() => {
    if (qNbsD.trim().length < 2) {
      setListaNbs([]);
      return;
    }
    fiscalService.buscarNbs(qNbsD.trim()).then(setListaNbs).catch(() => setListaNbs([]));
  }, [qNbsD]);

  useEffect(() => {
    const fora = (e: MouseEvent) => {
      if (caixaRef.current && !caixaRef.current.contains(e.target as Node)) setAberto(false);
    };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, []);

  const escolherServico = (s: ServicoNacional) => {
    set('cTribNac', s.cTribNac);
    set('nbs', '');
    setQ('');
    setAberto(false);
  };

  return (
    <div className="space-y-4">
      <h3 className="text-sm font-semibold text-slate-700 dark:text-slate-200">Dados fiscais (NFS-e)</h3>

      <div ref={caixaRef} className="relative">
        <label className={LABEL}>
          Código de tributação nacional
          <FieldHelp text="Item, subitem e desdobro da lista de serviços (LC 116) usada pelo Emissor Nacional da NFS-e. Pesquise pela descrição ou pelo código." />
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            value={cod ? formatarCTribNac(cod) : ''}
            onChange={(e) => set('cTribNac', e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="00.00.00"
            inputMode="numeric"
            className={`${INPUT} font-mono max-w-[9rem]`}
          />
          <input
            type="text"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setAberto(true);
            }}
            onFocus={() => setAberto(true)}
            placeholder="Pesquisar na lista de serviços (ex.: desenvolvimento, consultoria, 17.01)"
            className={INPUT}
          />
        </div>
        {aberto && lista.length > 0 && (
          <div className="absolute z-40 mt-1 max-h-64 w-full overflow-auto rounded-lg border border-slate-200 dark:border-slate-600 bg-white dark:bg-slate-800 shadow-lg">
            {lista.map((s) => (
              <button
                key={s.cTribNac}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => escolherServico(s)}
                className="flex w-full flex-col gap-0.5 border-b border-slate-100 dark:border-slate-700 px-3 py-2 text-left last:border-0 hover:bg-slate-50 dark:hover:bg-slate-700/80"
              >
                <span className="font-mono text-xs font-semibold text-brand-600 dark:text-brand-400">{formatarCTribNac(s.cTribNac)}</span>
                <span className="text-xs text-slate-700 dark:text-slate-200">{s.descricao}</span>
                <span className="text-[10px] text-slate-400">{s.grupo}</span>
              </button>
            ))}
          </div>
        )}
        {cod.length > 0 && cod.length < 6 && <p className={`${NOTA} mt-1`}>O código tem 6 dígitos (item + subitem + desdobro).</p>}
      </div>

      {sug && (
        <div className={CAIXA}>
          <div>
            <span className="font-mono font-semibold">{formatarCTribNac(sug.servico.cTribNac)}</span> — {sug.servico.descricao}
            <div className={NOTA}>{sug.servico.grupo}</div>
          </div>
          {simples && sug.impeditivaSimples && (
            <p className="text-xs font-medium text-red-700 dark:text-red-300">
              Atenção: esta atividade é impeditiva no Simples Nacional (Anexo VIII da NFS-e). Confirme com o contador
              antes de emitir por empresa do Simples ou MEI.
            </p>
          )}
          {simples && sug.atividadeSimples && !sug.impeditivaSimples && (
            <p className={NOTA}>
              Simples Nacional: <strong>{sug.atividadeSimples.descricao}</strong>
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div className="sm:col-span-2">
          <label className={LABEL}>
            NBS
            <FieldHelp text="Nomenclatura Brasileira de Serviços (9 dígitos). Usada na NFS-e e na apuração do IBS/CBS a partir de 2027. As opções abaixo são as da correlação oficial com o código de tributação." />
          </label>
          {sug && sug.nbs.length > 0 ? (
            <select value={form.nbs ?? ''} onChange={(e) => set('nbs', e.target.value)} className={INPUT}>
              <option value="">— não informar —</option>
              {sug.nbs.map((n) => (
                <option key={n.nbs} value={n.nbs}>
                  {n.formatado} — {n.descricao}
                </option>
              ))}
              {form.nbs && !sug.nbs.some((n) => n.nbs === form.nbs) && <option value={form.nbs}>{form.nbs} (outro)</option>}
            </select>
          ) : (
            <input
              type="text"
              value={form.nbs ?? ''}
              onChange={(e) => set('nbs', e.target.value.replace(/\D/g, '').slice(0, 9))}
              placeholder="9 dígitos"
              inputMode="numeric"
              className={`${INPUT} font-mono`}
            />
          )}
          <input
            type="text"
            value={qNbs}
            onChange={(e) => setQNbs(e.target.value)}
            placeholder="Buscar outro NBS pela descrição"
            className={`${INPUT} mt-2`}
          />
          {listaNbs.length > 0 && (
            <div className={`${CAIXA} mt-2 max-h-48 overflow-auto`}>
              {listaNbs.map((n) => (
                <div key={n.nbs} className="flex items-start justify-between gap-3">
                  <span className="text-xs">
                    <span className="font-mono font-semibold">{n.formatado}</span> — {n.descricao}
                  </span>
                  <button type="button" className={APLICAR} onClick={() => { set('nbs', n.nbs); setQNbs(''); }}>
                    Usar
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div>
          <label className={LABEL}>
            Alíquota do ISS (%)
            <FieldHelp
              text={
                simples
                  ? 'No Simples e no MEI o ISS vai no DAS e a alíquota vem do município. Informe aqui só se o tomador costuma reter o ISS (alíquota da sua faixa do Simples).'
                  : 'Alíquota do ISS do município de incidência (2% a 5%).'
              }
            />
          </label>
          <input
            type="text"
            inputMode="decimal"
            value={form.aliquotaIss ?? ''}
            onChange={(e) => set('aliquotaIss', e.target.value.replace(/[^0-9,.]/g, '').slice(0, 6))}
            placeholder={simples ? 'Só se houver retenção' : 'Ex.: 2'}
            className={INPUT}
          />
        </div>
        <div>
          <label className={LABEL}>
            Código de tributação municipal
            <FieldHelp text="Opcional: 3 dígitos, só se o seu município usa código próprio além do nacional." />
          </label>
          <input
            type="text"
            inputMode="numeric"
            value={form.cTribMun ?? ''}
            onChange={(e) => set('cTribMun', e.target.value.replace(/\D/g, '').slice(0, 3))}
            className={`${INPUT} font-mono`}
          />
        </div>
        <div className="sm:col-span-2 flex items-center gap-3">
          <input
            id="issRetido"
            type="checkbox"
            checked={!!form.issRetido}
            onChange={(e) => set('issRetido', e.target.checked)}
            className="w-4 h-4 text-brand-600 rounded border-slate-300 focus:ring-brand-500"
          />
          <label htmlFor="issRetido" className="text-sm text-slate-700 dark:text-slate-300">
            ISS normalmente retido pelo tomador (pode mudar em cada nota)
          </label>
        </div>
      </div>

      {sug && sug.cClassTrib.length > 0 && (
        <div className={CAIXA}>
          <p className={NOTA}>
            IBS/CBS (vale para Simples e MEI a partir de 2027): classificações da correlação oficial para este serviço.
          </p>
          {sug.cClassTrib.map((c) => (
            <div key={c.cClassTrib} className="flex items-start justify-between gap-3">
              <span className="text-xs">
                <span className="font-mono font-semibold">{c.cClassTrib}</span> {c.cst && <span className="text-slate-500">CST {c.cst}</span>}{' '}
                {c.pRedIBS > 0 && <span className="text-emerald-700 dark:text-emerald-300">redução {c.pRedIBS}%</span>}
                <div>{c.nome}</div>
              </span>
              <button
                type="button"
                className={APLICAR}
                disabled={form.cClassTrib === c.cClassTrib}
                onClick={() => {
                  set('cClassTrib', c.cClassTrib);
                  set('ibsCbsCst', c.cst ?? '');
                }}
              >
                {form.cClassTrib === c.cClassTrib ? 'Em uso' : 'Usar'}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
