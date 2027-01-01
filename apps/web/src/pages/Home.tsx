import { Link } from 'react-router-dom';
import SitePublico from '../components/entrada/SitePublico';
import TabelaPlanos from '../components/entrada/TabelaPlanos';
import Vias from '../components/entrada/Vias';

/** Cada módulo com as telas que existem no sistema. */
const MODULOS = [
  { nome: 'Vendas', desc: 'Cotações, pedidos de venda, funil de oportunidades e metas por vendedor.' },
  { nome: 'Notas fiscais', desc: 'NF-e com carta de correção, devolução e cancelamento. NFS-e pelo Emissor Nacional.' },
  { nome: 'Compras e entrada', desc: 'Pedidos ao fornecedor, importação de XML e busca das notas emitidas contra o seu CNPJ.' },
  { nome: 'Estoque', desc: 'Posição por local, movimentações, transferências e inventário.' },
  { nome: 'Financeiro', desc: 'Contas a pagar e a receber, fluxo de caixa, conciliação por OFX e régua de cobrança.' },
  { nome: 'Contabilidade', desc: 'Plano de contas, lançamentos, balancete e DRE.' },
  { nome: 'Frota e ordens de serviço', desc: 'Cadastro de máquinas, controle de obras e ordens de serviço.' },
  { nome: 'Relatórios', desc: 'Escolha as colunas e o período, veja a prévia e exporte em PDF ou CSV.' },
  { nome: 'Usuários e permissões', desc: 'Cada pessoa vê e altera só o que o perfil dela permite.' },
];

const CAMINHO = [
  { nome: 'Cotação', desc: 'O cliente aprova e ela vira nota, sem digitar de novo.' },
  { nome: 'Nota fiscal', desc: 'O SISCR monta o XML com os impostos do cadastro e envia à Sefaz.' },
  { nome: 'Faturamento', desc: 'O estoque baixa e as parcelas entram em contas a receber.' },
  { nome: 'Recebimento', desc: 'O extrato do banco é conciliado com as contas em aberto.' },
];

const DEPOIMENTOS = [
  {
    texto: 'O SISCR integrou estoque, financeiro e faturamento em tempo real. Ganhamos velocidade que antes era impossível com planilha.',
    nome: 'Carlos M.',
    cargo: 'Diretor operacional, distribuidora em SC',
  },
  {
    texto: 'A emissão de NF-e conectada diretamente ao pedido zerou o retrabalho da equipe fiscal. Simples e muito rápido.',
    nome: 'Ana P.',
    cargo: 'Gerente financeira, indústria no PR',
  },
];

const H2 = 'text-[28px] leading-9 font-semibold text-slate-900 dark:text-slate-50 [font-stretch:88%]';
const FAIXA = 'max-w-[1160px] mx-auto px-5 sm:px-8';

export default function Home() {
  return (
    <SitePublico
      links={
        <>
          <a href="#solucoes">Como funciona</a>
          <a href="#funcional">Módulos</a>
          <a href="#pricing">Planos</a>
        </>
      }
    >
      <section className="bg-carbono text-white overflow-hidden">
        <div className={`${FAIXA} py-14 lg:py-20 grid lg:grid-cols-[1fr_1.05fr] gap-12 lg:gap-16 items-center`}>
          <div>
            <h1 className="text-[40px] leading-[1.08] sm:text-[52px] font-semibold [font-stretch:84%] tracking-[-0.01em]">
              Emita a nota. Estoque e financeiro já ficam lançados.
            </h1>
            <p className="mt-5 max-w-[46ch] text-[17px] leading-7 text-slate-200">
              ERP para MEI e empresas do Simples Nacional: vendas, notas fiscais, compras, estoque e financeiro no mesmo lugar.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link to="/signup" className="h-11 px-5 inline-flex items-center rounded-control bg-white text-carbono text-[15px] font-medium hover:bg-slate-100">
                Criar conta grátis
              </Link>
              <a href="#pricing" className="h-11 px-5 inline-flex items-center rounded-control border border-carbono-linha text-[15px] font-medium hover:bg-carbono-claro">
                Ver planos
              </a>
            </div>
            <p className="mt-4 text-sm text-slate-300">Sem cartão de crédito no plano grátis.</p>
          </div>
          <Vias />
        </div>
      </section>

      <section id="solucoes" className={`${FAIXA} py-16 lg:py-20`}>
        <h2 className={H2}>Da cotação ao dinheiro na conta</h2>
        <ol className="mt-8 folha sm:grid-cols-2 lg:grid-cols-4">
          {CAMINHO.map((c, i) => (
            <li key={c.nome} className="p-5">
              <p className="text-[15px] font-semibold text-slate-900 dark:text-slate-50">{i + 1}. {c.nome}</p>
              <p className="mt-1.5 text-[15px] leading-6 text-slate-600 dark:text-slate-300">{c.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="funcional" className="bg-slate-50 dark:bg-slate-950/40 border-y border-slate-200 dark:border-slate-700">
        <div className={`${FAIXA} py-16 lg:py-20`}>
          <h2 className={H2}>O que vem no sistema</h2>
          <p className="mt-3 max-w-[62ch] text-base leading-7 text-slate-600 dark:text-slate-300">
            Atende comércio, distribuidoras, prestadores de serviço, oficinas e obras.
          </p>
          <dl className="mt-8 folha bg-white dark:bg-slate-900 sm:grid-cols-2 lg:grid-cols-3">
            {MODULOS.map((m) => (
              <div key={m.nome} className="p-5">
                <dt className="text-[15px] font-semibold text-slate-900 dark:text-slate-50">{m.nome}</dt>
                <dd className="mt-1.5 text-[15px] leading-6 text-slate-600 dark:text-slate-300">{m.desc}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <section id="pricing" className={`${FAIXA} py-16 lg:py-20`}>
        <h2 className={H2}>Planos</h2>
        <p className="mt-3 mb-8 max-w-[62ch] text-base leading-7 text-slate-600 dark:text-slate-300">
          Mensalidade por empresa, com impostos inclusos. Nos planos pagos, os primeiros 14 dias são de teste.
        </p>
        <TabelaPlanos />
      </section>

      <section className="border-t border-slate-200 dark:border-slate-700">
        <div className={`${FAIXA} py-16 grid md:grid-cols-2 gap-10 lg:gap-16`}>
          {DEPOIMENTOS.map((d) => (
            <figure key={d.nome}>
              <blockquote className="text-lg leading-7 text-slate-800 dark:text-slate-100">“{d.texto}”</blockquote>
              <figcaption className="mt-3 text-sm text-slate-600 dark:text-slate-300">{d.nome}, {d.cargo}</figcaption>
            </figure>
          ))}
        </div>
      </section>
    </SitePublico>
  );
}
