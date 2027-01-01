import { useState, FormEvent, useEffect } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { authService } from '../services/auth';
import { fetchPublicPlans, formatPlanReais } from '../services/subscriptions';
import TelaEntrada, { ErroEntrada } from '../components/entrada/TelaEntrada';

const API_BASE_URL = import.meta.env.VITE_API_URL || 'http://localhost:8787';

/** Template com `{slug}` para preview; ex.: https://{slug}.app.siscr.com.br */
const TENANT_URL_TEMPLATE =
  import.meta.env.VITE_TENANT_URL_TEMPLATE || 'https://{slug}.app.siscr.com.br';

function slugify(value: string) {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export default function Signup() {
  const [searchParams] = useSearchParams();

  const plan = searchParams.get('plan') || 'free';
  const [planLabel, setPlanLabel] = useState(plan === 'free' ? 'Free' : plan);

  useEffect(() => {
    let cancelled = false;
    fetchPublicPlans()
      .then((plans) => {
        if (cancelled) return;
        const found = plans.find((p) => p.id === plan);
        if (!found) return;
        const price =
          found.preco_mensal > 0 ? `, ${formatPlanReais(found.preco_mensal)} por mês` : '';
        setPlanLabel(`${found.nome}${price}`);
      })
      .catch(() => {
        /* mantém o id do plano */
      });
    return () => {
      cancelled = true;
    };
  }, [plan]);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [slugChecking, setSlugChecking] = useState(false);
  const [slugFeedback, setSlugFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Dados da empresa (step 1)
  const [empresaNome, setEmpresaNome] = useState('');
  const [tenantSlug, setTenantSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);

  // Dados do usuário (step 2)
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const handleEmpresaChange = (value: string) => {
    setEmpresaNome(value);
    if (!slugEdited) {
      setTenantSlug(slugify(value));
    }
  };

  const handleSlugChange = (value: string) => {
    setTenantSlug(slugify(value));
    setSlugEdited(true);
    setSlugFeedback(null);
  };

  const previewSlug =
    tenantSlug.trim().length > 0
      ? tenantSlug.trim()
      : slugify(empresaNome.trim()) || 'sua-empresa';

  const previewUrl = TENANT_URL_TEMPLATE.replace('{slug}', previewSlug);

  const runSlugAvailability = async (): Promise<boolean> => {
    setError('');
    setSlugFeedback(null);
    const q = tenantSlug.trim();
    if (!q) {
      setSlugFeedback({
        type: 'ok',
        text: 'O endereço será criado a partir do nome da empresa.',
      });
      return true;
    }
    setSlugChecking(true);
    try {
      const { data } = await axios.get(`${API_BASE_URL}/api/auth/tenant-slug/availability`, {
        params: { slug: q },
      });
      if (data.empty) {
        setSlugFeedback({ type: 'ok', text: data.message });
        return true;
      }
      if (data.available === false) {
        setSlugFeedback({ type: 'err', text: data.message });
        return false;
      }
      setSlugFeedback({
        type: 'ok',
        text: `"${data.normalized}" está disponível.`,
      });
      return true;
    } catch {
      setSlugFeedback({
        type: 'err',
        text: 'Não foi possível verificar agora. Tente de novo.',
      });
      return false;
    } finally {
      setSlugChecking(false);
    }
  };

  const nextStep = async (e: FormEvent) => {
    e.preventDefault();
    if (!empresaNome.trim()) return;
    const ok = await runSlugAvailability();
    if (!ok) return;
    setStep(2);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');

    if (password !== confirmPassword) {
      setError('As senhas não conferem.');
      return;
    }
    if (password.length < 8) {
      setError('A senha deve ter pelo menos 8 caracteres.');
      return;
    }

    setLoading(true);
    try {
      const finalSlug = tenantSlug.trim() || slugify(empresaNome.trim());
      await authService.requestEmailVerification({
        nome,
        email,
        password,
        tenantNome: empresaNome,
        tenantSlug: finalSlug,
        plan,
      });
      setStep(3);
    } catch (err: unknown) {
      const axiosError = err as { response?: { data?: { error?: string } } };
      setError(axiosError.response?.data?.error || 'Erro ao enviar e-mail. Tente novamente.');
    } finally {
      setLoading(false);
    }
  };

  if (step === 3) {
    return (
      <TelaEntrada
        painel
        titulo="Confirme seu e-mail"
        descricao={
          <>
            Enviamos um link para <strong className="font-semibold text-slate-900 dark:text-slate-100">{email}</strong>. Abra-o para
            terminar o cadastro. Ele vale por 24 horas; se não chegar, veja a caixa de spam.
          </>
        }
      >
        <button type="button" onClick={() => setStep(2)} className="btn-secondary w-full h-10">Corrigir o e-mail</button>
      </TelaEntrada>
    );
  }

  return (
    <TelaEntrada
      painel
      titulo={step === 1 ? 'Criar conta' : 'Seu acesso'}
      descricao={
        <>
          Plano {planLabel}. <Link to="/plans" className="link">Trocar</Link>
        </>
      }
      rodape={
        <>
          Já tem conta? <Link to="/login" className="link">Entrar</Link>
          <span className="block mt-3 text-[13px] text-slate-500 dark:text-slate-400">
            Ao criar a conta você concorda com os Termos de Uso e a Política de Privacidade.
          </span>
        </>
      }
    >
      <p className="mb-5 text-[13px] text-slate-600 dark:text-slate-400">Etapa {step} de 2: {step === 1 ? 'dados da empresa' : 'dados do administrador'}</p>

      {error && <ErroEntrada>{error}</ErroEntrada>}

      {step === 1 && (
        <form onSubmit={nextStep} className="space-y-5">
          <div>
            <label htmlFor="empresa" className="input-label">Nome da empresa</label>
            <input
              id="empresa"
              type="text"
              value={empresaNome}
              onChange={(e) => handleEmpresaChange(e.target.value)}
              required
              autoFocus
              autoComplete="organization"
              className="input h-10"
            />
          </div>

          <div>
            <label htmlFor="endereco" className="input-label">Endereço de acesso</label>
            <div className="flex gap-2">
              <input
                id="endereco"
                type="text"
                value={tenantSlug}
                onChange={(e) => handleSlugChange(e.target.value)}
                placeholder="minha-empresa"
                maxLength={30}
                autoComplete="off"
                aria-describedby="regra-endereco"
                className="input h-10 flex-1 min-w-0"
              />
              <button
                type="button"
                onClick={() => void runSlugAvailability()}
                disabled={slugChecking || !tenantSlug.trim()}
                className="btn-secondary h-10"
              >
                {slugChecking ? 'Verificando…' : 'Verificar'}
              </button>
            </div>
            <p id="regra-endereco" className="mt-1.5 text-[13px] text-slate-600 dark:text-slate-400">
              Você vai entrar por <span className="break-all text-slate-900 dark:text-slate-100">{previewUrl}</span>. Use letras
              minúsculas, números e hífens, de 3 a 30 caracteres.
            </p>
            {slugFeedback && (
              <p role="status" className={`mt-1.5 text-[13px] ${slugFeedback.type === 'ok' ? 'text-positive dark:text-positive-dark' : 'text-negative dark:text-negative-dark'}`}>
                {slugFeedback.text}
              </p>
            )}
          </div>

          <button type="submit" disabled={slugChecking} className="btn-primary w-full h-10">Continuar</button>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="nome" className="input-label">Seu nome</label>
            <input id="nome" type="text" value={nome} onChange={(e) => setNome(e.target.value)} required autoFocus autoComplete="name" className="input h-10" />
          </div>
          <div>
            <label htmlFor="email" className="input-label">E-mail</label>
            <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" className="input h-10" />
          </div>
          <div>
            <label htmlFor="senha" className="input-label">Senha</label>
            <input id="senha" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" aria-describedby="regra-senha" className="input h-10" />
            <p id="regra-senha" className="mt-1.5 text-[13px] text-slate-600 dark:text-slate-400">Mínimo de 8 caracteres.</p>
          </div>
          <div>
            <label htmlFor="senha2" className="input-label">Repita a senha</label>
            <input id="senha2" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required autoComplete="new-password" className="input h-10" />
          </div>

          {plan !== 'free' && (
            <p className="text-[13px] text-slate-600 dark:text-slate-400">O pagamento é feito depois que você confirmar o e-mail.</p>
          )}

          <div className="flex gap-2">
            <button type="button" onClick={() => setStep(1)} className="btn-secondary h-10">Voltar</button>
            <button type="submit" disabled={loading} className="btn-primary flex-1 h-10">{loading ? 'Criando conta…' : 'Criar conta'}</button>
          </div>
        </form>
      )}
    </TelaEntrada>
  );
}
