import { useState } from 'react';

const MOTIVO_MIN = 15;
const MOTIVO_MAX = 255;

const MOTIVOS_NFSE: { value: 1 | 2 | 9; label: string }[] = [
  { value: 1, label: 'Erro na emissão' },
  { value: 2, label: 'Serviço não prestado' },
  { value: 9, label: 'Outros' },
];

/**
 * Cancelamento de NF-e / NFS-e.
 * Nota autorizada: exige justificativa (15–255) e avisa que o evento vai ao Fisco e estorna o faturamento.
 * Nota não autorizada: só descarta no ERP.
 */
export function CancelarNotaModal({
  tipo,
  autorizada,
  faturada,
  saving,
  onClose,
  onConfirm,
}: {
  tipo: 'nfe' | 'nfse';
  autorizada: boolean;
  faturada: boolean;
  saving: boolean;
  onClose: () => void;
  onConfirm: (motivo: string, cMotivo?: 1 | 2 | 9) => void;
}) {
  const [motivo, setMotivo] = useState('');
  const [cMotivo, setCMotivo] = useState<1 | 2 | 9>(1);
  const rotulo = tipo === 'nfse' ? 'NFS-e' : 'NF-e';
  const fisco = tipo === 'nfse' ? 'Sistema Nacional NFS-e' : 'SEFAZ';
  const len = motivo.trim().length;
  const motivoOk = !autorizada || (len >= MOTIVO_MIN && len <= MOTIVO_MAX);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-xl p-6 w-full max-w-md space-y-4">
        <h2 className="text-lg font-bold">Cancelar {rotulo}</h2>
        {autorizada ? (
          <div className="text-sm text-slate-600 dark:text-slate-300 space-y-2">
            <p>
              O evento de cancelamento será enviado ao <strong>{fisco}</strong>. A nota só fica cancelada no ERP
              depois que o Fisco registrar o evento.
            </p>
            {faturada && (
              <p className="text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950 border border-amber-200 dark:border-amber-800 rounded-lg px-3 py-2 text-xs">
                Esta nota já foi faturada: os títulos em aberto serão cancelados, as saídas de estoque e o
                lançamento contábil serão estornados. Títulos com recebimento impedem o cancelamento.
              </p>
            )}
            {tipo === 'nfe' && (
              <p className="text-xs text-slate-500">O prazo padrão de cancelamento da NF-e é de 24 horas após a autorização.</p>
            )}
          </div>
        ) : (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            A nota não foi autorizada no Fisco: ela será apenas descartada no ERP.
          </p>
        )}

        {autorizada && tipo === 'nfse' && (
          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Motivo</label>
            <select
              value={cMotivo}
              onChange={(e) => setCMotivo(Number(e.target.value) as 1 | 2 | 9)}
              className="w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
            >
              {MOTIVOS_NFSE.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
            Justificativa{autorizada ? ` (${MOTIVO_MIN} a ${MOTIVO_MAX} caracteres)` : ' (opcional)'}
          </label>
          <textarea
            value={motivo}
            onChange={(e) => setMotivo(e.target.value.slice(0, MOTIVO_MAX))}
            rows={3}
            placeholder="Ex.: Nota emitida com valor incorreto"
            className="w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
          />
          {autorizada && (
            <p className={`text-[11px] mt-1 ${motivoOk ? 'text-slate-500' : 'text-red-600 dark:text-red-400'}`}>
              {len}/{MOTIVO_MAX}
              {len < MOTIVO_MIN ? ` — faltam ${MOTIVO_MIN - len} caractere(s)` : ''}
            </p>
          )}
        </div>

        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="flex-1 border rounded-lg py-2 text-sm">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(motivo.trim(), autorizada && tipo === 'nfse' ? cMotivo : undefined)}
            disabled={saving || !motivoOk}
            className="flex-1 bg-red-600 text-white rounded-lg py-2 text-sm font-medium disabled:opacity-50"
          >
            {saving ? (autorizada ? 'Enviando ao Fisco…' : 'Cancelando…') : 'Confirmar cancelamento'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Envio de XML + DANFE/DANFSe por e-mail. Aceita vários endereços separados por vírgula ou ponto e vírgula. */
export function EnviarEmailNotaModal({
  tipo,
  emailPadrao,
  ultimoEnvio,
  saving,
  onClose,
  onConfirm,
}: {
  tipo: 'nfe' | 'nfse';
  emailPadrao?: string | null;
  ultimoEnvio?: { em?: string | null; para?: string | null };
  saving: boolean;
  onClose: () => void;
  onConfirm: (para: string[]) => void;
}) {
  const [para, setPara] = useState(emailPadrao ?? '');
  const lista = para
    .split(/[;,\s]+/)
    .map((e) => e.trim())
    .filter(Boolean);
  const validos = lista.filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  const ok = validos.length > 0 && validos.length === lista.length && validos.length <= 5;
  const rotulo = tipo === 'nfse' ? 'NFS-e' : 'NF-e';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="bg-white dark:bg-slate-900 rounded-xl border shadow-xl p-6 w-full max-w-md space-y-4">
        <h2 className="text-lg font-bold">Enviar {rotulo} por e-mail</h2>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Vão anexados o XML autorizado e a {tipo === 'nfse' ? 'DANFSe' : 'DANFE'} para impressão. Respostas do cliente
          chegam no e-mail cadastrado da empresa.
        </p>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Para (até 5)</label>
          <input
            type="text"
            value={para}
            onChange={(e) => setPara(e.target.value)}
            placeholder="cliente@empresa.com.br; financeiro@empresa.com.br"
            className="w-full border rounded-lg px-3 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
          />
          {!emailPadrao && (
            <p className="text-[11px] mt-1 text-slate-500">O destinatário não tem e-mail no cadastro.</p>
          )}
          {lista.length > 0 && !ok && (
            <p className="text-[11px] mt-1 text-red-600 dark:text-red-400">Revise os endereços (máximo 5).</p>
          )}
        </div>
        {ultimoEnvio?.em && (
          <p className="text-xs text-slate-500">
            Último envio: {new Date(ultimoEnvio.em).toLocaleString('pt-BR')}
            {ultimoEnvio.para ? ` para ${ultimoEnvio.para}` : ''}
          </p>
        )}
        <div className="flex gap-3">
          <button type="button" onClick={onClose} disabled={saving} className="flex-1 border rounded-lg py-2 text-sm">
            Voltar
          </button>
          <button
            type="button"
            onClick={() => onConfirm(validos)}
            disabled={saving || !ok}
            className="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg py-2 text-sm font-medium disabled:opacity-50"
          >
            {saving ? 'Enviando…' : 'Enviar'}
          </button>
        </div>
      </div>
    </div>
  );
}
