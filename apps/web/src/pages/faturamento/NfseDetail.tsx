import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { notasService, type NotaFiscal, type NFStatus } from '../../services/faturamentoService';
import { fmtBRL, fmtDate } from '../../utils/format';
import { useErrorNotification } from '../../context/ErrorNotificationContext';
import Tabs, { type Tab } from '../../components/common/Tabs';
import {
  NotaFinanceiroTab,
  type NotaFinanceiroConta,
  type NotaFinanceiroLancamento,
} from '../../components/faturamento/NotaFinanceiroTab';
import PageContainer from '../../components/common/PageContainer';
import {
  AvisoSemFinanceiro,
  CancelarNotaModal,
  EnviarEmailNotaModal,
  TransmitirFaturarModal,
  condicaoPadrao,
  type CondicaoPagamentoForm,
} from '../../components/faturamento/NotaCicloModals';
import { SubstituirNfseModal } from '../../components/faturamento/SubstituirNfseModal';
import type { ErrorLogEntry } from '../../utils/errorLogger';
import { baixarBlob } from '../../utils/arquivo';

const STATUS_STYLE: Record<NFStatus, string> = {
  rascunho: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  pendente_emissao: 'bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300',
  autorizada: 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  emitida: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  cancelada: 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300',
  inutilizada: 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400',
};

const STATUS_LABEL: Record<NFStatus, string> = {
  rascunho: 'Rascunho',
  pendente_emissao: 'XML/DPS gerado',
  autorizada: 'Autorizada — sem financeiro',
  emitida: 'Faturada (ERP)',
  cancelada: 'Cancelada',
  inutilizada: 'Inutilizada',
};

const fmtPct = (v?: number | null) => (v != null ? `${v}%` : '—');

type FaturarStep = { label: string; status: 'pending' | 'running' | 'done' | 'error' };
interface CondicaoPagamento {
  parcelas: number;
  vencimento: string;
  intervalo_dias: number;
}

function fmtLogWhen(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR');
  } catch {
    return iso;
  }
}

