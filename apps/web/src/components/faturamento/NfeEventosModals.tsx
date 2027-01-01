import { plural } from '../../utils/format';
import { useState } from 'react';
import {
  CCE_TEXTO_MAX,
  CCE_TEXTO_MIN,
  JUSTIFICATIVA_MAX,
  JUSTIFICATIVA_MIN,
  type CartaCorrecao,
  type SituacaoNumeracao,
} from '../../services/nfeEventosService';

const quando = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pt-BR') : '—');

function Contador({ n, min, max }: { n: number; min: number; max: number }) {
  const ok = n >= min && n <= max;
  return (
    <span className={`text-xs ${ok ? 'text-slate-500' : 'text-amber-600 dark:text-amber-400'}`}>
      {n < min ? `faltam ${plural(min - n, 'caractere')}` : `${n}/${max}`}
    </span>
  );
}

/**
 * Carta de correção (CC-e). A nova carta substitui as anteriores, então o texto começa com o da
 * última e deve trazer todas as correções que continuam valendo.
 */
export function CartaCorrecaoModal({
  cartas,
  saving,
  erro,
  onClose,
  onConfirm,
}: {
  cartas: CartaCorrecao[];
  saving: boolean;
  erro?: string;
  onClose: () => void;
  onConfirm: (texto: string) => void;
}) {
  const ultima = cartas[cartas.length - 1];
  const [texto, setTexto] = useState(ultima?.texto ?? '');
  const n = texto.replace(/\s+/g, ' ').trim().length;
  const ok = n >= CCE_TEXTO_MIN && n <= CCE_TEXTO_MAX && cartas.length < 20;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-pop p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <h2 className="text-base font-semibold">Carta de correção (CC-e)</h2>
        <div className="text-xs rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 space-y-1">
          <p>
            Serve para corrigir erros que <strong>não</strong> mudam: valores, impostos, base, alíquota ou quantidade;
            o remetente ou o destinatário; a data de emissão ou de saída. Para esses casos, cancele e emita de novo.
          </p>
          <p>
            Cada nova carta <strong>substitui as anteriores</strong>: escreva todas as correções que continuam valendo.
            {ultima ? ' O texto já começa com o da última carta.' : ''}
          </p>
        </div>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="texto-cce" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Correção nº {cartas.length + 1}
            </label>
            <Contador n={n} min={CCE_TEXTO_MIN} max={CCE_TEXTO_MAX} />
          </div>
          <textarea
            id="texto-cce"
            rows={6}
            value={texto}
            maxLength={CCE_TEXTO_MAX + 200}
            onChange={(e) => setTexto(e.target.value)}
            placeholder="Ex.: Onde se lê endereço de entrega Rua A, 10, leia-se Rua B, 50."
            className="input h-auto py-2"
          />
          <p className="text-xs text-slate-500 mt-1">Quebras de linha viram espaço (o leiaute aceita uma linha só).</p>
        </div>
        {cartas.length >= 20 && <p className="text-sm text-red-600">A NF-e já tem 20 cartas de correção, o máximo permitido.</p>}
        {erro && <p className="text-sm text-red-600 dark:text-red-400">{erro}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary flex-1">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(texto)}
            disabled={saving || !ok}
            className="btn-primary flex-1"
          >
            {saving ? 'Enviando à Sefaz…' : 'Registrar na Sefaz'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Lista das cartas de correção registradas na nota. */
export function CartasCorrecaoLista({ cartas, onBaixar }: { cartas: CartaCorrecao[]; onBaixar: (seq: number) => void }) {
  if (!cartas.length) return null;
  const vigente = cartas[cartas.length - 1]!.sequencia;
  return (
    <div className="rounded-xl border border-brand-200 dark:border-brand-900 bg-brand-50/60 dark:bg-brand-950/30 px-4 py-3 space-y-2">
      <p className="text-xs font-semibold text-brand-900 dark:text-brand-200">Cartas de correção</p>
      <ul className="space-y-2">
        {[...cartas].reverse().map((c) => (
          <li key={c.id} className="text-xs text-slate-700 dark:text-slate-200">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">Nº {c.sequencia}</span>
              {c.sequencia === vigente ? (
                <span className="px-1.5 rounded bg-brand-600 text-white text-xs font-semibold">vigente</span>
              ) : (
                <span className="text-xs text-slate-500">substituída</span>
              )}
              <span className="text-slate-500">
                {quando(c.data_registro ?? c.created_at)} · protocolo <span className="font-mono">{c.protocolo ?? '—'}</span>
              </span>
              <button type="button" onClick={() => onBaixar(c.sequencia)} className="text-brand-700 dark:text-brand-300 hover:underline">
                Baixar XML
              </button>
            </div>
            <p className={`mt-0.5 ${c.sequencia === vigente ? '' : 'text-slate-400 line-through'}`}>{c.texto}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Inutilizar o número de uma NF-e que nunca foi autorizada (ela fica "Inutilizada"). */
export function InutilizarNumeroModal({
  numero,
  serie,
  saving,
  erro,
  onClose,
  onConfirm,
}: {
  numero: number;
  serie: string;
  saving: boolean;
  erro?: string;
  onClose: () => void;
  onConfirm: (justificativa: string) => void;
}) {
  const [just, setJust] = useState('');
  const n = just.replace(/\s+/g, ' ').trim().length;
  const ok = n >= JUSTIFICATIVA_MIN && n <= JUSTIFICATIVA_MAX;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-pop p-6 w-full max-w-md space-y-4">
        <h2 className="text-base font-semibold">Inutilizar o número {numero}</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Avisa a Sefaz que o número <strong>{numero}</strong> da série {serie} não será usado. Não dá para desfazer: esta nota fica como
          <strong> Inutilizada</strong> e não pode mais ser transmitida.
        </p>
        <div>
          <div className="flex items-center justify-between mb-1">
            <label htmlFor="just-inut-nota" className="text-xs font-medium text-slate-600 dark:text-slate-400">
              Justificativa (vai para a Sefaz)
            </label>
            <Contador n={n} min={JUSTIFICATIVA_MIN} max={JUSTIFICATIVA_MAX} />
          </div>
          <input
            id="just-inut-nota"
            type="text"
            value={just}
            onChange={(e) => setJust(e.target.value)}
            placeholder="Ex.: Nota emitida com erro e substituída por outra"
            className="input"
          />
        </div>
        {erro && <p className="text-sm text-red-600 dark:text-red-400">{erro}</p>}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary flex-1">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(just)}
            disabled={saving || !ok}
            className="btn-danger flex-1"
          >
            {saving ? 'Enviando à Sefaz…' : 'Inutilizar número'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Faixas da numeração que nenhuma nota ocupa e ainda não foram inutilizadas. */
export function InutilizacaoNumeracaoModal({
  situacao,
  saving,
  erro,
  onClose,
  onInutilizar,
  onBaixarXml,
}: {
  situacao: SituacaoNumeracao;
  saving: boolean;
  erro?: string;
  onClose: () => void;
  onInutilizar: (faixa: { inicio: number; fim: number }, justificativa: string) => void;
  onBaixarXml: (id: string) => void;
}) {
  const [just, setJust] = useState('');
  const [inicio, setInicio] = useState('');
  const [fim, setFim] = useState('');
  const n = just.replace(/\s+/g, ' ').trim().length;
  const justOk = n >= JUSTIFICATIVA_MIN && n <= JUSTIFICATIVA_MAX;
  const ini = Number(inicio);
  const fi = Number(fim || inicio);
  const manualOk = Number.isInteger(ini) && ini > 0 && Number.isInteger(fi) && fi >= ini;
  const total = situacao.faixas.reduce((s, f) => s + f.fim - f.inicio + 1, 0);
  const faixaTxt = (f: { inicio: number; fim: number }) => (f.inicio === f.fim ? `${f.inicio}` : `${f.inicio} a ${f.fim}`);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-pop p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-4">
        <div>
          <h2 className="text-base font-semibold">Inutilizar numeração da NF-e</h2>
          <p className="text-sm text-slate-600 dark:text-slate-300 mt-1">
            Série {situacao.serie} · {situacao.ambiente === 1 ? 'produção' : 'homologação'} · último número reservado {situacao.ultimoNumero || '—'}.
            Números pulados precisam ser inutilizados na Sefaz até o dia 10 do mês seguinte.
          </p>
        </div>

        <div>
          <label htmlFor="just-inut" className="flex items-center justify-between text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            <span>Justificativa (vai para a Sefaz)</span>
            <Contador n={n} min={JUSTIFICATIVA_MIN} max={JUSTIFICATIVA_MAX} />
          </label>
          <input
            id="just-inut"
            type="text"
            value={just}
            onChange={(e) => setJust(e.target.value)}
            placeholder="Ex.: Números pulados por notas excluídas antes da transmissão"
            className="input"
          />
        </div>

        <div>
          <p className="text-sm font-semibold mb-2">
            {total ? `${plural(total, 'número')} sem nota no sistema` : 'Nenhum número pulado na sequência.'}
          </p>
          {situacao.faixas.length > 0 && (
            <ul className="divide-y border rounded-lg dark:border-slate-700 dark:divide-slate-800">
              {situacao.faixas.map((f) => (
                <li key={f.inicio} className="flex items-center justify-between px-3 py-2 text-sm">
                  <span>
                    Números <strong>{faixaTxt(f)}</strong>
                  </span>
                  <button
                    type="button"
                    disabled={saving || !justOk}
                    onClick={() => onInutilizar(f, just)}
                    className="btn-danger h-8 px-3 text-[13px]"
                  >
                    Inutilizar
                  </button>
                </li>
              ))}
            </ul>
          )}
          {situacao.ambiente === 1 && situacao.faixas.some((f) => f.inicio === 1) && (
            <p className="text-xs text-slate-500 mt-1">
              Números que só foram usados em homologação aparecem aqui: em produção eles também precisam ser inutilizados.
            </p>
          )}
        </div>

        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600 dark:text-slate-300">Inutilizar outra faixa</summary>
          <div className="flex flex-wrap items-end gap-2 mt-2">
            <label className="text-xs">
              De
              <input type="number" min={1} value={inicio} onChange={(e) => setInicio(e.target.value)} className="input h-8 px-2 w-28" />
            </label>
            <label className="text-xs">
              Até
              <input type="number" min={1} value={fim} onChange={(e) => setFim(e.target.value)} placeholder={inicio} className="input h-8 px-2 w-28" />
            </label>
            <button
              type="button"
              disabled={saving || !justOk || !manualOk}
              onClick={() => onInutilizar({ inicio: ini, fim: fi }, just)}
              className="btn-danger h-8 px-3 text-[13px]"
            >
              Inutilizar faixa
            </button>
          </div>
        </details>

        {erro && <p className="text-sm text-red-600 dark:text-red-400">{erro}</p>}

        {situacao.inutilizacoes.length > 0 && (
          <div>
            <p className="text-sm font-semibold mb-1">Inutilizações feitas</p>
            <ul className="text-xs space-y-1">
              {situacao.inutilizacoes.map((i) => (
                <li key={i.id} className="flex flex-wrap gap-2 text-slate-600 dark:text-slate-300">
                  <span className="font-medium">Números {faixaTxt({ inicio: i.numero_inicial, fim: i.numero_final })}</span>
                  <span>{quando(i.data_registro ?? i.created_at)}</span>
                  <span>
                    protocolo <span className="font-mono">{i.protocolo ?? '—'}</span>
                  </span>
                  <button type="button" onClick={() => onBaixarXml(i.id)} className="text-brand-600 dark:text-brand-400 hover:underline">
                    XML
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end">
          <button type="button" onClick={onClose} disabled={saving} className="btn-secondary">
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
