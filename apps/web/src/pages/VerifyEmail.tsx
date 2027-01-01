import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate, Link } from 'react-router-dom';
import { authService } from '../services/auth';
import TelaEntrada, { Espera } from '../components/entrada/TelaEntrada';

type State = 'loading' | 'redirecting' | 'error';

export default function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [state, setState] = useState<State>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const token = searchParams.get('token');
    if (!token) {
      setErrorMsg('Link inválido. Solicite um novo e-mail de verificação.');
      setState('error');
      return;
    }

    authService.verifyEmail(token).then((result) => {
      setState('redirecting');

      if (result.action === 'free') {
        authService.saveSession({ token: result.token, user: result.user, tenant: result.tenant });
        navigate(`/checkout/success?tenant=${result.tenantSlug}&free=1`, { replace: true });
      } else {
        window.location.href = result.url;
      }
    }).catch((err) => {
      const msg = err?.response?.data?.error ?? 'Link inválido ou expirado.';
      setErrorMsg(msg);
      setState('error');
    });
  }, []);

  if (state === 'loading' || state === 'redirecting') {
    return <Espera texto={state === 'loading' ? 'Confirmando seu e-mail…' : 'E-mail confirmado. Abrindo…'} />;
  }

  return (
    <TelaEntrada titulo="Não foi possível confirmar o e-mail" descricao={errorMsg}>
      <Link to="/signup" className="btn-primary w-full h-10">Refazer o cadastro</Link>
    </TelaEntrada>
  );
}
