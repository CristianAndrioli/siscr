import { useState, useEffect } from 'react';
import { fmtBRL } from '../utils/format';
import { useNavigate, Link } from 'react-router-dom';
import api from '../services/api';
import { authService } from '../services/auth';
import Alert from '../components/common/Alert';
import LoadingSpinner from '../components/common/LoadingSpinner';

interface SubscriptionData {
  plan_id: string | null;
  plan_id_efetivo?: string;
  status: string;
  stripe_customer_id: string | null;
  subscription_expires_at: string | null;
  plan_nome: string;
  preco_mensal: number;
  preco_anual: number;
  max_empresas: number;
  max_filiais: number;
  max_usuarios: number;
  max_docs_fiscais_mes?: number;
  max_emails_mes?: number;
  uso?: {
    empresas: number;
    filiais: number;
    usuarios: number;
    docs_fiscais_mes?: number;
    emails_mes?: number;
  };
  caracteristicas?: { rotulo: string; ordem: number }[];
}

/** Uma linha da tabela de uso: quanto foi usado do limite do plano. */
function Uso({ rotulo, uso, max }: { rotulo: string; uso: number; max: number }) {
  const cheio = max <= 0 || uso >= max;
  const pct = max <= 0 ? 0 : Math.min(100, Math.round((uso / max) * 100));
  return (
    <div className="grid grid-cols-[1fr_auto] sm:grid-cols-[220px_1fr_110px] items-center gap-x-5 gap-y-1.5 py-2.5 border-t border-slate-200 dark:border-slate-700 text-sm">
      <span className="text-slate-700 dark:text-slate-200">{rotulo}</span>
      <div className="order-last sm:order-none col-span-2 sm:col-span-1 h-1.5 bg-slate-200 dark:bg-slate-700">
        <div className={`h-full ${cheio ? 'bg-amber-500' : 'bg-brand-600 dark:bg-brand-400'}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-right text-slate-900 dark:text-slate-100">{max <= 0 ? 'Não incluso' : `${uso} de ${max}`}</span>
    </div>
  );
}

const STATUS_LABELS: Record<string, { label: string; className: string }> = {
  active: {
    label: 'Ativa',
    className:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300',
  },
  suspended: {
    label: 'Suspensa',
    className: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-300',
  },
  cancelled: {
    label: 'Cancelada',
    className:
      'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
};

export default function SubscriptionManagement() {
  const navigate = useNavigate();
  const [subscription, setSubscription] = useState<SubscriptionData | null>(null);
  const [loading, setLoading] = useState(true);
  const [portalLoading, setPortalLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!authService.isAuthenticated()) {
      navigate('/login');
      return;
    }
    loadSubscription();
  }, [navigate]);

  const loadSubscription = async () => {
    try {
      setLoading(true);
      setError('');
      const { data } = await api.get('/tenant/info/subscription');
      setSubscription(data.subscription);
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      setError(axiosErr.response?.data?.error || 'Erro ao carregar dados da assinatura.');
    } finally {
      setLoading(false);
    }
  };

  const handleOpenPortal = async () => {
    try {
      setPortalLoading(true);
      setError('');
      const { data } = await api.post('/tenant/info/subscription/portal');
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (err: unknown) {
      const axiosErr = err as { response?: { data?: { error?: string } } };
      const msg = axiosErr.response?.data?.error || '';
      if (msg.includes('Nenhuma assinatura')) {
        setError('Sua conta está no plano gratuito. Assine um plano pago para gerenciar a cobrança.');
      } else {
        setError(msg || 'Não foi possível abrir a página de cobrança. Tente de novo.');
      }
    } finally {
      setPortalLoading(false);
    }
  };

  const formatDate = (dateString: string | null) => {
    if (!dateString) return '—';
    return new Date(dateString).toLocaleDateString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  if (loading) {
    return <LoadingSpinner fullScreen text="Carregando a assinatura…" />;
  }

  const statusInfo = subscription
    ? (STATUS_LABELS[subscription.status] ?? {
        label: subscription.status,
        className:
          'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
      })
    : null;
  const isFree =
    (subscription?.plan_id_efetivo ?? subscription?.plan_id) === 'free' ||
    (subscription?.preco_mensal ?? 0) <= 0;

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="titulo-pagina">Assinatura</h1>
        <p className="text-sm text-slate-600 dark:text-slate-300 mt-0.5">Seu plano, o que já foi usado e a cobrança.</p>
      </div>

      {error && <Alert type="error" message={error} onClose={() => setError('')} />}

      {subscription && (
        <>
          <section className="card">
            <div className="flex flex-wrap items-start justify-between gap-4 p-5">
              <div>
                <h2 className="flex items-center gap-2.5 text-lg font-semibold text-slate-900 dark:text-slate-50">
                  Plano {subscription.plan_nome || subscription.plan_id}
                  {statusInfo && <span className={`badge ${statusInfo.className}`}>{statusInfo.label}</span>}
                </h2>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">
                  {isFree
                    ? 'Não emite NF-e nem NFS-e. Assine um plano pago para emitir notas.'
                    : `${fmtBRL(subscription.preco_mensal)} por mês${subscription.preco_anual > 0 ? ` ou ${fmtBRL(subscription.preco_anual)} por ano` : ''}, impostos inclusos.`}
                </p>
                {subscription.subscription_expires_at && (
                  <p className="mt-1 text-sm text-slate-600 dark:text-slate-300">Válido até {formatDate(subscription.subscription_expires_at)}.</p>
                )}
              </div>
              <div className="flex gap-2">
                <Link to="/plans" className={isFree ? 'btn-primary' : 'btn-secondary'}>{isFree ? 'Ver planos' : 'Comparar planos'}</Link>
                {!isFree && (
                  <button type="button" onClick={handleOpenPortal} disabled={portalLoading} className="btn-primary">
                    {portalLoading ? 'Abrindo…' : 'Gerenciar cobrança'}
                  </button>
                )}
              </div>
            </div>
            {!isFree && (
              <p className="px-5 py-3 border-t border-slate-200 dark:border-slate-700 text-[13px] text-slate-600 dark:text-slate-300">
                Em “Gerenciar cobrança” você troca de plano ou de cartão, vê as faturas e cancela. A página é da Stripe. Se um pagamento
                falhar, o acesso fica bloqueado até a fatura ser paga.
              </p>
            )}
          </section>

          <section className="card p-5">
            <h2 className="titulo-bloco mb-3">Uso do plano</h2>
            <Uso rotulo="Empresas (CNPJ)" uso={subscription.uso?.empresas ?? 0} max={subscription.max_empresas} />
            <Uso rotulo="Filiais" uso={subscription.uso?.filiais ?? 0} max={subscription.max_filiais} />
            <Uso rotulo="Usuários ativos" uso={subscription.uso?.usuarios ?? 0} max={subscription.max_usuarios} />
            <Uso rotulo="Notas emitidas neste mês" uso={subscription.uso?.docs_fiscais_mes ?? 0} max={subscription.max_docs_fiscais_mes ?? 0} />
            <Uso rotulo="E-mails enviados neste mês" uso={subscription.uso?.emails_mes ?? 0} max={subscription.max_emails_mes ?? 0} />
          </section>

          {subscription.caracteristicas && subscription.caracteristicas.length > 0 && (
            <section className="card p-5">
              <h2 className="titulo-bloco mb-3">O que está incluso</h2>
              <ul className="text-sm text-slate-700 dark:text-slate-200">
                {[...subscription.caracteristicas]
                  .sort((a, b) => a.ordem - b.ordem)
                  .map((c) => (
                    <li key={`${c.ordem}-${c.rotulo}`} className="py-2 border-t border-slate-200 dark:border-slate-700">{c.rotulo}</li>
                  ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}
