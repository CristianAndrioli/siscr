import { useState, useEffect } from 'react';
import { useNavigate, useSearchParams, Link } from 'react-router-dom';
import { authService } from '../services/auth';
import {
  fetchPublicPlans,
  createTenantCheckout,
  formatPlanReais,
  planFeatureLabels,
  type PlanRow,
  type PaidPlanId,
} from '../services/subscriptions';
import TelaEntrada, { ErroEntrada, Espera } from '../components/entrada/TelaEntrada';

const PAID_IDS: PaidPlanId[] = ['basico', 'pro', 'enterprise'];

function isPaidPlanId(id: string): id is PaidPlanId {
  return PAID_IDS.includes(id as PaidPlanId);
}

export default function Checkout() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const planParam = (searchParams.get('plan') || '').toLowerCase();

  const [plan, setPlan] = useState<PlanRow | null>(null);
  const [loadingPlan, setLoadingPlan] = useState(true);
  const [loadingCheckout, setLoadingCheckout] = useState(false);
  const [error, setError] = useState('');
  const [isAuthenticated, setIsAuthenticated] = useState(false);

  useEffect(() => {
    setIsAuthenticated(authService.isAuthenticated());
  }, []);

  useEffect(() => {
    if (!planParam) {
      setLoadingPlan(false);
      return;
    }
    if (planParam === 'free' || planParam === 'trial') {
      navigate(`/signup?plan=${planParam}`, { replace: true });
      return;
    }
    if (!isPaidPlanId(planParam)) {
      setError('Plano inválido.');
      setLoadingPlan(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const plans = await fetchPublicPlans();
        if (cancelled) return;
        const found = plans.find((p) => p.id === planParam);
        if (found) setPlan(found);
        else setError('Plano não encontrado ou indisponível.');
      } catch {
        if (!cancelled) setError('Erro ao carregar planos. Tente novamente.');
      } finally {
        if (!cancelled) setLoadingPlan(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [planParam, navigate]);

  const handleCheckout = async () => {
    if (!plan || !isPaidPlanId(plan.id)) return;
    if (!isAuthenticated) {
      navigate(`/login?redirect=/checkout?plan=${encodeURIComponent(plan.id)}`);
      return;
    }
    setLoadingCheckout(true);
    setError('');
    try {
      const result = await createTenantCheckout(plan.id);
      if (result.updated) {
        navigate('/subscription-management');
        return;
      }
      if (result.url) {
        window.location.href = result.url;
        return;
      }
      setError('Não foi possível iniciar o pagamento.');
      setLoadingCheckout(false);
    } catch (err: unknown) {
      const ax = err as { response?: { data?: { error?: string } } };
      setError(ax.response?.data?.error || 'Erro ao iniciar pagamento. Tente novamente.');
      setLoadingCheckout(false);
    }
  };

  const features = plan ? planFeatureLabels(plan) : [];

  if (loadingPlan) return <Espera texto="Carregando o plano…" />;

  if (!planParam || !plan) {
    return (
      <TelaEntrada titulo="Escolha um plano" descricao={error || 'Veja os planos disponíveis e escolha o que serve para a sua empresa.'}>
        <Link to="/plans" className="btn-primary w-full h-10">Ver planos</Link>
      </TelaEntrada>
    );
  }

  return (
    <TelaEntrada
      titulo={`Assinar o plano ${plan.nome}`}
      descricao="Nos planos pagos, os primeiros 14 dias são de teste."
      rodape={<Link to="/plans" className="link">Ver outros planos</Link>}
    >
      <div className="mb-5 border border-slate-200 dark:border-slate-700">
        <div className="flex items-baseline justify-between px-4 py-3">
          <span className="text-sm text-slate-600 dark:text-slate-300">Por mês, impostos inclusos</span>
          <span className="text-xl font-semibold text-slate-900 dark:text-slate-50 [font-stretch:88%]">{formatPlanReais(plan.preco_mensal)}</span>
        </div>
        {features.length > 0 && (
          <ul className="px-4 pb-2 text-[13px] text-slate-700 dark:text-slate-200">
            {features.slice(0, 12).map((f) => (
              <li key={f} className="py-1.5 border-t border-slate-200 dark:border-slate-700">{f}</li>
            ))}
          </ul>
        )}
      </div>

      {error && <ErroEntrada>{error}</ErroEntrada>}

      {isAuthenticated ? (
        <button type="button" onClick={handleCheckout} disabled={loadingCheckout} className="btn-primary w-full h-10">
          {loadingCheckout ? 'Abrindo o pagamento…' : 'Ir para o pagamento'}
        </button>
      ) : (
        <Link to={`/login?redirect=/checkout?plan=${encodeURIComponent(plan.id)}`} className="btn-primary w-full h-10">
          Entrar para assinar
        </Link>
      )}
      <p className="mt-3 text-[13px] text-slate-600 dark:text-slate-400">O pagamento é feito na página segura da Stripe.</p>
    </TelaEntrada>
  );
}
