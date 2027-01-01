import { useEffect, useState } from 'react';
import {
  fiscalService,
  formatarCest,
  formatarNcm,
  type ClassTrib,
  type CstIbsCbs,
  type ResultadoGtin,
  type ResultadoSugestaoNcm,
  type SugestoesNcm,
} from '../../services/cadastros/fiscal';
import { formatApiError } from '../../utils/helpers';

/**
 * Buscas do cadastro fiscal do produto. Tudo é sugestão: o usuário escolhe o que aplicar.
 *  - GTIN → Cadastro Centralizado de GTIN da SEFAZ (descrição, NCM, CEST)
 *  - descrição → NCM (catálogo oficial + IA)
 *  - NCM → CEST (Conv. ICMS 142/2018) e cClassTrib do IBS/CBS (anexos da LC 214/2025)
 */

const BTN =
  'inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded-lg border border-brand-300 text-brand-700 bg-brand-50 hover:bg-brand-100 dark:border-brand-700 dark:text-brand-200 dark:bg-brand-900/30 disabled:opacity-50';
const APLICAR =
  'px-2 py-1 text-xs font-medium rounded-md bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50';
const CAIXA = 'mt-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/40 p-3 text-sm space-y-2';
const ERRO = 'mt-2 text-xs text-red-600 dark:text-red-400';
const NOTA = 'text-xs text-slate-500 dark:text-slate-400';

/** Sugestões do NCM, carregadas uma vez por NCM completo (8 dígitos). */
export function useSugestoesNcm(ncm: string | undefined) {
  const [dados, setDados] = useState<SugestoesNcm | null>(null);
  const [carregando, setCarregando] = useState(false);
  const d = (ncm ?? '').replace(/\D/g, '');
  useEffect(() => {
    if (d.length !== 8) {
      setDados(null);
      return;
    }
    let vivo = true;
    setCarregando(true);
    fiscalService
      .sugestoesPorNcm(d)
      .then((r) => vivo && setDados(r))
      .catch(() => vivo && setDados(null))
      .finally(() => vivo && setCarregando(false));
    return () => {
      vivo = false;
    };
  }, [d]);
  return { dados, carregando };
}

// ─── GTIN ──────────────────────────────────────────────────────────────────────