export default function NfseDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { reportError, notify } = useErrorNotification();

  const [nota, setNota] = useState<NotaFiscal | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyPrep, setBusyPrep] = useState(false);
  const [busyTx, setBusyTx] = useState(false);
  const [xmlToolsBusy, setXmlToolsBusy] = useState(false);

  const [notaLogs, setNotaLogs] = useState<ErrorLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsTotal, setLogsTotal] = useState(0);

  const [contasReceber, setContasReceber] = useState<NotaFinanceiroConta[]>([]);
  const [lancamentos, setLancamentos] = useState<NotaFinanceiroLancamento[]>([]);
  const [finLoading, setFinLoading] = useState(false);

  const [modal, setModal] = useState<'faturar' | 'cancel' | 'email' | 'transmitir' | 'substituir' | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyConsulta, setBusyConsulta] = useState(false);
  const [faturarSteps, setFaturarSteps] = useState<FaturarStep[]>([]);
  const [faturarDone, setFaturarDone] = useState(false);
  const [faturarConfirmando, setFaturarConfirmando] = useState(false);
  const [faturarError, setFaturarError] = useState('');
  const [condicao, setCondicao] = useState<CondicaoPagamento>({
    parcelas: 1,
    vencimento: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    intervalo_dias: 30,
  });

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const n = await notasService.get(id);
      setNota(n);
    } catch (err) {
      setNota(null);
      reportError('Erro ao carregar NFS-e.', err, 'Faturamento NFS-e');
    } finally {
      setLoading(false);
    }
  }, [id, reportError]);

  const loadNotaLogs = useCallback(async () => {
    if (!id) return;
    setLogsLoading(true);
    try {
      const page = await notasService.listEventos(id, { page: 0, limit: 100 });
      const sorted = [...page.events].sort((a, b) => {
        const ta = Date.parse(a.created_at || a.timestamp || '') || 0;
        const tb = Date.parse(b.created_at || b.timestamp || '') || 0;
        return tb - ta;
      });
      setNotaLogs(sorted);
      setLogsTotal(page.total);
    } catch (err) {
      setNotaLogs([]);
      setLogsTotal(0);
      reportError('Erro ao carregar histórico da NFS-e.', err, 'Faturamento NFS-e');
    } finally {
      setLogsLoading(false);
    }
  }, [id, reportError]);

  const loadFinanceiro = useCallback(async () => {
    if (!id) return;
    setFinLoading(true);
    try {
      const r = await notasService.listFinanceiro(id);
      setContasReceber(r.contasReceber);
      setLancamentos(r.lancamentos);
    } catch (err) {
      setContasReceber([]);
      setLancamentos([]);
      reportError('Erro ao carregar financeiro da NFS-e.', err, 'Faturamento NFS-e');
    } finally {
      setFinLoading(false);
    }
  }, [id, reportError]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (nota?.id) void loadNotaLogs();
  }, [nota?.id, loadNotaLogs]);

  useEffect(() => {
    if (nota?.id) void loadFinanceiro();
  }, [nota?.id, loadFinanceiro]);

  const handlePreparar = async (force = false) => {
    if (!nota) return;
    setBusyPrep(true);
    try {
      const r = await notasService.prepararNfse(nota.id, { force });
      notify(
        `${r.message}${r.signed ? ' Assinatura digital aplicada.' : ''} Adapter: ${r.adapter}.`,
        'success',
      );
      await load();
      void loadNotaLogs();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      if (msg) notify(msg, 'warning');
      else {
        reportError('Erro ao gerar XML/DPS da NFS-e.', err, 'Faturamento NFS-e');
        void loadNotaLogs();
      }
    } finally {
      setBusyPrep(false);
    }
  };

  const handleTransmitir = async (condicao: CondicaoPagamentoForm) => {
    if (!nota) return;
    setBusyTx(true);
    try {
      // Sempre regenera antes de transmitir (Assinatura RPS + layout precisam estar atuais).
      const prep = await notasService.prepararNfse(nota.id, {
        force: Boolean(nota.xml_path) || nota.status === 'pendente_emissao',
      });
      notify(prep.message, 'info');
      const r = await notasService.transmitirNfse(nota.id, condicao);
      setModal(null);
      const fat = r.faturamento;
      if (fat && !fat.ok) {
        notify(`${r.message} Motivo: ${fat.erro}`, 'warning');
      } else {
        const sub = fat?.ok ? fat.substituicao : undefined;
        notify(
          `${r.message} Protocolo: ${r.protocolo ?? '—'}.` +
            (fat?.ok && fat.parcelasCriadas ? ` ${fat.parcelasCriadas} parcela(s) no Contas a Receber.` : '') +
            (sub ? ` ${sub.titulosTransferidos} título(s) passaram da NFS-e substituída para esta.${sub.aviso ? ` ${sub.aviso}` : ''}` : ''),
          sub?.aviso ? 'warning' : 'success',
        );
      }
      await load();
      void loadNotaLogs();
      void loadFinanceiro();
    } catch (err: unknown) {
      const msg = (err as { response?: { data?: { error?: string } } })?.response?.data?.error;
      if (msg) notify(msg, 'warning');
      else {
        reportError('Erro ao transmitir NFS-e ao Emissor Nacional.', err, 'Faturamento NFS-e');
        void loadNotaLogs();
      }
      setModal(null);
      await load();
    } finally {
      setBusyTx(false);
    }
  };

  const handleDownloadXml = async () => {
    if (!nota) return;
    setXmlToolsBusy(true);
    try {
      const blob = await notasService.downloadXml(nota.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const n = String(nota.numero ?? 0).padStart(6, '0');
      const serie = nota.serie || '1';
      a.download = `NFSe-${n}-${serie}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Download do XML iniciado.', 'info');
    } catch (err: unknown) {
      reportError('Erro ao baixar XML da NFS-e.', err, 'Faturamento NFS-e');
      void loadNotaLogs();
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const handleBaixarDanfse = async () => {
    if (!nota?.protocolo_autorizacao) return;
    setXmlToolsBusy(true);
    try {
      const { blob, nome } = await notasService.documentoPdf(nota.id);
      baixarBlob(blob, nome);
    } catch (err: unknown) {
      reportError(err instanceof Error && err.message ? err.message : 'Erro ao baixar a DANFSe.', err, 'Faturamento NFS-e');
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const handleDanfePreview = async () => {
    if (!nota) return;
    setXmlToolsBusy(true);
    try {
      // Depois da autorização: DANFSe oficial em PDF (NT 008); antes, a prévia HTML.
      const blob = nota.protocolo_autorizacao
        ? (await notasService.documentoPdf(nota.id)).blob
        : await notasService.danfePreviewBlob(nota.id);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
    } catch (err: unknown) {
      reportError(err instanceof Error && err.message ? err.message : 'Erro ao abrir a DANFSe.', err, 'Faturamento NFS-e');
      void loadNotaLogs();
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const apiError = (err: unknown) =>
    (err as { response?: { data?: { error?: string } } })?.response?.data?.error;

  const handleCancel = async (motivo: string, cMotivo?: 1 | 2 | 9) => {
    if (!nota) return;
    setSaving(true);
    try {
      const r = await notasService.cancelar(nota.id, motivo, cMotivo);
      setModal(null);
      const e = r.estorno;
      const estorno =
        e && (e.contasCanceladas || e.movimentosEstornados || e.lancamentosEstornados)
          ? ` Estornos: ${e.contasCanceladas} título(s), ${e.lancamentosEstornados} lançamento(s).`
          : '';
      notify(`${r.message}${estorno}`, 'success');
      await load();
      void loadFinanceiro();
    } catch (err) {
      const msg = apiError(err);
      if (msg) notify(msg, 'warning');
      else reportError('Erro ao cancelar NFS-e.', err, 'Faturamento NFS-e');
    } finally {
      setSaving(false);
      void loadNotaLogs();
    }
  };

  const handleConsultar = async () => {
    if (!nota) return;
    setBusyConsulta(true);
    try {
      const r = await notasService.consultarSituacao(nota.id);
      const situ: Record<string, string> = {
        autorizada: 'autorizada',
        cancelada: 'cancelada',
        denegada: 'denegada',
        nao_consta: 'não consta no Sistema Nacional',
        outra: 'indefinida',
      };
      notify(
        `Situação no Sistema Nacional: ${situ[r.situacao] ?? r.situacao}.` +
          (r.atualizada ? ` ERP atualizado (${r.alteracoes.join(', ')}).` : ` ${r.mensagem}`),
        r.atualizada ? 'success' : 'info',
      );
      if (r.atualizada) {
        await load();
        void loadFinanceiro();
      }
    } catch (err) {
      const msg = apiError(err);
      if (msg) notify(msg, 'warning');
      else reportError('Erro ao consultar a NFS-e.', err, 'Faturamento NFS-e');
    } finally {
      setBusyConsulta(false);
      void loadNotaLogs();
    }
  };

  const handleEnviarEmail = async (para: string[]) => {
    if (!nota) return;
    setSaving(true);
    try {
      const r = await notasService.enviarEmail(nota.id, para);
      setModal(null);
      notify(r.message, 'success');
      await load();
    } catch (err) {
      const msg = apiError(err);
      if (msg) notify(msg, 'warning');
      else reportError('Erro ao enviar a NFS-e por e-mail.', err, 'Faturamento NFS-e');
    } finally {
      setSaving(false);
      void loadNotaLogs();
    }
  };

  const setStep = (idx: number, status: FaturarStep['status']) =>
    setFaturarSteps((prev) => prev.map((s, i) => (i === idx ? { ...s, status } : s)));

  const confirmarFaturamento = () => {
    setFaturarConfirmando(true);
    setFaturarError('');
    setFaturarSteps([
      { label: 'Confirmando autorização municipal', status: 'pending' },
      { label: 'Faturando no ERP', status: 'pending' },
      { label: `Gerando ${condicao.parcelas}x em Contas a Receber`, status: 'pending' },
      { label: 'Finalizando faturamento ERP', status: 'pending' },
    ]);
    void (async () => {
      if (!nota) return;
      setSaving(true);
      try {
        setStep(0, 'running');
        await new Promise((r) => setTimeout(r, 300));
        setStep(0, 'done');
        setStep(1, 'running');
        const res = await notasService.faturar(nota.id, condicao);
        setStep(1, 'done');
        setStep(2, 'running');
        await new Promise((r) => setTimeout(r, 200));
        setFaturarSteps((prev) =>
          prev.map((s, i) =>
            i === 2
              ? {
                  ...s,
                  status: 'done',
                  label:
                    res.parcelas_criadas > 0
                      ? `${res.parcelas_criadas} parcela(s) em Contas a Receber`
                      : 'Sem destinatário — Contas a Receber não gerado',
                }
              : s,
          ),
        );
        setStep(3, 'running');
        await new Promise((r) => setTimeout(r, 200));
        setStep(3, 'done');
        setFaturarDone(true);
        notify('Faturamento ERP concluído (financeiro).', 'success');
        await load();
        void loadFinanceiro();
      } catch (err: unknown) {
        setFaturarSteps((prev) =>
          prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
        );
        const msg =
          (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
          'Erro ao faturar NFS-e.';
        setFaturarError(msg);
        reportError('Erro ao faturar NFS-e.', err, 'Faturamento NFS-e');
        void loadNotaLogs();
      } finally {
        setSaving(false);
      }
    })();
  };

  const podeGerar =
    nota &&
    nota.status !== 'emitida' &&
    nota.status !== 'cancelada' &&
    !nota.protocolo_autorizacao;
  const podeTransmitir =
    nota &&
    !nota.protocolo_autorizacao &&
    (nota.status === 'rascunho' || nota.status === 'pendente_emissao');
  const podeFaturarErp =
    nota &&
    nota.status !== 'emitida' &&
    nota.status !== 'cancelada' &&
    Boolean(nota.protocolo_autorizacao || nota.status === 'autorizada');
  // Substituição (Sistema Nacional): só da NFS-e autorizada que ainda não foi substituída.
  const podeSubstituir =
    nota && Boolean(nota.protocolo_autorizacao) && (nota.status === 'autorizada' || nota.status === 'emitida') && !nota.substituida_por_id;
  const ehSubstituta = Boolean(nota?.substitui_nota_id);

  const retornoPrefeituraRejeicao = (cstat: string | null | undefined) =>
    /^(306|307|1\d{3}|2\d{3}|5\d{2})$/.test(String(cstat || '').trim());

  const tabs: Tab[] = (() => {
    if (!nota) return [];

    const temRetornoPrefeitura = Boolean(
      nota.protocolo_autorizacao ||
        nota.chave_acesso ||
        nota.cstat_ultimo ||
        nota.xmotivo_ultimo ||
        nota.transmissao_erro ||
        nota.data_autorizacao,
    );
    const retornoRejeitado =
      Boolean(nota.transmissao_erro) ||
      (retornoPrefeituraRejeicao(nota.cstat_ultimo) && !nota.protocolo_autorizacao) ||
      (nota.protocolo_autorizacao === 'TESTE' &&
        retornoPrefeituraRejeicao(nota.cstat_ultimo));

    const retornoPrefeituraCard = temRetornoPrefeitura ? (
      <div
        className={`rounded-xl border px-4 py-3 text-sm space-y-1.5 ${
          retornoRejeitado
            ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
            : 'border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40'
        }`}
      >
        <p
          className={`font-semibold ${
            retornoRejeitado
              ? 'text-amber-900 dark:text-amber-200'
              : 'text-sky-900 dark:text-sky-200'
          }`}
        >
          {retornoRejeitado ? 'Retorno do Emissor Nacional (rejeição/alerta)' : 'Retorno do Emissor Nacional'}
        </p>
        {nota.protocolo_autorizacao && (
          <p
            className={`font-mono text-xs ${
              retornoRejeitado
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-sky-800 dark:text-sky-300'
            }`}
          >
            Protocolo/nº: {nota.protocolo_autorizacao}
          </p>
        )}
        {nota.data_autorizacao && (
          <p
            className={`text-xs ${
              retornoRejeitado
                ? 'text-amber-700 dark:text-amber-400'
                : 'text-sky-700 dark:text-sky-400'
            }`}
          >
            Recebido em {fmtDate(nota.data_autorizacao)}
            {nota.data_autorizacao.includes('T')
              ? ` · ${new Date(nota.data_autorizacao).toLocaleTimeString('pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                })}`
              : ''}
          </p>
        )}
        {(nota.cstat_ultimo || nota.xmotivo_ultimo) && (
          <p
            className={`text-xs ${
              retornoRejeitado
                ? 'text-amber-800 dark:text-amber-200 font-medium'
                : 'text-sky-700 dark:text-sky-400'
            }`}
          >
            {nota.cstat_ultimo ? `Código ${nota.cstat_ultimo}` : 'Retorno'}
            {nota.xmotivo_ultimo ? ` — ${nota.xmotivo_ultimo}` : ''}
          </p>
        )}
        {nota.transmissao_erro &&
          !(
            nota.cstat_ultimo &&
            nota.xmotivo_ultimo &&
            nota.transmissao_erro.includes(String(nota.xmotivo_ultimo))
          ) && (
            <p className="text-xs text-amber-900 dark:text-amber-100">{nota.transmissao_erro}</p>
          )}
        {nota.chave_acesso && (
          <p
            className={`text-xs break-all font-mono ${
              retornoRejeitado
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-sky-800 dark:text-sky-300'
            }`}
          >
            Chave: {nota.chave_acesso}
          </p>
        )}
        {nota.protocolo_autorizacao === 'TESTE' &&
          /^(306|307)$/.test(String(nota.cstat_ultimo || '').trim()) && (
            <p className="text-xs text-amber-800 dark:text-amber-200 pt-0.5">
              Homologação retornou alerta de cadastro — o código municipal precisa estar liberado no
              Cadastro fiscal do prestador no Emissor Nacional.
            </p>
          )}
        {!retornoRejeitado && nota.protocolo_autorizacao && nota.status !== 'emitida' && (
          <p className="text-xs text-sky-800 dark:text-sky-300 pt-1">
            Próximo passo: <strong>Faturar no ERP</strong> (parcelas no Contas a Receber).
          </p>
        )}
      </div>
    ) : null;

    const detalhes = (
      <div className="space-y-5">
        {retornoPrefeituraCard}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <div className="bg-slate-50 dark:bg-slate-800 rounded-xl p-4 space-y-1">
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              Tomador
            </p>
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {nota.destinatario || '—'}
            </p>
            {nota.cpf_cnpj && (
              <p className="text-xs text-slate-500 font-mono">{nota.cpf_cnpj}</p>
            )}
          </div>
          <div className="bg-slate-50 dark:bg-slate-800 rounded-xl p-4 space-y-1">
            <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
              Emissão / serviço
            </p>
            <p className="font-medium text-slate-700 dark:text-slate-200">
              {fmtDate(nota.data_emissao || nota.created_at)}
            </p>
            {nota.codigo_servico && (
              <p className="text-xs text-slate-500">Cód. serviço: {nota.codigo_servico}</p>
            )}
            {nota.serie && (
              <p className="text-xs text-slate-500">Série RPS/DPS: {nota.serie}</p>
            )}
          </div>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800 rounded-xl p-4 space-y-1">
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide">
            Serviço
          </p>
          <p className="text-sm text-slate-700 dark:text-slate-200">
            {nota.descricao_servico || '—'}
          </p>
        </div>

        <div className="bg-slate-50 dark:bg-slate-800 rounded-xl p-4 space-y-2 text-sm">
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wide mb-2">
            Valores
          </p>
          <div className="flex justify-between text-slate-600 dark:text-slate-300">
            <span>Valor do serviço:</span>
            <span className="tabular-nums">
              {fmtBRL(nota.valor_produtos ?? nota.valor_total)}
            </span>
          </div>
          {nota.aliquota_iss != null && (
            <div className="flex justify-between text-amber-600 dark:text-amber-400">
              <span>ISS ({fmtPct(nota.aliquota_iss)}):</span>
              <span className="tabular-nums">{fmtBRL(nota.valor_iss ?? 0)}</span>
            </div>
          )}
          {(nota.valor_desconto ?? 0) > 0 && (
            <div className="flex justify-between text-slate-500">
              <span>Desconto:</span>
              <span>-{fmtBRL(nota.valor_desconto ?? 0)}</span>
            </div>
          )}
          <div className="flex justify-between font-bold text-slate-800 dark:text-slate-100 border-t border-slate-200 dark:border-slate-700 pt-2">
            <span>Total:</span>
            <span className="text-brand-600 dark:text-brand-400 text-base tabular-nums">
              {fmtBRL(nota.valor_total)}
            </span>
          </div>
        </div>

        {nota.substitui_nota_id && (
          <div className="text-xs rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 space-y-0.5">
            <p className="font-semibold">NFS-e substituta (motivo {nota.subst_motivo ?? '—'})</p>
            <p>
              Substitui a NFS-e <span className="font-mono">{nota.chave_substituida}</span> ·{' '}
              <Link to={`/faturamento/nfse/${nota.substitui_nota_id}`} className="underline">
                abrir a original
              </Link>
            </p>
            <p>
              {nota.protocolo_autorizacao
                ? 'A NFS-e original foi cancelada por substituição e os títulos dela passaram para esta nota.'
                : 'Quando esta for autorizada, a Sefin cancela a original por substituição e os títulos dela passam para esta nota.'}
            </p>
          </div>
        )}
        {nota.substituida_por_id && (
          <div className="text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 px-3 py-2">
            Esta NFS-e foi <strong>substituída</strong> ·{' '}
            <Link to={`/faturamento/nfse/${nota.substituida_por_id}`} className="underline">
              abrir a substituta
            </Link>
          </div>
        )}

        {nota.observacoes && (
          <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 rounded-lg px-3 py-2">
            <span className="font-semibold">Obs: </span>
            {nota.observacoes}
          </p>
        )}

        {(nota.xml_path ||
          nota.status === 'pendente_emissao' ||
          nota.status === 'autorizada' ||
          nota.status === 'emitida') && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-4 py-3 text-xs space-y-2">
            <p className="font-semibold text-slate-600 dark:text-slate-300">XML / documento auxiliar</p>
            {nota.xml_path && (
              <p className="text-[11px] text-slate-500 dark:text-slate-400 break-all font-mono">
                {nota.xml_path}
              </p>
            )}
            {nota.protocolo_autorizacao && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300">
                Protocolo/nº Emissor Nacional:{' '}
                <span className="font-mono font-medium">{nota.protocolo_autorizacao}</span>
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleDownloadXml()}
                disabled={xmlToolsBusy}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Baixar XML
              </button>
              <button
                type="button"
                onClick={() => void handleDanfePreview()}
                disabled={xmlToolsBusy}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {nota.protocolo_autorizacao ? 'DANFSe (PDF)' : 'Prévia DANFSe'}
              </button>
              {nota.protocolo_autorizacao && (
                <button
                type="button"
                onClick={() => void handleBaixarDanfse()}
                disabled={xmlToolsBusy}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                Baixar PDF
              </button>
              )}
            </div>
          </div>
        )}

        {podeFaturarErp && (
          <AvisoSemFinanceiro
            onFaturar={() => {
              setFaturarDone(false);
              setFaturarConfirmando(false);
              setFaturarError('');
              setModal('faturar');
            }}
          />
        )}

        {nota.motivo_cancelamento && (
          <p className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-800 rounded-lg px-3 py-2">
            <span className="font-semibold">Cancelamento: </span>
            {nota.motivo_cancelamento}
          </p>
        )}

        <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => navigate('/faturamento/nfse')}
            className="px-4 py-2.5 text-sm border border-slate-300 dark:border-slate-600 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Voltar
          </button>
          {podeGerar && (
            <button
              type="button"
              onClick={() => handlePreparar(nota.status === 'pendente_emissao')}
              disabled={busyPrep || busyTx}
              className="px-4 py-2.5 text-sm bg-slate-700 hover:bg-slate-800 text-white font-medium rounded-xl disabled:opacity-50"
            >
              {busyPrep
                ? 'Gerando…'
                : nota.status === 'pendente_emissao'
                  ? 'Regerar XML/DPS'
                  : 'Gerar XML/DPS'}
            </button>
          )}
          {podeTransmitir && (
            <button
              type="button"
              onClick={() => (ehSubstituta ? void handleTransmitir(condicaoPadrao()) : setModal('transmitir'))}
              disabled={busyTx || busyPrep}
              className="px-4 py-2.5 text-sm bg-sky-600 hover:bg-sky-700 text-white font-semibold rounded-xl disabled:opacity-50"
            >
              {busyTx ? 'Transmitindo…' : ehSubstituta ? 'Transmitir substituta' : 'Transmitir e faturar'}
            </button>
          )}
          {podeFaturarErp && (
            <button
              type="button"
              onClick={() => {
                setFaturarDone(false);
                setFaturarConfirmando(false);
                setFaturarError('');
                setCondicao({
                  parcelas: 1,
                  vencimento: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
                  intervalo_dias: 30,
                });
                setModal('faturar');
              }}
              className="px-4 py-2.5 text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-semibold rounded-xl"
            >
              Faturar no ERP
            </button>
          )}
          {nota.protocolo_autorizacao && nota.status !== 'cancelada' && (
            <button
              type="button"
              onClick={() => setModal('email')}
              className="px-4 py-2.5 text-sm bg-indigo-600 hover:bg-indigo-700 text-white font-medium rounded-xl"
            >
              Enviar por e-mail
            </button>
          )}
          {podeSubstituir && (
            <button
              type="button"
              onClick={() => setModal('substituir')}
              className="px-4 py-2.5 text-sm border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-200 bg-amber-50 dark:bg-amber-950/40 hover:bg-amber-100 font-medium rounded-xl"
            >
              Substituir NFS-e
            </button>
          )}
          {(nota.xml_path || nota.protocolo_autorizacao) && (
            <button
              type="button"
              onClick={() => void handleConsultar()}
              disabled={busyConsulta || busyTx}
              title="Consulta o Sistema Nacional e sincroniza autorização ou cancelamento"
              className="px-4 py-2.5 text-sm border border-slate-300 dark:border-slate-600 rounded-xl text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              {busyConsulta ? 'Consultando…' : 'Consultar situação'}
            </button>
          )}
          {nota.status !== 'cancelada' && (
            <button
              type="button"
              onClick={() => setModal('cancel')}
              className="px-4 py-2.5 text-sm bg-red-600 hover:bg-red-700 text-white font-medium rounded-xl"
            >
              {nota.protocolo_autorizacao ? 'Cancelar NFS-e' : 'Descartar'}
            </button>
          )}
          <Link
            to="/configuracoes/nfse"
            className="px-4 py-2.5 text-sm border border-slate-300 dark:border-slate-600 rounded-xl text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            Configurar emissão
          </Link>
        </div>
      </div>
    );

    const logsContent = (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Eventos e erros desta nota ({logsTotal}), do mais recente ao mais antigo.
          </p>
          <button
            type="button"
            onClick={() => void loadNotaLogs()}
            disabled={logsLoading}
            className="text-xs font-medium text-brand-600 hover:underline disabled:opacity-50"
          >
            {logsLoading ? 'Atualizando…' : 'Atualizar'}
          </button>
        </div>

        {temRetornoPrefeitura && (
          <div
            className={`rounded-xl border px-4 py-3 text-sm space-y-1 ${
              retornoRejeitado
                ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
                : 'border-sky-200 dark:border-sky-900 bg-sky-50 dark:bg-sky-950/40'
            }`}
          >
            <p
              className={`text-xs font-semibold uppercase tracking-wide ${
                retornoRejeitado
                  ? 'text-amber-800 dark:text-amber-200'
                  : 'text-sky-800 dark:text-sky-200'
              }`}
            >
              Último retorno do Emissor Nacional (campo da nota)
            </p>
            {nota.protocolo_autorizacao && (
              <p
                className={`font-mono text-xs ${
                  retornoRejeitado
                    ? 'text-amber-900 dark:text-amber-100'
                    : 'text-sky-900 dark:text-sky-100'
                }`}
              >
                Protocolo/nº: {nota.protocolo_autorizacao}
              </p>
            )}
            {(nota.cstat_ultimo || nota.xmotivo_ultimo) && (
              <p
                className={`text-xs ${
                  retornoRejeitado
                    ? 'text-amber-900 dark:text-amber-100'
                    : 'text-sky-800 dark:text-sky-200'
                }`}
              >
                {nota.cstat_ultimo ? `Código ${nota.cstat_ultimo}` : 'Retorno'}
                {nota.xmotivo_ultimo ? ` — ${nota.xmotivo_ultimo}` : ''}
              </p>
            )}
            {nota.transmissao_erro &&
              !(
                nota.cstat_ultimo &&
                nota.xmotivo_ultimo &&
                nota.transmissao_erro.includes(String(nota.xmotivo_ultimo))
              ) && (
                <p className="text-amber-900 dark:text-amber-100">{nota.transmissao_erro}</p>
              )}
            {nota.data_autorizacao && (
              <p
                className={`text-xs ${
                  retornoRejeitado
                    ? 'text-amber-700 dark:text-amber-400'
                    : 'text-sky-700 dark:text-sky-400'
                }`}
              >
                Recebido em {fmtDate(nota.data_autorizacao)}
              </p>
            )}
          </div>
        )}

        {logsLoading && notaLogs.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">Carregando logs…</p>
        ) : notaLogs.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            Nenhum evento registrado ainda. Transmita a nota para gravar o histórico aqui.
          </p>
        ) : (
          <ul className="space-y-2">
            {notaLogs.map((log) => (
              <li key={log.id}>
                <Link
                  to={`/configuracoes/logs/${log.id}`}
                  className="block rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 hover:border-brand-300 dark:hover:border-brand-700 transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-100">
                      {log.friendly_message}
                    </p>
                    <time className="text-[11px] text-slate-500 whitespace-nowrap">
                      {fmtLogWhen(log.created_at || log.timestamp)}
                    </time>
                  </div>
                  {log.context && (
                    <p className="text-xs text-slate-500 mt-1">{log.context}</p>
                  )}
                  {log.technical && (
                    <pre className="mt-2 text-[11px] font-mono text-slate-600 dark:text-slate-400 whitespace-pre-wrap max-h-24 overflow-y-auto">
                      {log.technical}
                    </pre>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );

    return [
      { id: 'detalhes', label: 'Detalhes', content: detalhes },
      {
        id: 'financeiro',
        label: 'Financeiro',
        count: contasReceber.length + lancamentos.length || undefined,
        content: (
          <NotaFinanceiroTab
            loading={finLoading}
            contasReceber={contasReceber}
            lancamentos={lancamentos}
            onRefresh={() => void loadFinanceiro()}
          />
        ),
      },
      {
        id: 'logs',
        label: 'Logs',
        count: logsTotal > 0 ? logsTotal : undefined,
        content: logsContent,
      },
    ];
  })();

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24">
        <svg className="animate-spin w-8 h-8 text-brand-500" fill="none" viewBox="0 0 24 24">
          <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
          <path
            className="opacity-75"
            fill="currentColor"
            d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
          />
        </svg>
      </div>
    );
  }

  if (!nota) {
    return (
      <div className="space-y-4">
        <Link to="/faturamento/nfse" className="text-sm text-brand-600 hover:underline">
          ← Voltar à lista
        </Link>
        <p className="text-red-600 dark:text-red-400">Nota não encontrada.</p>
      </div>
    );
  }

  return (
    <PageContainer variant="detail" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link
            to="/faturamento/nfse"
            className="text-xs font-medium text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400"
          >
            ← NFS-e
          </Link>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 font-display mt-1">
            NFS-e{' '}
            {nota.numero
              ? `${String(nota.numero).padStart(6, '0')}/${nota.serie ?? '1'}`
              : '(Rascunho)'}
          </h1>
          <span
            className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold mt-2 ${STATUS_STYLE[nota.status] ?? STATUS_STYLE.rascunho}`}
          >
            {nota.substituida_por_id ? 'Substituída' : (STATUS_LABEL[nota.status] ?? nota.status)}
          </span>
          {nota.ambiente === 2 && (
            <span className="ml-2 text-xs text-amber-700 dark:text-amber-400 font-medium">
              Homologação
            </span>
          )}
        </div>
      </div>

      <Tabs tabs={tabs} defaultTab="detalhes" />

      {modal === 'faturar' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-xl p-6 w-full max-w-md space-y-5">
            {!faturarConfirmando && (
              <>
                <h2 className="text-base font-bold text-slate-800 dark:text-slate-100">
                  Condição de pagamento (ERP)
                </h2>
                <p className="text-xs text-slate-500">
                  Após autorização no Emissor Nacional: gera parcelas no Contas a Receber.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Parcelas</label>
                    <select
                      value={condicao.parcelas}
                      onChange={(e) => setCondicao((c) => ({ ...c, parcelas: Number(e.target.value) }))}
                      className="w-full border rounded-lg px-2 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                        <option key={n} value={n}>
                          {n}x
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">1º Venc.</label>
                    <input
                      type="date"
                      value={condicao.vencimento}
                      onChange={(e) => setCondicao((c) => ({ ...c, vencimento: e.target.value }))}
                      className="w-full border rounded-lg px-2 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Intervalo</label>
                    <select
                      value={condicao.intervalo_dias}
                      onChange={(e) =>
                        setCondicao((c) => ({ ...c, intervalo_dias: Number(e.target.value) }))
                      }
                      className="w-full border rounded-lg px-2 py-2 text-sm bg-white dark:bg-slate-800 dark:border-slate-600"
                    >
                      <option value={7}>7 dias</option>
                      <option value={14}>14 dias</option>
                      <option value={30}>30 dias</option>
                      <option value={60}>60 dias</option>
                    </select>
                  </div>
                </div>
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setModal(null)}
                    className="flex-1 px-4 py-2.5 text-sm border rounded-xl"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    onClick={confirmarFaturamento}
                    className="flex-1 px-4 py-2.5 text-sm bg-emerald-600 text-white font-semibold rounded-xl"
                  >
                    Confirmar
                  </button>
                </div>
              </>
            )}
            {faturarConfirmando && (
              <>
                <h2 className="text-base font-bold text-center">
                  {faturarDone ? 'Faturamento ERP concluído!' : 'Processando…'}
                </h2>
                <div className="space-y-3">
                  {faturarSteps.map((step, idx) => (
                    <div key={idx} className="flex items-center gap-3 text-sm">
                      <span
                        className={
                          step.status === 'done'
                            ? 'text-emerald-600'
                            : step.status === 'error'
                              ? 'text-red-600'
                              : step.status === 'running'
                                ? 'text-brand-600'
                                : 'text-slate-400'
                        }
                      >
                        {step.label}
                      </span>
                    </div>
                  ))}
                </div>
                {faturarError && (
                  <p className="text-sm text-red-600 dark:text-red-400">{faturarError}</p>
                )}
                {(faturarDone || faturarError) && (
                  <button
                    type="button"
                    onClick={() => {
                      setModal(null);
                      setFaturarError('');
                    }}
                    disabled={saving}
                    className="w-full px-4 py-2.5 text-sm bg-brand-600 text-white font-semibold rounded-xl"
                  >
                    Fechar
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {modal === 'substituir' && nota && (
        <SubstituirNfseModal
          notaId={nota.id}
          onClose={() => setModal(null)}
          onCriada={(novoId) => {
            setModal(null);
            notify('NFS-e substituta criada. Gere a DPS e transmita.', 'success');
            navigate(`/faturamento/nfse/${novoId}`);
          }}
        />
      )}

      {modal === 'transmitir' && nota && (
        <TransmitirFaturarModal
          tipo="nfse"
          valorTotal={Number(nota.valor_total ?? 0)}
          semDestinatario={!nota.destinatario_id}
          saving={busyTx}
          onClose={() => setModal(null)}
          onConfirm={(cond) => void handleTransmitir(cond)}
        />
      )}

      {modal === 'cancel' && nota && (
        <CancelarNotaModal
          tipo="nfse"
          autorizada={Boolean(nota.protocolo_autorizacao)}
          faturada={nota.status === 'emitida'}
          saving={saving}
          onClose={() => setModal(null)}
          onConfirm={(motivo, cMotivo) => void handleCancel(motivo, cMotivo)}
        />
      )}

      {modal === 'email' && nota && (
        <EnviarEmailNotaModal
          tipo="nfse"
          emailPadrao={nota.email}
          ultimoEnvio={{ em: nota.email_enviado_em, para: nota.email_enviado_para }}
          saving={saving}
          onClose={() => setModal(null)}
          onConfirm={(para) => void handleEnviarEmail(para)}
        />
      )}
    </PageContainer>
  );
}
