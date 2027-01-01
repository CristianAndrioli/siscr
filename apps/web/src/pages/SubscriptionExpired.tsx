import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import axios from 'axios';
import { authService } from '../services/auth';
import { sessionStore } from '../services/sessionStore';
import TelaEntrada, { ErroEntrada, Espera } from '../components/entrada/TelaEntrada';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8787';

function SubscriptionExpired() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const checkStatus = async () => {
      const token = authService.getToken();
      if (!token) {
        if (!cancelled) setChecking(false);
        return;
      }
      try {
        const res = await axios.get<{ status: string }>(
          `${API_BASE_URL}/api/subscriptions/billing-status`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (cancelled) return;
        if (res.data.status === 'active') {
          sessionStore.setTenantStatus('active');
          navigate('/app', { replace: true });
          return;
        }
        sessionStore.setTenantStatus(res.data.status);
      } catch {
        /* sessão inválida: permanece nesta tela */
      } finally {
        if (!cancelled) setChecking(false);
      }
    };

    void checkStatus();
    const interval = window.setInterval(() => {
      void checkStatus();
    }, 4000);
    const onFocus = () => {
      void checkStatus();
    };
    window.addEventListener('focus', onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [navigate]);

  const handleOpenPortal = async () => {
    setLoading(true);
    setError('');
    try {
      const token = authService.getToken();
      const res = await axios.post<{ url: string }>(
        `${API_BASE_URL}/api/subscriptions/reactivation-portal`,
        {},
        { headers: { Authorization: `Bearer ${token}` } }
      );
      window.location.href = res.data.url;
    } catch (err: unknown) {
      const msg =
        axios.isAxiosError(err)
          ? (err.response?.data as { error?: string })?.error
          : undefined;
      setError(msg || 'Não foi possível abrir a página de pagamento. Tente de novo.');
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    await authService.logout();
    navigate('/login');
  };

  if (checking) return <Espera texto="Conferindo o pagamento…" />;

  return (
    <TelaEntrada
      titulo="Assinatura com pagamento pendente"
      descricao="O acesso fica bloqueado até o pagamento ser confirmado. Seus dados continuam guardados e o sistema volta sozinho assim que a fatura for paga."
      rodape={
        <button type="button" onClick={handleLogout} className="link">Sair da conta</button>
      }
    >
      {error && <ErroEntrada>{error}</ErroEntrada>}
      <button type="button" onClick={handleOpenPortal} disabled={loading} className="btn-primary w-full h-10">
        {loading ? 'Abrindo…' : 'Pagar ou trocar o cartão'}
      </button>
      <p className="mt-3 text-[13px] text-slate-600 dark:text-slate-400">O pagamento é feito na página segura da Stripe.</p>
    </TelaEntrada>
  );
}

export default SubscriptionExpired;
