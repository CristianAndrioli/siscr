import { useEffect, useRef, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { authService } from '../services/auth';
import TelaEntrada, { Espera } from '../components/entrada/TelaEntrada';

type Phase = 'loading' | 'logging-in' | 'done' | 'timeout' | 'manual';

const POLL_INTERVAL_MS = 2000;
const MAX_ATTEMPTS = 20; // 20 × 2s = 40s antes de timeout

export default function CheckoutSuccess() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const tenantSlug = searchParams.get('tenant') || '';
  const isFree = searchParams.get('free') === '1';

  const [phase, setPhase] = useState<Phase>('loading');
  const [, setAttempts] = useState(0);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPolling = () => {
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      intervalRef.current = null;
    }
  };

  const doAutoLogin = (data: { token: string; user: { id: string; email: string; nome: string; role: string }; tenant: { id: string; slug: string; status?: string } }) => {
    setPhase('logging-in');
    authService.saveSession({
      ...data,
      tenant: { ...data.tenant, status: data.tenant.status ?? 'active' },
    });
    const slug = data.tenant.slug;
    setTimeout(() => {
      setPhase('done');
      navigate(`/app?tenant=${encodeURIComponent(slug)}`, { replace: true });
    }, 800);
  };

  // ── Fluxo free: token já vem via sessionStorage gravado pelo Signup ──
  useEffect(() => {
    if (!isFree || !tenantSlug) return;

    const raw = sessionStorage.getItem('signup_session');
    if (raw) {
      sessionStorage.removeItem('signup_session');
      try {
        const session = JSON.parse(raw);
        doAutoLogin(session);
        return;
      } catch {
        // fallback: ir para login
      }
    }
    // Se não tiver sessão no sessionStorage, ir para login manual
    setPhase('manual');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fluxo pago: polling até o webhook processar ──
  useEffect(() => {
    if (isFree || !tenantSlug || phase !== 'loading') return;

    const poll = async () => {
      try {
        const result = await authService.sessionStatus(tenantSlug);

        if (result.status === 'pending') {
          setAttempts((a) => {
            const next = a + 1;
            if (next >= MAX_ATTEMPTS) {
              stopPolling();
              setPhase('timeout');
            }
            return next;
          });
          return;
        }

        stopPolling();

        if (result.status === 'ready' && !result.requiresLogin && result.token) {
          doAutoLogin(result);
        } else {
          setPhase('manual');
        }
      } catch {
        setAttempts((a) => {
          const next = a + 1;
          if (next >= MAX_ATTEMPTS) {
            stopPolling();
            setPhase('timeout');
          }
          return next;
        });
      }
    };

    poll();
    intervalRef.current = setInterval(poll, POLL_INTERVAL_MS);

    return () => stopPolling();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (phase === 'loading' || phase === 'logging-in') {
    return <Espera texto={phase === 'logging-in' ? 'Entrando…' : 'Confirmando o pagamento e preparando o sistema…'} />;
  }

  if (phase === 'timeout' || phase === 'manual') {
    const demorou = phase === 'timeout';
    return (
      <TelaEntrada
        titulo={demorou ? 'Ainda estamos preparando seu acesso' : isFree ? 'Conta criada' : 'Pagamento confirmado'}
        descricao={
          demorou
            ? 'A confirmação do pagamento está demorando mais que o normal. Aguarde um minuto e entre com seu e-mail e senha.'
            : 'Entre com o e-mail e a senha que você cadastrou.'
        }
        rodape={<Link to="/" className="link">Voltar para o site</Link>}
      >
        {tenantSlug && (
          <dl className="mb-5 border border-slate-200 dark:border-slate-700 px-4 py-3">
            <dt className="rotulo">Identificador da empresa</dt>
            <dd className="text-sm font-medium text-slate-900 dark:text-slate-100">@{tenantSlug}</dd>
          </dl>
        )}
        <Link to={`/login${tenantSlug ? `?tenant=${tenantSlug}` : ''}`} className="btn-primary w-full h-10">Entrar no SISCR</Link>
      </TelaEntrada>
    );
  }

  return null;
}