export function ConsultaGtin(props: {
  gtin: string;
  onAplicar: (dados: { descricao?: string; ncm?: string; cest?: string }) => void;
}) {
  const [res, setRes] = useState<ResultadoGtin | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);
  const pronto = [8, 12, 13, 14].includes(props.gtin.replace(/\D/g, '').length);

  const consultar = async () => {
    setErro('');
    setRes(null);
    setCarregando(true);
    try {
      setRes(await fiscalService.consultarGtin(props.gtin));
    } catch (e) {
      setErro(formatApiError(e, 'Não foi possível consultar o GTIN.'));
    } finally {
      setCarregando(false);
    }
  };

  return (
    <div>
      <button type="button" className={BTN} disabled={!pronto || carregando} onClick={consultar}>
        {carregando ? 'Consultando…' : 'Consultar na SEFAZ'}
      </button>
      {erro && <p className={ERRO}>{erro}</p>}
      {res && !res.encontrado && (
        <p className={ERRO}>
          {res.cStat} — {res.xMotivo || 'GTIN não encontrado no Cadastro Centralizado.'}
        </p>
      )}
      {res?.encontrado && (
        <div className={CAIXA}>
          <p className={NOTA}>
            Cadastro Centralizado de GTIN (dados do dono da marca na GS1){res.cache ? ' · consulta recente' : ''}
          </p>
          {res.descricao && (
            <div className="flex items-center justify-between gap-2">
              <span>
                <strong>Descrição:</strong> {res.descricao}
              </span>
              <button type="button" className={APLICAR} onClick={() => props.onAplicar({ descricao: res.descricao! })}>
                Usar
              </button>
            </div>
          )}
          {res.ncm && (
            <div className="flex items-center justify-between gap-2">
              <span>
                <strong>NCM:</strong> <span className="tabular-nums">{formatarNcm(res.ncm)}</span>
              </span>
              <button type="button" className={APLICAR} onClick={() => props.onAplicar({ ncm: res.ncm! })}>
                Usar
              </button>
            </div>
          )}
          {res.cest.map((c) => (
            <div key={c} className="flex items-center justify-between gap-2">
              <span>
                <strong>CEST:</strong> <span className="tabular-nums">{formatarCest(c)}</span>
              </span>
              <button type="button" className={APLICAR} onClick={() => props.onAplicar({ cest: c })}>
                Usar
              </button>
            </div>
          ))}
          {(res.descricao || res.ncm) && (
            <button
              type="button"
              className={APLICAR}
              onClick={() =>
                props.onAplicar({ descricao: res.descricao ?? undefined, ncm: res.ncm ?? undefined, cest: res.cest[0] })
              }
            >
              Usar tudo
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ─── NCM pela descrição ────────────────────────────────────────────────────────

const ROTULO_CONFIANCA = { alta: 'confiança alta', media: 'confiança média', baixa: 'confira' } as const;

export function SugestaoNcmPorDescricao(props: { descricao: string; onAplicar: (ncm: string) => void }) {
  const [res, setRes] = useState<ResultadoSugestaoNcm | null>(null);
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  const sugerir = async () => {
    setErro('');
    setCarregando(true);
    try {
      setRes(await fiscalService.sugerirNcm(props.descricao));
    } catch (e) {
      setErro(formatApiError(e, 'Não foi possível sugerir o NCM.'));
    } finally {
      setCarregando(false);
    }
  };

  return (
    <div className="mt-2">
      <button type="button" className={BTN} disabled={props.descricao.trim().length < 3 || carregando} onClick={sugerir}>
        {carregando ? 'Analisando…' : 'Sugerir NCM pela descrição'}
      </button>
      {erro && <p className={ERRO}>{erro}</p>}
      {res && (
        <div className={CAIXA}>
          {res.sugestoes.length === 0 ? (
            <p className={NOTA}>Nada encontrado no catálogo de NCM para essa descrição. Use a busca acima.</p>
          ) : (
            <>
              <p className={NOTA}>
                {res.fonte === 'ia'
                  ? 'Sugestão da IA entre códigos do catálogo oficial. Confira a descrição antes de usar.'
                  : 'Códigos do catálogo oficial com as palavras da descrição. Confira antes de usar.'}
              </p>
              {res.sugestoes.map((s) => (
                <div key={s.ncm} className="flex items-start justify-between gap-3 border-t border-slate-200 dark:border-slate-700 pt-2 first:border-0 first:pt-0">
                  <div>
                    <div>
                      <span className="tabular-nums font-semibold">{formatarNcm(s.ncm)}</span>{' '}
                      <span className="text-xs text-slate-500">({ROTULO_CONFIANCA[s.confianca]})</span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300">{s.caminho}</div>
                    {s.motivo && <div className="text-xs italic text-slate-500">{s.motivo}</div>}
                  </div>
                  <button type="button" className={APLICAR} onClick={() => props.onAplicar(s.ncm)}>
                    Usar
                  </button>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ─── CEST pelo NCM ─────────────────────────────────────────────────────────────

export function SugestoesCest(props: { ncm: string; atual: string; onAplicar: (cest: string) => void }) {
  const { dados, carregando } = useSugestoesNcm(props.ncm);
  const d = props.ncm.replace(/\D/g, '');
  if (d.length !== 8) {
    return (
      <p className={NOTA}>
        {d ? `NCM ${d} incompleto (8 dígitos) — escolha o código final no passo Classificação fiscal.` : 'Informe o NCM para ver os CEST possíveis.'}
      </p>
    );
  }
  if (carregando) return <p className={NOTA}>Buscando CEST do NCM…</p>;
  if (!dados?.cest.length) {
    return <p className={NOTA}>Nenhum CEST do Convênio ICMS 142/2018 para este NCM — deixe em branco se não houver ST.</p>;
  }
  return (
    <div className={CAIXA}>
      <p className={NOTA}>CEST possíveis para o NCM {formatarNcm(props.ncm)} (Convênio ICMS 142/2018):</p>
      {dados.cest.map((c) => (
        <div key={c.cest} className="flex items-start justify-between gap-3">
          <div>
            <span className="tabular-nums font-semibold">{formatarCest(c.cest)}</span>{' '}
            <span className="text-xs text-slate-500">{c.segmento}</span>
            <div className="text-xs text-slate-600 dark:text-slate-300">{c.descricao}</div>
          </div>
          <button type="button" className={APLICAR} disabled={props.atual === c.cest} onClick={() => props.onAplicar(c.cest)}>
            {props.atual === c.cest ? 'Em uso' : 'Usar'}
          </button>
        </div>
      ))}
    </div>
  );
}

// ─── IBS e CBS ─────────────────────────────────────────────────────────────────

const pct = (n: number) => `${n.toLocaleString('pt-BR')}%`;

export function CamposIbsCbs(props: {
  ncm: string;
  cst: string;
  cClassTrib: string;
  inputCls: string;
  onChange: (v: { cst: string; cClassTrib: string }) => void;
}) {
  const { dados, carregando } = useSugestoesNcm(props.ncm);
  const [csts, setCsts] = useState<CstIbsCbs[]>([]);
  const [q, setQ] = useState('');
  const [busca, setBusca] = useState<ClassTrib[]>([]);

  useEffect(() => {
    fiscalService.cstIbsCbs().then(setCsts).catch(() => setCsts([]));
  }, []);

  useEffect(() => {
    if (q.trim().length < 2) {
      setBusca([]);
      return;
    }
    const t = setTimeout(() => {
      fiscalService.buscarClassTrib(q.trim(), props.cst || undefined).then(setBusca).catch(() => setBusca([]));
    }, 300);
    return () => clearTimeout(t);
  }, [q, props.cst]);

  const escolher = (c: ClassTrib) => props.onChange({ cst: c.cst, cClassTrib: c.cClassTrib });
  const selecionado = props.cClassTrib;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">CST do IBS/CBS</label>
          <select
            value={props.cst}
            onChange={(e) => props.onChange({ cst: e.target.value, cClassTrib: '' })}
            className={props.inputCls}
          >
            <option value="">Não informado</option>
            {csts.map((c) => (
              <option key={c.cst} value={c.cst}>
                {c.cst} — {c.descricao}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">cClassTrib</label>
          <input type="text" value={selecionado} readOnly placeholder="Escolha abaixo" className={`${props.inputCls} tabular-nums`} />
        </div>
      </div>

      {props.ncm.replace(/\D/g, '').length === 8 ? (
        <div className={CAIXA}>
          <p className={NOTA}>
            Sugestões pelo NCM {formatarNcm(props.ncm)} (anexos da LC 214/2025). Confira se o produto atende à condição do item.
          </p>
          {carregando && <p className={NOTA}>Buscando…</p>}
          {dados?.cClassTrib.map((s) => (
            <div key={s.cClassTrib} className="flex items-start justify-between gap-3 border-t border-slate-200 dark:border-slate-700 pt-2 first:border-0 first:pt-0">
              <div>
                <div>
                  <span className="tabular-nums font-semibold">{s.cClassTrib}</span>{' '}
                  <span className="text-xs text-slate-500">CST {s.cst}</span>{' '}
                  {s.pRedIBS > 0 && (
                    <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
                      redução IBS {pct(s.pRedIBS)} · CBS {pct(s.pRedCBS)}
                    </span>
                  )}
                </div>
                <div className="text-sm">{s.nome}</div>
                <div className="text-xs text-slate-500">{s.motivo}</div>
                {s.condicao && <div className="text-xs italic text-slate-600 dark:text-slate-300">{s.condicao}</div>}
              </div>
              <button type="button" className={APLICAR} disabled={selecionado === s.cClassTrib} onClick={() => escolher(s)}>
                {selecionado === s.cClassTrib ? 'Em uso' : 'Usar'}
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className={NOTA}>
          {props.ncm.replace(/\D/g, '')
            ? `NCM ${props.ncm.replace(/\D/g, '')} incompleto (8 dígitos) — escolha o código final no passo Classificação fiscal.`
            : 'Informe o NCM (passo Classificação fiscal) para ver as classificações sugeridas.'}
        </p>
      )}

      <div>
        <label className="block text-sm font-medium text-slate-700 dark:text-slate-300 mb-1">Buscar outra classificação</label>
        <input
          type="text"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Código ou palavra (ex.: alimentos, 200034, exportação)"
          className={props.inputCls}
        />
        {busca.length > 0 && (
          <div className={CAIXA}>
            {busca.map((c) => (
              <div key={c.cClassTrib} className="flex items-start justify-between gap-3">
                <div>
                  <span className="tabular-nums font-semibold">{c.cClassTrib}</span>{' '}
                  <span className="text-xs text-slate-500">CST {c.cst}</span>
                  <div className="text-sm">{c.nome}</div>
                </div>
                <button type="button" className={APLICAR} disabled={selecionado === c.cClassTrib} onClick={() => escolher(c)}>
                  {selecionado === c.cClassTrib ? 'Em uso' : 'Usar'}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
