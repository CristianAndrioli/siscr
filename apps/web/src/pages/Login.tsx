import { useState, FormEvent } from 'react';
import { useNavigate, Link, useSearchParams } from 'react-router-dom';
import { authService } from '../services/auth';
import TelaEntrada, { ErroEntrada } from '../components/entrada/TelaEntrada';

type TenantChoice = { slug: string; nome: string };

export default function Login() {
  const [searchParams] = useSearchParams();
  const redirectTo = searchParams.get('redirect') || '/app';

  const slugFromUrl = searchParams.get('tenant') || '';
  const slugFromStorage = localStorage.getItem('tenant_slug') || '';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [tenantSlug, setTenantSlug] = useState(slugFromUrl || slugFromStorage);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [showTenantField, setShowTenantField] = useState(!!(slugFromUrl || slugFromStorage));
  const [tenantChoices, setTenantChoices] = useState<TenantChoice[]>([]);
  const navigate = useNavigate();

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const slug = tenantSlug.trim() ? tenantSlug.toLowerCase().trim() : undefined;
      await authService.login(email, password, slug);
      const tenantStatus = authService.getTenantStatus();
      if (tenantStatus && tenantStatus !== 'active') {
        navigate('/subscription-expired');
        return;
      }
      const savedSlug = authService.getTenantSlug();
      if (savedSlug) {
        try {
          const u = new URL(redirectTo, window.location.origin);
          u.searchParams.set('tenant', savedSlug);
          navigate(`${u.pathname}${u.search}${u.hash}`);
        } catch {
          navigate(redirectTo);
        }
      } else {
        navigate(redirectTo);
      }
    } catch (err: unknown) {
      const ax = err as {
        response?: {
          status?: number;
          data?: {
            error?: string;
            code?: string;
            tenants?: TenantChoice[];
          };
        };
      };
      const status = ax.response?.status;
      const data = ax.response?.data;

      if (status === 409 && data?.code === 'MULTIPLE_TENANTS' && data.tenants?.length) {
        setTenantChoices(data.tenants);
        setShowTenantField(true);
        setError(data.error || 'Este e-mail acessa mais de uma empresa. Escolha em qual entrar.');
        return;
      }

      setError(data?.error || 'E-mail ou senha incorretos.');
    } finally {
      setLoading(false);
    }
  };

  const pedeEmpresa = showTenantField || tenantChoices.length > 0;

  return (
    <TelaEntrada
      painel
      titulo="Entrar no SISCR"
      rodape={
        <>
          Ainda não tem conta?{' '}
          <Link to="/plans" className="link">Criar conta grátis</Link>
        </>
      }
    >
      {error && <ErroEntrada>{error}</ErroEntrada>}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="email" className="input-label">E-mail</label>
          <input
            id="email"
            type="email"
            value={email}
            onChange={e => { setEmail(e.target.value); setTenantChoices([]); }}
            required
            autoFocus
            autoComplete="email"
            className="input h-10"
          />
        </div>

        <div>
          <div className="flex items-baseline justify-between">
            <label htmlFor="senha" className="input-label">Senha</label>
            <Link to="/forgot-password" className="link text-[13px]">Esqueci a senha</Link>
          </div>
          <div className="relative">
            <input
              id="senha"
              type={showPassword ? 'text' : 'password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              className="input h-10 pr-20"
            />
            <button
              type="button"
              onClick={() => setShowPassword(v => !v)}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 px-3 text-[13px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
            >
              {showPassword ? 'Ocultar' : 'Mostrar'}
            </button>
          </div>
        </div>

        {pedeEmpresa && (
          <div>
            <label htmlFor="empresa" className="input-label">Identificador da empresa</label>
            {tenantChoices.length > 0 ? (
              <select
                id="empresa"
                value={tenantSlug}
                onChange={e => setTenantSlug(e.target.value)}
                required
                className="input h-10"
              >
                <option value="">Escolha a empresa</option>
                {tenantChoices.map(t => (
                  <option key={t.slug} value={t.slug}>{t.nome} (@{t.slug})</option>
                ))}
              </select>
            ) : (
              <>
                <input
                  id="empresa"
                  type="text"
                  value={tenantSlug}
                  onChange={e => setTenantSlug(e.target.value)}
                  placeholder="minha-empresa"
                  className="input h-10"
                />
                <p className="mt-1.5 text-[13px] text-slate-600 dark:text-slate-400">
                  Só é preciso se você usa o mesmo e-mail em mais de uma empresa.
                </p>
              </>
            )}
          </div>
        )}

        <button type="submit" disabled={loading} className="btn-primary w-full h-10">
          {loading ? 'Entrando…' : 'Entrar'}
        </button>

        {!pedeEmpresa && (
          <button type="button" onClick={() => setShowTenantField(true)} className="link text-[13px]">
            Uso o mesmo e-mail em mais de uma empresa
          </button>
        )}
      </form>
    </TelaEntrada>
  );
}
