import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchPublicPlans, formatPlanReais, planFeatureLabels, type PlanRow } from '../../services/subscriptions';

const CONTATO = 'mailto:contato@siscr.com.br?subject=' + encodeURIComponent('Plano personalizado SISCR');

const PERSONALIZADO = [
  'Limites e módulos sob medida',
  'Integrações específicas do seu negócio',
  'Implantação acompanhada pelo time',
  'SLA e suporte dedicado',
];

const PARA_QUEM: Record<string, string> = {
  free: 'Para conhecer o sistema, sem emitir notas.',
  basico: 'Para quem tem um CNPJ e emite até 50 notas por mês.',
  pro: 'Para quem tem filiais e emite mais notas.',
  enterprise: 'Para o maior volume antes de um plano sob medida.',
};

/** Planos vindos da API, lado a lado na mesma folha. `assinar` mostra o atalho de quem já tem conta. */
export default function TabelaPlanos({ assinar = false }: { assinar?: boolean }) {
  const [planos, setPlanos] = useState<PlanRow[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [tentativa, setTentativa] = useState(0);

  useEffect(() => {
    let cancelado = false;
    setFalhou(false);
    fetchPublicPlans()
      .then((lista) => { if (!cancelado) { setPlanos(lista); setFalhou(lista.length === 0); } })
      .catch(() => { if (!cancelado) setFalhou(true); });
    return () => { cancelado = true; };
  }, [tentativa]);

  if (falhou) {
    return (
      <div className="border border-slate-200 dark:border-slate-700 px-5 py-8 text-sm text-slate-700 dark:text-slate-200">
        Não foi possível carregar os planos.{' '}
        <button type="button" onClick={() => setTentativa((t) => t + 1)} className="link">Tentar de novo</button>
      </div>
    );
  }

  if (!planos) return <div className="h-96 bg-slate-100 dark:bg-slate-800 animate-pulse" aria-busy="true" aria-label="Carregando planos" />;

  return (
    <div className="folha sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(200px,1fr))]">
      {planos.map((p) => {
        const pago = p.preco_mensal > 0;
        const destaque = p.id === 'pro';
        return (
          <section key={p.id} className={`flex flex-col p-5 ${destaque ? 'bg-brand-50 dark:bg-brand-950/40 shadow-[inset_0_3px_0_rgb(var(--brand-600))]' : ''}`}>
            <h3 className="flex items-center gap-2 text-[15px] font-semibold text-slate-900 dark:text-slate-50">
              {p.nome}
              {destaque && <span className="badge bg-amber-300 text-slate-900">Mais popular</span>}
            </h3>
            <p className="mt-3 text-[28px] leading-8 font-semibold text-slate-900 dark:text-slate-50 [font-stretch:88%]">{formatPlanReais(p.preco_mensal)}</p>
            <p className="mt-1 min-h-[40px] text-[13px] leading-5 text-slate-600 dark:text-slate-300">
              {pago ? 'por mês' : 'sem cartão'}
              {pago && p.preco_anual > 0 && <><br />ou {formatPlanReais(p.preco_anual)} por ano</>}
            </p>
            <p className="mt-3 text-sm leading-5 text-slate-700 dark:text-slate-200">{PARA_QUEM[p.id] ?? ''}</p>
            <Itens itens={planFeatureLabels(p)} />
            <Link to={`/signup?plan=${encodeURIComponent(p.id)}`} className={`${destaque ? 'btn-primary' : 'btn-secondary'} w-full`}>
              {pago ? `Assinar ${p.nome}` : 'Criar conta grátis'}
            </Link>
            {assinar && pago && (
              <Link to={`/checkout?plan=${p.id}`} className="link mt-3 text-[13px] text-center">Já tenho conta</Link>
            )}
          </section>
        );
      })}
      <section className="flex flex-col p-5">
        <h3 className="text-[15px] font-semibold text-slate-900 dark:text-slate-50">Personalizado</h3>
        <p className="mt-3 text-[22px] leading-8 font-semibold text-slate-900 dark:text-slate-50 [font-stretch:88%]">Sob consulta</p>
        <p className="mt-1 min-h-[40px] text-[13px] text-slate-600 dark:text-slate-300">conforme o seu uso</p>
        <p className="mt-3 text-sm leading-5 text-slate-700 dark:text-slate-200">Quando os planos prontos não bastam.</p>
        <Itens itens={PERSONALIZADO} />
        <a href={CONTATO} className="btn-secondary w-full">Falar com o time</a>
      </section>
    </div>
  );
}

function Itens({ itens }: { itens: string[] }) {
  return (
    <ul className="flex-1 mt-4 mb-5 border-t border-slate-200 dark:border-slate-700">
      {itens.map((i) => (
        <li key={i} className="py-1.5 border-b border-slate-200 dark:border-slate-700 text-[13px] leading-5 text-slate-700 dark:text-slate-200">{i}</li>
      ))}
    </ul>
  );
}
