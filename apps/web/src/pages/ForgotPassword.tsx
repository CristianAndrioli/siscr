import { useState, FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { authService } from '../services/auth';
import TelaEntrada, { ErroEntrada } from '../components/entrada/TelaEntrada';

function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setError('');
    setSuccess(false);
    setLoading(true);

    try {
      await authService.requestPasswordReset(email);
      setSuccess(true);
    } catch (err) {
      const axiosError = err as { response?: { data?: { error?: string; detail?: string } } };
      setError(axiosError.response?.data?.error || axiosError.response?.data?.detail || 'Erro ao solicitar recuperação de senha.');
    } finally {
      setLoading(false);
    }
  };

  if (success) {
    return (
      <TelaEntrada
        titulo="Confira seu e-mail"
        descricao="Se houver uma conta com esse endereço, você vai receber um link para criar uma nova senha. Veja também a caixa de spam."
      >
        <Link to="/login" className="btn-primary w-full h-10">Voltar para o login</Link>
      </TelaEntrada>
    );
  }

  return (
    <TelaEntrada
      titulo="Recuperar senha"
      descricao="Informe o e-mail da sua conta. Enviaremos um link para criar uma nova senha."
      rodape={<Link to="/login" className="link">Voltar para o login</Link>}
    >
      {error && <ErroEntrada>{error}</ErroEntrada>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="email" className="input-label">E-mail</label>
          <input
            type="email"
            id="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoFocus
            autoComplete="email"
            className="input h-10"
          />
        </div>
        <button type="submit" disabled={loading} className="btn-primary w-full h-10">
          {loading ? 'Enviando…' : 'Enviar link'}
        </button>
      </form>
    </TelaEntrada>
  );
}

export default ForgotPassword;
