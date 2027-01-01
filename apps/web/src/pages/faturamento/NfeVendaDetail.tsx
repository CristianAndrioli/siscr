import { plural } from '../../utils/format';
import { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  contingenciaNfeService,
  notasService,
  type NotaFiscal,
  type NFStatus,
  type VerificacaoAssinaturaNfe,
} from '../../services/faturamentoService';
import { fmtBRL, fmtDate } from '../../utils/format';
import { hojeLocal, somarDias } from '../../utils/dataLocal';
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
import { DevolucaoModal } from '../../components/faturamento/DevolucaoModal';
import { DevolucoesTab } from '../../components/faturamento/DevolucoesTab';
import { resumoDevolucoes, type ResumoDevolucoes } from '../../services/devolucaoService';
import { CartaCorrecaoModal, CartasCorrecaoLista, InutilizarNumeroModal } from '../../components/faturamento/NfeEventosModals';
import { mensagemErro, nfeEventosService, type CartaCorrecao } from '../../services/nfeEventosService';
import type { ErrorLogEntry } from '../../utils/errorLogger';
import { baixarBlob } from '../../utils/arquivo';
import Voltar from '../../components/common/Voltar';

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
  pendente_emissao: 'XML gerado',
  autorizada: 'Autorizada — sem financeiro',
  emitida: 'Faturada (ERP)',
  cancelada: 'Cancelada',
  inutilizada: 'Inutilizada',
};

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

