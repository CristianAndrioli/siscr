import type { ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Icon, icons } from '../icons';
import { fmtBRL } from '../../utils/format';
import { diaRelativo } from '../../utils/caixa';
import type { RecentItem } from '../../hooks/useUserPreferences';
import Esqueleto from './Esqueleto';

interface Totais { pendente: number; vencido: number; qtd_vencido: number }
interface Vencimento { id: string; descricao: string; valor: number; saldo?: number; vencimento: string }

/** Resposta de `GET /tenant/financeiro/dashboard` usada pelo Início. */
export interface Painel {
  receber: Totais | null;
  pagar: Totais | null;
  proximosVencimentosCR: (Vencimento & { cliente: string | null })[];
  proximosVencimentosCP: (Vencimento & { fornecedor: string | null })[];
  contas_bancarias: { id: string; nome: string; banco_nome?: string | null; saldo_atual: number }[];
  total_disponivel: number;
  faturamento_mes: { mes_atual: number | null; mes_anterior: number | null };
  estoque_critico: { produto_id: string; codigo: string; descricao: string; quantidade: number; estoque_minimo: number }[];
  os_abertas: { id: string; status: string; turno_data: string; maquina_nome?: string | null; obra_nome?: string | null }[];
}

export interface NotasPendentes { naoEnviadas: number; semFaturar: number }

function Cabecalho({ titulo, link }: { titulo: string; link?: { to: string; texto: string } }) {
  return (
    <div className="flex items-baseline justify-between gap-3 mb-1.5">
      <h2 className="titulo-bloco">{titulo}</h2>
      {link && <Link to={link.to} className="link text-[13px] whitespace-nowrap">{link.texto}</Link>}
    </div>
  );
}

const Vazio = ({ children }: { children: ReactNode }) => (
  <p className="text-sm text-slate-600 dark:text-slate-400 py-3 max-w-[45ch]">{children}</p>
);

const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Limite de linhas que a API devolve por tipo; acima disso o total seria parcial. */
const LIMITE_VENCIMENTOS = 10;

// ── Para resolver ──────────────────────────────────────────────

interface Pendencia { texto: string; detalhe?: string; to: string; urgente?: boolean }

