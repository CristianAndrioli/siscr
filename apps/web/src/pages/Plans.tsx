import SitePublico from '../components/entrada/SitePublico';
import TabelaPlanos from '../components/entrada/TabelaPlanos';

const PERGUNTAS = [
  {
    q: 'Preciso de cartão no plano grátis?',
    a: 'Não. Ele serve para conhecer o sistema e não emite NF-e nem NFS-e.',
  },
  {
    q: 'Os preços incluem impostos?',
    a: 'Sim. O valor mostrado é o valor cobrado, sem acréscimos na hora do pagamento.',
  },
  {
    q: 'Posso cancelar quando quiser?',
    a: 'Sim, sem multa. O acesso continua até o fim do período já pago.',
  },
  {
    q: 'E se o pagamento falhar?',
    a: 'O acesso fica bloqueado até a fatura ser paga ou o cartão ser trocado. Seus dados continuam guardados e o sistema volta sozinho.',
  },
  {
    q: 'Posso trocar de plano depois?',
    a: 'Sim. A troca atualiza a mesma assinatura e cobra só a diferença proporcional.',
  },
];

export default function Plans() {
  return (
    <SitePublico>
      <main className="max-w-[1160px] mx-auto px-5 sm:px-8 py-12 lg:py-16">
        <h1 className="text-[34px] leading-10 font-semibold text-slate-900 dark:text-slate-50 [font-stretch:88%]">Planos</h1>
        <p className="mt-3 mb-9 max-w-[62ch] text-base leading-7 text-slate-600 dark:text-slate-300">
          Mensalidade por empresa, com impostos inclusos. Nos planos pagos, os primeiros 14 dias são de teste.
        </p>

        <TabelaPlanos assinar />

        <section className="mt-16 grid lg:grid-cols-[260px_1fr] gap-x-10 gap-y-6">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-50">Perguntas frequentes</h2>
          <dl className="max-w-[68ch] border-t border-slate-200 dark:border-slate-700">
            {PERGUNTAS.map((p) => (
              <div key={p.q} className="py-4 border-b border-slate-200 dark:border-slate-700">
                <dt className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">{p.q}</dt>
                <dd className="mt-1 text-[15px] leading-6 text-slate-600 dark:text-slate-300">{p.a}</dd>
              </div>
            ))}
          </dl>
        </section>
      </main>
    </SitePublico>
  );
}