export default function NfeVendaDetail() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { reportError, notify } = useErrorNotification();

  const [nota, setNota] = useState<NotaFiscal | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyXml, setBusyXml] = useState(false);
  const [busyTx, setBusyTx] = useState(false);
  const [busyValidar, setBusyValidar] = useState(false);
  const [xmlToolsBusy, setXmlToolsBusy] = useState(false);
  const [assinaturaVerif, setAssinaturaVerif] = useState<VerificacaoAssinaturaNfe | null>(null);
  const [assinaturaVerifLoading, setAssinaturaVerifLoading] = useState(false);
  const [xmlValidationErrors, setXmlValidationErrors] = useState<
    { path: string; message: string }[]
  >([]);

  const [notaLogs, setNotaLogs] = useState<ErrorLogEntry[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsTotal, setLogsTotal] = useState(0);

  const [contasReceber, setContasReceber] = useState<NotaFinanceiroConta[]>([]);
  const [lancamentos, setLancamentos] = useState<NotaFinanceiroLancamento[]>([]);
  const [finLoading, setFinLoading] = useState(false);

  const [modal, setModal] = useState<'faturar' | 'cancel' | 'email' | 'transmitir' | 'devolucao' | 'cce' | 'inutilizar' | null>(null);
  const [resumoDev, setResumoDev] = useState<ResumoDevolucoes | null>(null);
  const [cartas, setCartas] = useState<CartaCorrecao[]>([]);
  const [eventoBusy, setEventoBusy] = useState(false);
  const [eventoErro, setEventoErro] = useState('');
  const [busyConsulta, setBusyConsulta] = useState(false);
  const [saving, setSaving] = useState(false);
  const [faturarSteps, setFaturarSteps] = useState<FaturarStep[]>([]);
  const [faturarDone, setFaturarDone] = useState(false);
  const [faturarConfirmando, setFaturarConfirmando] = useState(false);
  const [faturarError, setFaturarError] = useState('');
  const [condicao, setCondicao] = useState<CondicaoPagamento>({
    parcelas: 1,
    vencimento: somarDias(hojeLocal(), 30),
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
      reportError('Erro ao carregar NF-e.', err, 'Faturamento NF-e');
    } finally {
      setLoading(false);
    }
  }, [id, reportError]);

  const loadNotaLogs = useCallback(async () => {
    if (!id) return;
    setLogsLoading(true);
    try {
      const page = await notasService.listEventos(id, { page: 0, limit: 50 });
      setNotaLogs(page.events);
      setLogsTotal(page.total);
    } catch {
      setNotaLogs([]);
      setLogsTotal(0);
    } finally {
      setLogsLoading(false);
    }
  }, [id]);

  const loadFinanceiro = useCallback(async () => {
    if (!id) return;
    setFinLoading(true);
    try {
      const r = await notasService.listFinanceiro(id);
      setContasReceber(r.contasReceber);
      setLancamentos(r.lancamentos);
    } catch {
      setContasReceber([]);
      setLancamentos([]);
    } finally {
      setFinLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!nota?.chave_acesso || !nota.id) {
      setAssinaturaVerif(null);
      return;
    }
    let cancelled = false;
    setAssinaturaVerifLoading(true);
    notasService
      .verificacaoAssinatura(nota.id)
      .then((v) => {
        if (!cancelled) setAssinaturaVerif(v);
      })
      .catch(() => {
        if (!cancelled) setAssinaturaVerif(null);
      })
      .finally(() => {
        if (!cancelled) setAssinaturaVerifLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [nota?.id, nota?.chave_acesso]);

  const extractXmlErrors = (err: unknown): { path: string; message: string }[] => {
    const ax = err as {
      response?: { data?: { errors?: { path: string; message: string }[]; code?: string } };
    };
    const list = ax.response?.data?.errors;
    return Array.isArray(list) ? list : [];
  };

  const handlePrepararXml = async (force?: boolean) => {
    if (!nota) return;
    setBusyXml(true);
    setXmlValidationErrors([]);
    try {
      const r = await notasService.prepararXml(nota.id, { force });
      notify(
        r.message +
          (r.signed ? ' Assinatura digital aplicada.' : '') +
          (r.devMode ? ' (modo desenvolvimento)' : ''),
        'success',
      );
      await load();
      void loadNotaLogs();
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { error?: string; code?: string } } };
      setXmlValidationErrors(extractXmlErrors(err));
      if (ax.response?.data?.code === 'NFE_XML_INVALID') {
        notify(ax.response.data.error || 'XML inválido no leiaute — corrija e regenere.', 'warning');
      } else {
        reportError('Erro ao gerar XML da NF-e.', err, 'Faturamento NF-e');
        void loadNotaLogs();
      }
    } finally {
      setBusyXml(false);
    }
  };

  const [busyRegularizar, setBusyRegularizar] = useState(false);
  const handleRegularizar = async () => {
    if (!nota) return;
    setBusyRegularizar(true);
    try {
      const r = await contingenciaNfeService.regularizar(nota.id);
      notify(r.mensagem, 'success');
      await load();
      void loadNotaLogs();
    } catch (err: unknown) {
      reportError('Erro ao conferir o número anterior da nota.', err, 'Faturamento NF-e');
      void loadNotaLogs();
    } finally {
      setBusyRegularizar(false);
    }
  };

  const handleValidarXml = async () => {
    if (!nota) return;
    setBusyValidar(true);
    setXmlValidationErrors([]);
    try {
      const r = await notasService.validarXml(nota.id);
      setXmlValidationErrors(r.errors);
      if (r.ok) {
        notify(r.message || 'XML conforme o leiaute 4.00.', 'success');
      } else {
        notify(r.message || 'Confrontação encontrou problemas no leiaute.', 'warning');
      }
    } catch (err: unknown) {
      setXmlValidationErrors(extractXmlErrors(err));
      reportError('Erro ao validar XML da NF-e.', err, 'Faturamento NF-e');
      void loadNotaLogs();
    } finally {
      setBusyValidar(false);
    }
  };

  const handleTransmitir = async (condicao: CondicaoPagamentoForm) => {
    if (!nota) return;
    setBusyTx(true);
    setXmlValidationErrors([]);
    try {
      // Confrontação local automática antes da SEFAZ (padrão dos ERPs)
      const pre = await notasService.validarXml(nota.id);
      setXmlValidationErrors(pre.errors);
      if (!pre.ok) {
        setModal(null);
        notify('Confrontação do XML falhou — corrija antes de transmitir à SEFAZ.', 'warning');
        return;
      }
      const r = await notasService.transmitir(nota.id, condicao);
      setModal(null);
      const fat = r.faturamento;
      if (fat && !fat.ok) {
        notify(`${r.message} Motivo: ${fat.erro}`, 'warning');
      } else {
        const dev = fat?.ok ? fat.devolucao : undefined;
        notify(
          `${r.message} Protocolo: ${r.protocolo ?? '—'}.` +
            (dev
              ? (dev.abatido ? ` ${fmtBRL(dev.abatido)} abatidos dos títulos da nota de origem.` : '') +
                (dev.credito ? ` ${fmtBRL(dev.credito)} lançados como ${nota.devolucao_origem_tipo === 'compra' ? 'crédito a receber do fornecedor' : 'reembolso a pagar ao cliente'}.` : '') +
                (fat?.ok && fat.itensBaixados ? ` Estoque atualizado em ${plural(fat.itensBaixados, 'item', 'itens')}.` : '')
              : (fat?.ok && fat.parcelasCriadas ? ` ${plural(fat.parcelasCriadas, 'parcela')} no Contas a Receber.` : '') +
                (fat?.ok && fat.itensBaixados ? ` ${plural(fat.itensBaixados, 'item baixado', 'itens baixados')} do estoque.` : '')),
          'success',
        );
      }
      await load();
      void loadNotaLogs();
      void loadFinanceiro();
    } catch (err: unknown) {
      setModal(null);
      const ax = err as {
        response?: { data?: { error?: string; cStat?: string; code?: string } };
      };
      const d = ax.response?.data;
      setXmlValidationErrors(extractXmlErrors(err));
      if (d?.code === 'NFE_XML_INVALID') {
        notify(d.error || 'XML inválido — regenere e valide antes de transmitir.', 'warning');
      } else {
        reportError('Erro ao transmitir NF-e à SEFAZ.', err, 'Faturamento NF-e');
        void loadNotaLogs();
      }
      await load();
    } finally {
      setBusyTx(false);
    }
  };

  const handleDownloadXml = async () => {
    if (!nota?.chave_acesso) return;
    setXmlToolsBusy(true);
    try {
      const blob = await notasService.downloadXml(nota.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${nota.chave_acesso}.xml`;
      a.click();
      URL.revokeObjectURL(url);
      notify('Download do XML iniciado.', 'info');
    } catch (err: unknown) {
      reportError('Erro ao baixar XML da NF-e.', err, 'Faturamento NF-e');
      void loadNotaLogs();
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const handleDanfePreview = async () => {
    if (!nota?.chave_acesso) return;
    setXmlToolsBusy(true);
    try {
      const { blob } = await notasService.documentoPdf(nota.id);
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 120_000);
    } catch (err: unknown) {
      reportError(err instanceof Error && err.message ? err.message : 'Erro ao gerar o DANFE.', err, 'Faturamento NF-e');
      void loadNotaLogs();
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const handleBaixarDanfe = async () => {
    if (!nota?.chave_acesso) return;
    setXmlToolsBusy(true);
    try {
      const { blob, nome } = await notasService.documentoPdf(nota.id);
      baixarBlob(blob, nome);
    } catch (err: unknown) {
      reportError(err instanceof Error && err.message ? err.message : 'Erro ao baixar o DANFE.', err, 'Faturamento NF-e');
    } finally {
      setXmlToolsBusy(false);
    }
  };

  const apiError = (err: unknown) =>
    (err as { response?: { data?: { error?: string } } })?.response?.data?.error;

  const handleCancel = async (motivo: string) => {
    if (!nota) return;
    setSaving(true);
    try {
      const r = await notasService.cancelar(nota.id, motivo);
      setModal(null);
      const e = r.estorno;
      const estorno =
        e && (e.contasCanceladas || e.movimentosEstornados || e.lancamentosEstornados)
          ? ` Estornos: ${plural(e.contasCanceladas, 'título')}, ${plural(e.movimentosEstornados, 'movimentação', 'movimentações')} de estoque, ${plural(e.lancamentosEstornados, 'lançamento')}.`
          : '';
      notify(`${r.message}${estorno}`, 'success');
      await load();
      void loadFinanceiro();
    } catch (err) {
      const msg = apiError(err);
      if (msg) notify(msg, 'warning');
      else reportError('Erro ao cancelar NF-e.', err, 'Faturamento NF-e');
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
        nao_consta: 'não consta na SEFAZ',
        outra: 'indefinida',
      };
      notify(
        `Situação na SEFAZ: ${situ[r.situacao] ?? r.situacao} (${r.cStat}).` +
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
      else reportError('Erro ao consultar a NF-e.', err, 'Faturamento NF-e');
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
      else reportError('Erro ao enviar a NF-e por e-mail.', err, 'Faturamento NF-e');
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
      { label: 'Confirmando autorização SEFAZ', status: 'pending' },
      { label: 'Baixando estoque dos itens', status: 'pending' },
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
        setFaturarSteps((prev) =>
          prev.map((s, i) =>
            i === 1
              ? {
                  ...s,
                  status: 'done',
                  label:
                    res.itens_baixados > 0
                      ? `${plural(res.itens_baixados, 'item', 'itens')} com baixa de estoque`
                      : 'Sem produtos vinculados — estoque não alterado',
                }
              : s,
          ),
        );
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
                      ? `${plural(res.parcelas_criadas, 'parcela')} em Contas a Receber`
                      : 'Sem destinatário — Contas a Receber não gerado',
                }
              : s,
          ),
        );
        setStep(3, 'running');
        await new Promise((r) => setTimeout(r, 200));
        setStep(3, 'done');
        setFaturarDone(true);
        notify('Faturamento ERP concluído (estoque e financeiro).', 'success');
        await load();
        void loadFinanceiro();
      } catch (err) {
        reportError('Erro ao faturar NF-e.', err, 'Faturamento NF-e');
        void loadNotaLogs();
        setFaturarSteps((prev) =>
          prev.map((s) => (s.status === 'running' ? { ...s, status: 'error' } : s)),
        );
        const ax = err as { response?: { data?: { error?: string } } };
        setFaturarError(ax.response?.data?.error || 'Erro ao faturar nota.');
      } finally {
        setSaving(false);
      }
    })();
  };

  const tabs: Tab[] = (() => {
    if (!nota) return [];

    const podeGerarXml =
      nota.status !== 'cancelada' && !nota.protocolo_autorizacao && nota.status !== 'emitida';
    const podeTransmitir =
      Boolean(nota.chave_acesso) &&
      !nota.protocolo_autorizacao &&
      nota.status !== 'cancelada' &&
      nota.status !== 'emitida';
    const podeFaturarErp =
      nota.status !== 'emitida' &&
      nota.status !== 'cancelada' &&
      Boolean(nota.protocolo_autorizacao);
    const ehDevolucao = Number(nota.finalidade ?? 1) === 4;
    // CC-e: só na NF-e autorizada e não cancelada; inutilizar: número de nota nunca autorizada.
    const podeCartaCorrecao = Boolean(nota.protocolo_autorizacao) && (nota.status === 'autorizada' || nota.status === 'emitida');
    const podeInutilizarNumero =
      !nota.protocolo_autorizacao && (nota.status === 'rascunho' || nota.status === 'pendente_emissao') && Boolean(nota.numero);
    // Devolução de venda: só de NF-e de venda autorizada (o cliente sem IE devolveu a mercadoria).
    const podeDevolver =
      !ehDevolucao &&
      Number(nota.tipo_operacao ?? 1) === 1 &&
      Boolean(nota.protocolo_autorizacao) &&
      (nota.status === 'autorizada' || nota.status === 'emitida');

    const detalhes = (
      <div className="space-y-6">
        {nota.status === 'pendente_emissao' && !nota.protocolo_autorizacao && (
          <p className="text-xs text-slate-600 dark:text-slate-400 bg-slate-50 dark:bg-slate-800/80 rounded-lg px-3 py-2 border border-slate-200 dark:border-slate-700">
            XML e chave prontos. Ao transmitir, o SISCR confere o arquivo antes de enviar à Sefaz.
          </p>
        )}

        {nota.protocolo_autorizacao && (
          <div className="rounded-xl border border-brand-200 dark:border-brand-900 bg-brand-50 dark:bg-brand-950/40 px-4 py-3 text-sm space-y-1">
            <p className="font-semibold text-brand-900 dark:text-brand-200">Autorização SEFAZ</p>
            <p className="tabular-nums text-xs text-brand-800 dark:text-brand-300">
              Protocolo: {nota.protocolo_autorizacao}
            </p>
            {nota.data_autorizacao && (
              <p className="text-xs text-brand-700 dark:text-brand-400">
                Recebido: {nota.data_autorizacao}
              </p>
            )}
            {nota.cstat_ultimo && (
              <p className="text-xs text-brand-700 dark:text-brand-400">
                cStat {nota.cstat_ultimo}
                {nota.xmotivo_ultimo ? ` — ${nota.xmotivo_ultimo}` : ''}
              </p>
            )}
            {nota.status !== 'emitida' && (
              <p className="text-xs text-brand-800 dark:text-brand-300 pt-1">
                Próximo passo: <strong>Faturar no ERP</strong> (estoque e parcelas).
              </p>
            )}
          </div>
        )}

        {nota.transmissao_erro && !nota.protocolo_autorizacao && (
          <div className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
            Última tentativa SEFAZ: {nota.transmissao_erro}
          </div>
        )}

        {Number(nota.transmissao_sem_resposta ?? 0) === 1 && !nota.protocolo_autorizacao && (
          <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
            O último envio ficou sem resposta e a nota pode ter sido autorizada. Transmita de novo ou use <strong>Consultar situação</strong>.
            Se a Sefaz estiver fora, veja a <Link to="/faturamento/contingencia-nfe" className="underline">Contingência NF-e</Link>.
          </div>
        )}

        {(nota.tp_emis === 6 || nota.tp_emis === 7) && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
            Emitida em contingência pelo <strong>{nota.tp_emis === 6 ? 'SVC-AN' : 'SVC-RS'}</strong>
            {nota.contingencia_justificativa ? ` — ${nota.contingencia_justificativa}` : ''}.
          </div>
        )}

        {nota.contingencia_anterior_numero != null && nota.contingencia_anterior_situacao && (
          nota.contingencia_anterior_situacao === 'pendente' ? (
            <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-sm text-amber-900 dark:text-amber-200 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
              <span>
                Esta nota saiu em contingência com número novo. O envio anterior (nº {nota.contingencia_anterior_numero}) ficou sem resposta:
                quando a Sefaz voltar, confira para cancelar ou inutilizar esse número.
              </span>
              <button
                type="button"
                className="btn-secondary shrink-0"
                disabled={busyRegularizar}
                onClick={() => void handleRegularizar()}
                title="Consulta o número anterior na Sefaz: autorizado → cancela; não consta → inutiliza"
              >
                {busyRegularizar ? 'Conferindo…' : `Regularizar nº ${nota.contingencia_anterior_numero}`}
              </button>
            </div>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Número anterior {nota.contingencia_anterior_numero}: {nota.contingencia_anterior_situacao}
              {nota.contingencia_anterior_protocolo ? ` (protocolo ${nota.contingencia_anterior_protocolo})` : ''}.
            </p>
          )
        )}

        <div className="grid sm:grid-cols-2 gap-4 text-sm">
          <div className="card p-4 space-y-2">
            <h2 className="titulo-bloco">
              Destinatário
            </h2>
            <p className="font-semibold text-slate-800 dark:text-slate-100">
              {nota.destinatario || '—'}
            </p>
            {nota.cpf_cnpj && <p className="text-xs text-slate-500 tabular-nums">{nota.cpf_cnpj}</p>}
          </div>
          <div className="card p-4 space-y-2">
            <h2 className="titulo-bloco">
              Operação
            </h2>
            <p className="font-medium text-slate-700 dark:text-slate-200">
              {nota.natureza_operacao || '—'}
            </p>
            <p className="text-xs text-slate-500">Criada: {fmtDate(nota.created_at)}</p>
          </div>
        </div>

        {nota.itens && nota.itens.length > 0 && (() => {
          const stItem = (i: (typeof nota.itens)[number]) => (i.icms_st_valor ?? 0) + (i.icms_st_fcp_valor ?? 0);
          const comSt = nota.itens.some((i) => stItem(i) > 0);
          const totalSt = nota.itens.reduce((s, i) => s + stItem(i), 0);
          return (
          <div className="card overflow-hidden">
            <h2 className="titulo-bloco px-4 pt-4 pb-2">
              Itens
            </h2>
            <table className="w-full text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800">
                <tr>
                  {['Descrição', 'Qtd', 'Unid', 'CFOP', 'Vlr. Unit.', 'Total', ...(comSt ? ['ICMS-ST'] : [])].map((h) => (
                    <th
                      key={h}
                      className="text-left px-3 py-2 text-slate-500 dark:text-slate-400 font-semibold"
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {nota.itens.map((item, idx) => (
                  <tr key={idx}>
                    <td className="px-3 py-2 text-slate-700 dark:text-slate-200 max-w-[200px] truncate">
                      {item.descricao}
                    </td>
                    <td className="px-3 py-2 tabular-nums">{item.quantidade}</td>
                    <td className="px-3 py-2 text-slate-500">{item.unidade}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{item.cfop || '—'}</td>
                    <td className="px-3 py-2 tabular-nums">{fmtBRL(item.valorUnitario ?? item.valor_unitario ?? 0)}</td>
                    <td className="px-3 py-2 font-bold tabular-nums">
                      {fmtBRL(item.valor_total ?? 0)}
                    </td>
                    {comSt && (
                      <td className="px-3 py-2 tabular-nums text-slate-600 dark:text-slate-300">
                        {stItem(item) > 0 ? fmtBRL(stItem(item)) : '—'}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex justify-end items-baseline gap-4 text-sm font-semibold">
              {comSt && (
                <span className="text-xs font-normal text-slate-500">
                  inclui ICMS-ST de {fmtBRL(totalSt)} (recolhido por você, fora do DAS)
                </span>
              )}
              <span>
                Total NF-e:{' '}
                <span className="text-brand-600 dark:text-brand-400 ml-2">
                  {fmtBRL(nota.valor_total)}
                </span>
              </span>
            </div>
          </div>
          );
        })()}

        {nota.chave_acesso && (
          <div className="card px-4 py-3 text-xs space-y-2">
            <p className="font-semibold text-slate-600 dark:text-slate-300">Chave de acesso</p>
            <p className="tabular-nums text-xs break-all text-slate-800 dark:text-slate-100">
              {nota.chave_acesso}
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => handleDownloadXml()}
                disabled={xmlToolsBusy}
                className="btn-secondary h-8 px-3 text-[13px]"
              >
                Baixar XML
              </button>
              <button
                type="button"
                onClick={() => handleDanfePreview()}
                disabled={xmlToolsBusy}
                className="btn-secondary h-8 px-3 text-[13px]"
              >
                {nota.protocolo_autorizacao ? 'DANFE (PDF)' : 'Prévia DANFE (PDF)'}
              </button>
              <button
                type="button"
                onClick={() => void handleBaixarDanfe()}
                disabled={xmlToolsBusy}
                className="btn-secondary h-8 px-3 text-[13px]"
              >
                Baixar PDF
              </button>
            </div>
            {assinaturaVerifLoading && <p className="text-slate-500">Verificando assinatura…</p>}
            {!assinaturaVerifLoading && assinaturaVerif && (
              <div
                className={
                  assinaturaVerif.possuiAssinatura && assinaturaVerif.valida
                    ? 'rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 px-2 py-1.5 text-emerald-900 dark:text-emerald-200'
                    : 'rounded-md border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/50 px-2 py-1.5 text-amber-900 dark:text-amber-200'
                }
              >
                <p className="font-medium">{assinaturaVerif.mensagem}</p>
              </div>
            )}
          </div>
        )}

        {xmlValidationErrors.length > 0 && (
          <div className="border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 rounded-xl px-3 py-3 space-y-2">
            <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
              Conferência do leiaute da NF-e: {plural(xmlValidationErrors.length, 'item', 'itens')}
            </p>
            <ul className="text-xs text-amber-900 dark:text-amber-100 space-y-1.5 max-h-48 overflow-y-auto list-none pl-0">
              {xmlValidationErrors.map((e, i) => (
                <li key={`${e.path}-${i}`} className="tabular-nums leading-snug">
                  <span className="text-amber-700 dark:text-amber-300">{e.path}</span>
                  <span className="text-slate-600 dark:text-slate-300"> — {e.message}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        <CartasCorrecaoLista
          cartas={cartas}
          onBaixar={(seq) =>
            void nfeEventosService
              .baixarXmlCartaCorrecao(nota.id, seq)
              .catch(async (e) => reportError(await mensagemErro(e, 'Erro ao baixar o XML da carta de correção.'), e, 'Faturamento NF-e'))
          }
        />

        {ehDevolucao && (
          <div className="text-xs rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 space-y-0.5">
            <p className="font-semibold">
              NF-e de devolução de {nota.devolucao_origem_tipo === 'compra' ? 'compra (saída ao fornecedor)' : 'venda (entrada do cliente)'}
            </p>
            {nota.chave_referenciada && (
              <p>
                Referente à NF-e <span className="font-mono">{nota.chave_referenciada}</span>
                {nota.devolucao_origem_id && (
                  <>
                    {' '}·{' '}
                    <Link
                      to={nota.devolucao_origem_tipo === 'compra' ? `/entrada/notas/${nota.devolucao_origem_id}` : `/faturamento/nf-venda/${nota.devolucao_origem_id}`}
                      className="underline"
                    >
                      abrir nota de origem
                    </Link>
                  </>
                )}
              </p>
            )}
            <p>Sem pagamento (tPag 90). Depois de autorizada, atualiza o estoque e abate os títulos da nota de origem.</p>
          </div>
        )}

        {nota.observacoes && (
          <p className="text-xs text-slate-500 dark:text-slate-400 bg-slate-50 dark:bg-slate-800 rounded-lg px-3 py-2">
            <span className="font-semibold">Obs: </span>
            {nota.observacoes}
          </p>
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

        <div className="flex flex-wrap gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
          {podeGerarXml && (
            <button
              type="button"
              onClick={() => handlePrepararXml(Boolean(nota.chave_acesso))}
              disabled={busyXml}
              className={nota.chave_acesso ? 'btn-secondary' : 'btn-primary'}
            >
              {busyXml ? 'Gerando…' : nota.chave_acesso ? 'Regerar XML' : 'Gerar XML NF-e'}
            </button>
          )}
          {nota.chave_acesso && (
            <button
              type="button"
              onClick={() => handleValidarXml()}
              disabled={busyValidar}
              className="btn-secondary"
            >
              {busyValidar ? 'Validando…' : 'Validar XML'}
            </button>
          )}
          {podeTransmitir && (
            <button
              type="button"
              onClick={() => (ehDevolucao ? void handleTransmitir(condicaoPadrao()) : setModal('transmitir'))}
              disabled={busyTx}
              className="btn-primary"
            >
              {busyTx ? 'Transmitindo…' : ehDevolucao ? 'Transmitir devolução' : 'Transmitir e faturar'}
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
                  vencimento: somarDias(hojeLocal(), 30),
                  intervalo_dias: 30,
                });
                setModal('faturar');
              }}
              className="btn-primary"
            >
              Faturar no ERP
            </button>
          )}
          {nota.protocolo_autorizacao && nota.status !== 'cancelada' && (
            <button
              type="button"
              onClick={() => setModal('email')}
              className="btn-secondary"
            >
              Enviar por e-mail
            </button>
          )}
          {podeCartaCorrecao && (
            <button
              type="button"
              onClick={() => {
                setEventoErro('');
                setModal('cce');
              }}
              className="btn-secondary"
            >
              Carta de correção
            </button>
          )}
          {podeInutilizarNumero && (
            <button
              type="button"
              onClick={() => {
                setEventoErro('');
                setModal('inutilizar');
              }}
              className="btn-danger-outline"
            >
              Inutilizar número
            </button>
          )}
          {podeDevolver && (
            <button
              type="button"
              onClick={() => setModal('devolucao')}
              className="btn-secondary"
            >
              Registrar devolução
            </button>
          )}
          {nota.chave_acesso && (
            <button
              type="button"
              onClick={() => void handleConsultar()}
              disabled={busyConsulta || busyTx}
              title="Consulta a SEFAZ e sincroniza autorização ou cancelamento"
              className="btn-secondary"
            >
              {busyConsulta ? 'Consultando…' : 'Consultar situação'}
            </button>
          )}
          {nota.status !== 'cancelada' && (
            <button
              type="button"
              onClick={() => setModal('cancel')}
              className="btn-danger-outline"
            >
              {nota.protocolo_autorizacao ? 'Cancelar NF-e' : 'Descartar'}
            </button>
          )}
        </div>
      </div>
    );

    const logsContent = (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Erros registrados nesta tela da nota ({logsTotal}).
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

        {nota.transmissao_erro && (
          <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 text-sm">
            <p className="text-xs font-medium text-amber-800 dark:text-amber-200">
              Último retorno SEFAZ (na nota)
            </p>
            <p className="mt-1 text-amber-900 dark:text-amber-100">{nota.transmissao_erro}</p>
            {nota.cstat_ultimo && (
              <p className="mt-1 text-xs tabular-nums text-amber-800 dark:text-amber-300">
                cStat {nota.cstat_ultimo}
                {nota.xmotivo_ultimo ? ` — ${nota.xmotivo_ultimo}` : ''}
              </p>
            )}
          </div>
        )}

        {logsLoading && notaLogs.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">Carregando logs…</p>
        ) : notaLogs.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center border border-dashed border-slate-200 dark:border-slate-700 rounded-xl">
            Nenhum erro de sistema vinculado a esta nota.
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
                    <time className="text-xs text-slate-500 whitespace-nowrap">
                      {fmtLogWhen(log.timestamp || log.created_at)}
                    </time>
                  </div>
                  {log.context && (
                    <p className="text-xs text-slate-500 mt-1">{log.context}</p>
                  )}
                  {log.technical && (
                    <pre className="mt-2 text-xs font-mono text-slate-600 dark:text-slate-400 whitespace-pre-wrap max-h-24 overflow-y-auto">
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

    const devolucoes = resumoDev?.devolucoes.length ?? 0;
    return [
      { id: 'detalhes', label: 'Detalhes', content: detalhes },
      ...(devolucoes > 0 && resumoDev
        ? [
            {
              id: 'devolucoes',
              label: 'Devoluções',
              count: devolucoes,
              content: <DevolucoesTab resumo={resumoDev} podeDevolver={podeDevolver} onNovaDevolucao={() => setModal('devolucao')} />,
            },
          ]
        : []),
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

  // Carrega logs ao montar / trocar nota (aba Logs usa a lista já carregada)
  useEffect(() => {
    if (nota?.id) void loadNotaLogs();
  }, [nota?.id, loadNotaLogs]);

  useEffect(() => {
    if (nota?.id) void loadFinanceiro();
  }, [nota?.id, loadFinanceiro]);

  // Cartas de correção registradas (só existem em NF-e autorizada).
  const carregarCartas = useCallback(async () => {
    if (!nota?.id || !nota.protocolo_autorizacao) {
      setCartas([]);
      return;
    }
    try {
      setCartas(await nfeEventosService.cartasCorrecao(nota.id));
    } catch {
      setCartas([]);
    }
  }, [nota?.id, nota?.protocolo_autorizacao]);
  useEffect(() => {
    void carregarCartas();
  }, [carregarCartas]);

  const handleCartaCorrecao = async (texto: string) => {
    if (!nota) return;
    setEventoBusy(true);
    setEventoErro('');
    try {
      const r = await nfeEventosService.registrarCartaCorrecao(nota.id, texto);
      setModal(null);
      notify(r.message, 'success');
      await carregarCartas();
      void loadNotaLogs();
    } catch (e) {
      setEventoErro(await mensagemErro(e, 'Erro ao registrar a carta de correção.'));
      void loadNotaLogs();
    } finally {
      setEventoBusy(false);
    }
  };

  const handleInutilizarNumero = async (justificativa: string) => {
    if (!nota) return;
    setEventoBusy(true);
    setEventoErro('');
    try {
      const r = await nfeEventosService.inutilizarNumeroDaNota(nota.id, justificativa);
      setModal(null);
      notify(r.message, 'success');
      await load();
      void loadNotaLogs();
    } catch (e) {
      setEventoErro(await mensagemErro(e, 'Erro ao inutilizar o número.'));
      void loadNotaLogs();
    } finally {
      setEventoBusy(false);
    }
  };

  // Devoluções desta venda (a aba só aparece quando existe ao menos uma).
  const ehVendaAutorizada = Boolean(nota?.protocolo_autorizacao) && Number(nota?.finalidade ?? 1) !== 4;
  useEffect(() => {
    if (!nota?.id || !ehVendaAutorizada) {
      setResumoDev(null);
      return;
    }
    let vivo = true;
    resumoDevolucoes('venda', nota.id)
      .then((r) => vivo && setResumoDev(r))
      .catch(() => vivo && setResumoDev(null));
    return () => {
      vivo = false;
    };
  }, [nota?.id, nota?.status, ehVendaAutorizada]);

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
        <Voltar to="/faturamento/nf-venda">NF-e de venda</Voltar>
        <p className="text-red-600 dark:text-red-400">Nota não encontrada.</p>
      </div>
    );
  }

  return (
    <PageContainer variant="detail" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <Voltar to="/faturamento/nf-venda">NF-e de venda</Voltar>
          <h1 className="titulo-pagina mt-1">
            NF-e{' '}
            {nota.numero
              ? `${String(nota.numero).padStart(6, '0')}/${nota.serie ?? '1'}`
              : '(Rascunho)'}
          </h1>
          <span
            className={`inline-flex items-center px-1.5 py-0.5 rounded text-xs font-medium mt-2 ${STATUS_STYLE[nota.status] ?? STATUS_STYLE.rascunho}`}
          >
            {STATUS_LABEL[nota.status] ?? nota.status}
          </span>
          {nota.ambiente === 2 && (
            <span className="ml-2 text-xs text-amber-700 dark:text-amber-400 font-medium">
              Homologação SEFAZ
            </span>
          )}
        </div>
      </div>

      <Tabs tabs={tabs} defaultTab="detalhes" />

      {modal === 'faturar' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-700 shadow-pop p-6 w-full max-w-md space-y-5">
            {!faturarConfirmando && (
              <>
                <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">
                  Condição de pagamento (ERP)
                </h2>
                <p className="text-xs text-slate-500">
                  Após autorização SEFAZ: gera parcelas no Contas a Receber e baixa estoque.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Parcelas</label>
                    <select
                      value={condicao.parcelas}
                      onChange={(e) => setCondicao((c) => ({ ...c, parcelas: Number(e.target.value) }))}
                      className="input"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((n) => (
                        <option key={n} value={n}>
                          {n}x
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">1º venc.</label>
                    <input
                      type="date"
                      value={condicao.vencimento}
                      onChange={(e) => setCondicao((c) => ({ ...c, vencimento: e.target.value }))}
                      className="input"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-600 mb-1">Intervalo</label>
                    <select
                      value={condicao.intervalo_dias}
                      onChange={(e) =>
                        setCondicao((c) => ({ ...c, intervalo_dias: Number(e.target.value) }))
                      }
                      className="input"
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
                    className="btn-secondary flex-1"
                  >
                    Fechar
                  </button>
                  <button
                    type="button"
                    onClick={confirmarFaturamento}
                    className="btn-primary flex-1"
                  >
                    Confirmar
                  </button>
                </div>
              </>
            )}
            {faturarConfirmando && (
              <>
                <h2 className="text-base font-semibold text-center">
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
                    className="btn-primary w-full"
                  >
                    Fechar
                  </button>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {modal === 'transmitir' && nota && (
        <TransmitirFaturarModal
          tipo="nfe"
          valorTotal={Number(nota.valor_total ?? 0)}
          semDestinatario={!nota.destinatario_id}
          saving={busyTx}
          onClose={() => setModal(null)}
          onConfirm={(cond) => void handleTransmitir(cond)}
        />
      )}

      {modal === 'cce' && nota && (
        <CartaCorrecaoModal
          cartas={cartas}
          saving={eventoBusy}
          erro={eventoErro}
          onClose={() => setModal(null)}
          onConfirm={(t) => void handleCartaCorrecao(t)}
        />
      )}

      {modal === 'inutilizar' && nota && (
        <InutilizarNumeroModal
          numero={Number(nota.numero)}
          serie={nota.serie || '1'}
          saving={eventoBusy}
          erro={eventoErro}
          onClose={() => setModal(null)}
          onConfirm={(j) => void handleInutilizarNumero(j)}
        />
      )}

      {modal === 'devolucao' && nota && (
        <DevolucaoModal
          tipo="venda"
          origemId={nota.id}
          onClose={() => setModal(null)}
          onCriada={(novoId) => {
            setModal(null);
            notify('Nota de devolução criada. Gere o XML e transmita.', 'success');
            navigate(`/faturamento/nf-venda/${novoId}`);
          }}
        />
      )}

      {modal === 'cancel' && nota && (
        <CancelarNotaModal
          tipo="nfe"
          autorizada={Boolean(nota.protocolo_autorizacao)}
          faturada={nota.status === 'emitida'}
          saving={saving}
          onClose={() => setModal(null)}
          onConfirm={(motivo) => void handleCancel(motivo)}
        />
      )}

      {modal === 'email' && nota && (
        <EnviarEmailNotaModal
          tipo="nfe"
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