export function Pendencias({ painel, notas, carregando }: { painel: Painel | null; notas: NotasPendentes | null; carregando: boolean }) {
  const itens: Pendencia[] = [];
  const add = (n: number | undefined, item: (n: number) => Pendencia) => { if (n) itens.push(item(n)); };

  add(painel?.receber?.qtd_vencido, n => ({
    texto: plural(n, 'recebimento em atraso', 'recebimentos em atraso'),
    detalhe: fmtBRL(painel!.receber!.vencido), to: '/financeiro/contas-receber?vencidas=1', urgente: true,
  }));
  add(painel?.pagar?.qtd_vencido, n => ({
    texto: plural(n, 'pagamento em atraso', 'pagamentos em atraso'),
    detalhe: fmtBRL(painel!.pagar!.vencido), to: '/financeiro/contas-pagar?vencidas=1', urgente: true,
  }));
  add(notas?.naoEnviadas, n => ({
    texto: plural(n, 'nota pronta para enviar à Sefaz', 'notas prontas para enviar à Sefaz'),
    to: '/faturamento/nf-venda?status=pendente_emissao', urgente: true,
  }));
  add(notas?.semFaturar, n => ({
    texto: plural(n, 'nota autorizada sem faturar', 'notas autorizadas sem faturar'),
    detalhe: 'Falta lançar no estoque e no financeiro', to: '/faturamento/nf-venda?status=autorizada',
  }));
  add(painel?.estoque_critico.length, n => ({
    texto: n >= 5 ? '5 ou mais produtos abaixo do mínimo' : plural(n, 'produto abaixo do mínimo', 'produtos abaixo do mínimo'),
    to: '/estoque/posicao',
  }));

  return (
    <div className="p-5">
      <Cabecalho titulo="Para resolver" />
      {carregando ? <Esqueleto linhas={4} /> : itens.length === 0 ? (
        <Vazio>Nada em atraso. O que precisar da sua atenção aparece aqui.</Vazio>
      ) : (
        <ul className="divide-y divide-slate-200 dark:divide-slate-700/70 -mx-2">
          {itens.map(i => (
            <li key={i.texto}>
              <Link to={i.to} className="group flex items-start gap-3 px-2 py-3 rounded-sm hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <span aria-hidden className={`mt-1.5 w-2 h-2 flex-none ${i.urgente ? 'bg-amber-400' : 'bg-slate-300 dark:bg-slate-600'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-slate-900 dark:text-slate-100">{i.texto}</span>
                  {i.detalhe && <span className="block text-[13px] text-slate-600 dark:text-slate-400">{i.detalhe}</span>}
                </span>
                <Icon d={icons.chevron} className="w-4 h-4 mt-0.5 -rotate-90 text-slate-400 group-hover:text-brand-600 dark:group-hover:text-brand-300" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Vencimentos ────────────────────────────────────────────────

export function Vencimentos({ painel, carregando }: { painel: Painel | null; carregando: boolean }) {
  const navigate = useNavigate();
  const cr = painel?.proximosVencimentosCR ?? [];
  const cp = painel?.proximosVencimentosCP ?? [];
  const linhas = [
    ...cr.map(v => ({ ...v, quem: v.cliente, entrada: true, to: `/financeiro/contas-receber/${v.id}` })),
    ...cp.map(v => ({ ...v, quem: v.fornecedor, entrada: false, to: `/financeiro/contas-pagar/${v.id}` })),
  ].map(v => ({ ...v, quanto: v.saldo ?? v.valor })).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const completo = cr.length < LIMITE_VENCIMENTOS && cp.length < LIMITE_VENCIMENTOS;
  const soma = (entrada: boolean) => linhas.filter(l => l.entrada === entrada).reduce((s, l) => s + l.quanto, 0);

  return (
    <div className="p-5">
      <Cabecalho titulo="Vencimentos em 7 dias" />
      {carregando ? <Esqueleto linhas={6} /> : linhas.length === 0 ? (
        <Vazio>Nenhuma conta a receber ou a pagar vence nos próximos 7 dias.</Vazio>
      ) : (
        <div className="overflow-x-auto -mx-5 px-5">
          <table className="w-full text-sm min-w-[520px]">
            <thead>
              <tr className="text-left text-xs text-slate-500 dark:text-slate-400 border-b border-slate-300 dark:border-slate-600 [&>th]:font-medium [&>th]:h-8">
                <th className="w-24">Data</th>
                <th>Histórico</th>
                <th className="w-32 text-right">Entrada</th>
                <th className="w-32 text-right">Saída</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {linhas.map((l, i) => {
                const dia = diaRelativo(l.vencimento);
                const repetido = i > 0 && linhas[i - 1].vencimento.slice(0, 10) === l.vencimento.slice(0, 10);
                return (
                  <tr key={l.to} onClick={() => navigate(l.to)} className="cursor-pointer hover:bg-brand-50/70 dark:hover:bg-slate-800/60 align-top">
                    <td className={`py-2 pr-3 whitespace-nowrap ${dia === 'Hoje' ? 'font-semibold text-slate-900 dark:text-slate-50' : 'text-slate-600 dark:text-slate-400'}`}>
                      <span className={repetido ? 'sr-only' : ''}>{dia}</span>
                    </td>
                    <td className="py-2 pr-3">
                      <Link to={l.to} onClick={e => e.stopPropagation()} className="text-slate-900 dark:text-slate-100">{l.descricao}</Link>
                      {l.quem && <span className="text-slate-500 dark:text-slate-400">, {l.quem}</span>}
                    </td>
                    <td className="py-2 text-right whitespace-nowrap text-positive dark:text-positive-dark">{l.entrada ? fmtBRL(l.quanto) : ''}</td>
                    <td className="py-2 text-right whitespace-nowrap text-negative dark:text-negative-dark">{l.entrada ? '' : fmtBRL(l.quanto)}</td>
                  </tr>
                );
              })}
            </tbody>
            {completo && (
              <tfoot>
                <tr className="linha-total [&>td]:py-2">
                  <td colSpan={2}>Total da semana</td>
                  <td className="text-right">{fmtBRL(soma(true))}</td>
                  <td className="text-right">{fmtBRL(soma(false))}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  );
}

// ── Contas bancárias ───────────────────────────────────────────

export function Contas({ painel, carregando }: { painel: Painel | null; carregando: boolean }) {
  const contas = painel?.contas_bancarias ?? [];
  return (
    <div className="p-5">
      <Cabecalho titulo="Contas bancárias" link={contas.length ? { to: '/financeiro/conciliacao/nova', texto: 'Conciliar extrato' } : undefined} />
      {carregando ? <Esqueleto linhas={3} /> : contas.length === 0 ? (
        <Vazio>
          Cadastre suas contas para o saldo entrar na previsão de caixa.{' '}
          <Link to="/financeiro/contas-bancarias" className="link">Cadastrar conta</Link>
        </Vazio>
      ) : (
        <table className="w-full text-sm">
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {contas.map(c => (
              <tr key={c.id}>
                <td className="py-2 pr-3">
                  <Link to={`/financeiro/contas-bancarias/${c.id}`} className="text-slate-900 dark:text-slate-100 hover:underline">{c.nome}</Link>
                  {c.banco_nome && <span className="block text-[13px] text-slate-500 dark:text-slate-400">{c.banco_nome}</span>}
                </td>
                <td className={`py-2 text-right whitespace-nowrap ${c.saldo_atual < 0 ? 'text-negative dark:text-negative-dark' : ''}`}>{fmtBRL(c.saldo_atual)}</td>
              </tr>
            ))}
          </tbody>
          {contas.length > 1 && (
            <tfoot>
              <tr className="linha-total [&>td]:py-2">
                <td>Total disponível</td>
                <td className="text-right whitespace-nowrap">{fmtBRL(painel?.total_disponivel)}</td>
              </tr>
            </tfoot>
          )}
        </table>
      )}
    </div>
  );
}

// ── Faturamento ────────────────────────────────────────────────

export function Faturamento({ painel, carregando }: { painel: Painel | null; carregando: boolean }) {
  const atual = painel?.faturamento_mes.mes_atual ?? 0;
  const anterior = painel?.faturamento_mes.mes_anterior ?? 0;
  const maior = Math.max(atual, anterior);
  return (
    <div className="p-5">
      <Cabecalho titulo="Faturamento" link={{ to: '/faturamento/nf-venda', texto: 'Ver notas' }} />
      {carregando ? <Esqueleto linhas={2} /> : maior === 0 ? (
        <Vazio>Nenhuma nota faturada neste mês nem no anterior.</Vazio>
      ) : (
        <dl className="space-y-3 pt-1.5">
          {[{ mes: 'Este mês, até hoje', v: atual, cor: 'bg-brand-600 dark:bg-brand-400' }, { mes: 'Mês passado', v: anterior, cor: 'bg-slate-300 dark:bg-slate-600' }].map(l => (
            <div key={l.mes}>
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <dt className="text-slate-600 dark:text-slate-400">{l.mes}</dt>
                <dd className="font-semibold text-slate-900 dark:text-slate-50">{fmtBRL(l.v)}</dd>
              </div>
              <div aria-hidden className="h-2 mt-1.5 bg-slate-100 dark:bg-slate-800">
                <div className={`h-full ${l.cor}`} style={{ width: `${(l.v / maior) * 100}%` }} />
              </div>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

// ── Estoque e ordens de serviço ────────────────────────────────

export function Estoque({ painel, carregando }: { painel: Painel | null; carregando: boolean }) {
  const itens = painel?.estoque_critico ?? [];
  return (
    <div className="p-5">
      <Cabecalho titulo="Estoque baixo" link={itens.length ? { to: '/estoque/posicao', texto: 'Ver estoque' } : undefined} />
      {carregando ? <Esqueleto linhas={3} /> : itens.length === 0 ? (
        <Vazio>Nenhum produto abaixo do estoque mínimo.</Vazio>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 dark:text-slate-400 border-b border-slate-300 dark:border-slate-600 [&>th]:font-medium [&>th]:h-8">
              <th>Produto</th>
              <th className="text-right pl-2">Saldo</th>
              <th className="text-right pl-3">Mínimo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
            {itens.map(p => (
              <tr key={p.produto_id}>
                <td className="py-2"><Link to={`/cadastros/produtos/${p.produto_id}`} className="text-slate-900 dark:text-slate-100 hover:underline">{p.descricao}</Link></td>
                <td className={`py-2 pl-2 text-right ${p.quantidade <= 0 ? 'font-semibold text-negative dark:text-negative-dark' : ''}`}>{p.quantidade}</td>
                <td className="py-2 pl-3 text-right text-slate-500 dark:text-slate-400">{p.estoque_minimo}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function OrdensServico({ painel, carregando }: { painel: Painel | null; carregando: boolean }) {
  const itens = painel?.os_abertas ?? [];
  return (
    <div className="p-5">
      <Cabecalho titulo="Ordens de serviço" link={{ to: '/frota/ordens-servico', texto: itens.length ? 'Ver todas' : 'Abrir ordem' }} />
      {carregando ? <Esqueleto linhas={3} /> : itens.length === 0 ? (
        <Vazio>Nenhuma ordem de serviço aberta.</Vazio>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {itens.map(os => (
            <li key={os.id}>
              <Link to={`/frota/ordens-servico/${os.id}`} className="flex items-baseline justify-between gap-3 py-2 text-sm hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <span className="min-w-0 truncate text-slate-900 dark:text-slate-100">{os.obra_nome || os.maquina_nome || 'Sem obra informada'}</span>
                <span className="flex-none text-slate-500 dark:text-slate-400">
                  {os.status === 'execucao' ? 'Em execução' : `Prevista para ${diaRelativo(os.turno_data).toLowerCase()}`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Telas recentes ─────────────────────────────────────────────

export function Recentes({ itens }: { itens: RecentItem[] }) {
  return (
    <div className="p-5">
      <Cabecalho titulo="Telas recentes" />
      {itens.length === 0 ? <Vazio>As telas que você abrir pelos módulos aparecem aqui.</Vazio> : (
        <ul className="flex flex-wrap gap-x-6 gap-y-2 pt-1 text-sm">
          {itens.map(i => <li key={i.to}><Link to={i.to} className="link">{i.label.split(' — ').pop()}</Link></li>)}
        </ul>
      )}
    </div>
  );
}
