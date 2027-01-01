import { useState, FormEvent, useEffect } from 'react';
import { useNavigate, useParams, Link } from 'react-router-dom';
import { authService } from '../services/auth';
import TelaEntrada, { ErroEntrada } from '../components/entrada/TelaEntrada';

function ResetPassword() {
  const { uid, token } = useParams<{ uid: string; token: string }>();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    if (!uid || !token) {
      setError('Link inválido ou expirado');
    }
  }, [uid, token]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setError('');

    if (newPassword !== confirmPassword) {
      setError('As senhas não coincidem');
      return;
    }

    if (newPassword.length < 8) {
      setError('A senha deve ter no mínimo 8 caracteres');
      return;
    }

    if (!uid || !token) {
      setError('Link inválido');
      return;
    }

    setLoading(true);

    try {
      await authService.confirmPasswordReset(uid, token, newPassword);
      setSuccess(true);
      setTimeout(() => {
        navigate('/login');
      }, 3000);
    } catch (err) {
      const axiosError = err as { response?: { data?: { error?: string; detail?: string } } };
      setError(axiosError.response?.data?.error || axiosError.response?.data?.detail || 'Erro ao redefinir senha.');
    } finally {
      setLoading(false);
    }
  };

  if (!uid || !token) {
    return (
      <TelaEntrada titulo="Link inválido ou expirado" descricao="Peça um novo link para criar sua senha.">
        <Link to="/forgot-password" className="btn-primary w-full h-10">Pedir novo link</Link>
      </TelaEntrada>
    );
  }

  if (success) {
    return (
      <TelaEntrada titulo="Senha alterada" descricao="Entre com a nova senha. Você será levado ao login em instantes.">
        <Link to="/login" className="btn-primary w-full h-10">Ir para o login</Link>
      </TelaEntrada>
    );
  }

  return (
    <TelaEntrada
      titulo="Criar nova senha"
      rodape={<Link to="/login" className="link">Voltar para o login</Link>}
    >
      {error && <ErroEntrada>{error}</ErroEntrada>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="newPassword" className="input-label">Nova senha</label>
          <input
            type="password"
            id="newPassword"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            required
            minLength={8}
            autoFocus
            autoComplete="new-password"
            aria-describedby="regra-senha"
            className="input h-10"
          />
          <p id="regra-senha" className="mt-1.5 text-[13px] text-slate-600 dark:text-slate-400">Mínimo de 8 caracteres.</p>
        </div>
        <div>
          <label htmlFor="confirmPassword" className="input-label">Repita a nova senha</label>
          <input
            type="password"
            id="confirmPassword"
            value={confirmPassword}
            onChange={(e) => setConfirmPassword(e.target.value)}
            required
            minLength={8}
            autoComplete="new-password"
            className="input h-10"
          />
        </div>
        <button type="submit" disabled={loading} className="btn-primary w-full h-10">
          {loading ? 'Salvando…' : 'Salvar nova senha'}
        </button>
      </form>
    </TelaEntrada>
  );
}

export default ResetPassword;
