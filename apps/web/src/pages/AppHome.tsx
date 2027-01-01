import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import Layout from '../components/Layout';
import { Icon, icons } from '../components/icons';
import api from '../services/api';
import { usePermissions } from '../hooks/usePermissions';
import { useUserPreferences } from '../hooks/useUserPreferences';
import { diaLongo } from '../utils/caixa';
import { hojeLocal } from '../utils/dataLocal';
import { BLOCOS, ORDEM_PADRAO, TODOS_BLOCOS, distribuir, lerOrdem, type ChaveBloco } from '../components/home/blocos';
import PainelCaixa from '../components/home/PainelCaixa';
import {
  Contas, Estoque, Faturamento, OrdensServico, Pendencias, Recentes, Vencimentos,
  type NotasPendentes, type Painel,
} from '../components/home/PainelBlocos';

const contarNotas = (status: string) =>
  api.get('/tenant/faturamento/notas', { params: { status } }).then(r => (r.data.notas ?? []).length as number);

/**
 * Início: a previsão de caixa, o que está pendente e o que vence na semana.
 * Cada usuário escolhe os blocos e a ordem; blocos de módulos sem acesso não aparecem.
 */
function AppHome() {
  const { hasModuleAccess, loading: carregandoPermissoes } = usePermissions();
  const { prefs, updatePrefs } = useUserPreferences();
  const [painel, setPainel] = useState<Painel | null>(null);
  const [notas, setNotas] = useState<NotasPendentes | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [falhou, setFalhou] = useState(false);
  const [editando, setEditando] = useState(false);

  const veFinanceiro = hasModuleAccess('financeiro');
  const veFaturamento = hasModuleAccess('faturamento');

  useEffect(() => {
    if (carregandoPermissoes) return;
    let vivo = true;
    setCarregando(true);
    const buscarPainel = veFinanceiro
      ? api.get('/tenant/financeiro/dashboard').then(r => vivo && setPainel(r.data)).catch(() => vivo && setFalhou(true))
      : null;
    const buscarNotas = veFaturamento
      ? Promise.all([contarNotas('pendente_emissao'), contarNotas('autorizada')])
          .then(([naoEnviadas, semFaturar]) => vivo && setNotas({ naoEnviadas, semFaturar }))
          .catch(() => vivo && setNotas(null))
      : null;
    void Promise.all([buscarPainel, buscarNotas]).finally(() => vivo && setCarregando(false));
    return () => { vivo = false; };
  }, [carregandoPermissoes, veFinanceiro, veFaturamento]);

  const permitido = (k: ChaveBloco) => BLOCOS[k].modulos.every(m => hasModuleAccess(m));
  const ordem = lerOrdem(prefs.homeLayouts?.A);
  const visiveis = ordem.filter(permitido);
  const ocultos = TODOS_BLOCOS.filter(k => permitido(k) && !ordem.includes(k));

  const salvar = (nova: ChaveBloco[]) => updatePrefs({ homeLayouts: { ...prefs.homeLayouts, A: nova } });
  /** Troca com o vizinho visível; blocos sem acesso mantêm a posição. */
  const mover = (k: ChaveBloco, passo: -1 | 1) => {
    const vizinho = visiveis[visiveis.indexOf(k) + passo];
    if (!vizinho) return;
    salvar(ordem.map(x => (x === k ? vizinho : x === vizinho ? k : x)));
  };

  const atrasados = (painel?.receber?.qtd_vencido ?? 0) + (painel?.pagar?.qtd_vencido ?? 0);
  const conteudo: Record<ChaveBloco, () => ReactNode> = {
    caixa: () => <PainelCaixa atrasados={atrasados} />,
    pendencias: () => <Pendencias painel={painel} notas={notas} carregando={carregando} />,
    vencimentos: () => <Vencimentos painel={painel} carregando={carregando} />,
    contas: () => <Contas painel={painel} carregando={carregando} />,
    faturamento: () => <Faturamento painel={painel} carregando={carregando} />,
    estoque: () => <Estoque painel={painel} carregando={carregando} />,
    os: () => <OrdensServico painel={painel} carregando={carregando} />,
    recentes: () => <Recentes itens={prefs.recentItems} />,
  };

  const medio = distribuir(visiveis.map(k => BLOCOS[k].medio));
  const largo = distribuir(visiveis.map(k => BLOCOS[k].largo));
  const data = diaLongo(hojeLocal());

  return (
    <Layout>
      <div className="max-w-[1400px] mx-auto">
        <div className="flex items-center justify-between gap-3 mb-4">
          <h1 className="titulo-pagina">{data[0].toUpperCase() + data.slice(1)}</h1>
          <button type="button" onClick={() => setEditando(e => !e)} className={editando ? 'btn-primary' : 'btn-ghost'}>
            <Icon d={editando ? icons.check : icons.sliders} className="w-4 h-4" />
            {editando ? 'Concluir' : 'Personalizar'}
          </button>
        </div>

        {falhou && (
          <p role="alert" className="mb-4 px-4 py-3 rounded-card border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-sm">
            Não foi possível carregar os números do painel. Verifique a conexão e atualize a página.
          </p>
        )}

        {editando && (
          <div className="mb-4 px-4 py-3 rounded-card bg-slate-50 dark:bg-slate-800/50 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-slate-600 dark:text-slate-300 mr-2">
              {ocultos.length ? 'Blocos fora do Início:' : 'Use as setas para mudar a ordem e o X para retirar um bloco.'}
            </span>
            {ocultos.map(k => (
              <button key={k} type="button" onClick={() => salvar([...ordem, k])} className="btn-secondary h-8 px-3">
                <Icon d={icons.plus} className="w-4 h-4" />
                {BLOCOS[k].titulo}
              </button>
            ))}
            <button type="button" onClick={() => salvar(ORDEM_PADRAO)} className="btn-ghost h-8 ml-auto">Voltar ao padrão</button>
          </div>
        )}

        <div className="folha grid-cols-12">
          {visiveis.map((k, i) => (
            <section
              key={k}
              aria-label={BLOCOS[k].titulo}
              className="bloco-inicio relative"
              style={{ '--span-medio': medio[i], '--span': largo[i] } as CSSProperties}
            >
              {editando && (
                <div className="flex items-center gap-1 px-3 h-10 bg-brand-50 dark:bg-brand-900/40 border-b border-slate-200 dark:border-slate-700/70">
                  <span className="text-[13px] font-medium mr-auto pl-2">{BLOCOS[k].titulo}</span>
                  <BotaoBloco rotulo={`Mover ${BLOCOS[k].titulo} para antes`} icone={icons.arrowUp} desativado={i === 0} onClick={() => mover(k, -1)} />
                  <BotaoBloco rotulo={`Mover ${BLOCOS[k].titulo} para depois`} icone={icons.arrowUp} girar desativado={i === visiveis.length - 1} onClick={() => mover(k, 1)} />
                  <BotaoBloco rotulo={`Retirar ${BLOCOS[k].titulo}`} icone={icons.close} onClick={() => salvar(ordem.filter(x => x !== k))} />
                </div>
              )}
              {conteudo[k]()}
            </section>
          ))}
        </div>
        {visiveis.length === 0 && (
          <p className="text-sm text-slate-600 dark:text-slate-400 py-10 text-center">
            Nenhum bloco no Início. Use “Personalizar” para escolher o que ver aqui.
          </p>
        )}
      </div>
    </Layout>
  );
}

function BotaoBloco({ rotulo, icone, girar, desativado, onClick }: { rotulo: string; icone: ReactNode; girar?: boolean; desativado?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      title={rotulo}
      aria-label={rotulo}
      disabled={desativado}
      onClick={onClick}
      className="w-7 h-7 inline-flex items-center justify-center rounded-control text-slate-600 dark:text-slate-300 hover:bg-white dark:hover:bg-slate-800 disabled:opacity-30"
    >
      <Icon d={icone} className={`w-4 h-4 ${girar ? 'rotate-180' : ''}`} />
    </button>
  );
}

export default AppHome;
