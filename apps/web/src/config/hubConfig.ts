import type { IconKey } from '../components/icons';

export interface HubItem {
  label: string;
  to: string;
  /** O que a tela resolve, em uma frase — aparece na página inicial do módulo. */
  description: string;
  /** Permissão da tela quando difere da do módulo (ex.: emissão de NF-e dentro de Configurações). */
  permissionKey?: string;
}

export interface HubGroup {
  title: string;
  items: HubItem[];
}

export interface HubModule {
  key: string;
  label: string;
  description: string;
  icon: IconKey;
  /** Chave usada em `usePermissions().hasModuleAccess()`; omitido = sempre visível. */
  permissionKey?: string;
  groups: HubGroup[];
}

/**
 * Módulos do sistema e suas telas. Alimenta o menu lateral, a barra do módulo,
 * a página inicial do módulo (`/{key}`) e a busca.
 *
 * Regra: cada tela aparece em um módulo só. O que o cliente compra de nós, do
 * orçamento à nota, fica em Vendas; o que compramos, da cotação à nota do
 * fornecedor, fica em Compras; fichas e tabelas ficam em Cadastros.
 *
 * As URLs das telas não acompanham o módulo (ex.: NF-e continua em
 * `/faturamento/nf-venda`), porque há links salvos e eventos gravados com elas.
 */
export const HUB_MODULES: Record<string, HubModule> = {
  crm: {
    key: 'crm',
    label: 'CRM',
    description: 'Oportunidades, contatos com clientes e metas da equipe',
    icon: 'funnel',
    permissionKey: 'faturamento',
    groups: [
      {
        title: 'Relacionamento',
        items: [
          { label: 'Funil de vendas', to: '/vendas-crm/funil', description: 'Oportunidades por etapa, do primeiro contato ao fechamento' },
          { label: 'Interações', to: '/vendas-crm/interacoes', description: 'Ligações, visitas e mensagens por cliente' },
        ],
      },
      {
        title: 'Equipe',
        items: [
          { label: 'Metas de vendas', to: '/vendas-crm/metas', description: 'Meta e realizado por vendedor' },
        ],
      },
    ],
  },

  vendas: {
    key: 'vendas',
    label: 'Vendas',
    description: 'Da cotação à nota fiscal emitida',
    icon: 'invoice',
    permissionKey: 'faturamento',
    groups: [
      {
        title: 'Negociação',
        items: [
          { label: 'Cotações', to: '/faturamento/cotacoes', description: 'Orçamentos enviados, validade e aprovação' },
          { label: 'Pedidos de venda', to: '/vendas-crm/pedidos', description: 'Pedidos de clientes e o que falta faturar' },
        ],
      },
      {
        title: 'Notas fiscais',
        items: [
          { label: 'NF-e de venda', to: '/faturamento/nf-venda', description: 'Emitir, transmitir e cancelar NF-e de mercadorias' },
          { label: 'NFS-e', to: '/faturamento/nfse', description: 'Emitir e substituir notas de serviço' },
          { label: 'Contingência NF-e', to: '/faturamento/contingencia-nfe', description: 'Sefaz fora do ar: emitir pelo SVC e conferir as notas sem resposta', permissionKey: 'faturamento' },
        ],
      },
    ],
  },

  compras: {
    key: 'compras',
    label: 'Compras',
    description: 'Da cotação com o fornecedor à nota de entrada',
    icon: 'cart',
    permissionKey: 'faturamento',
    groups: [
      {
        title: 'Pedidos',
        items: [
          { label: 'Cotações de fornecedores', to: '/compras/cotacoes', description: 'Comparar preços antes de comprar' },
          { label: 'Pedidos de compra', to: '/compras/pedidos', description: 'Pedidos a fornecedores e recebimento' },
        ],
      },
      {
        title: 'Notas de fornecedores',
        items: [
          { label: 'Notas recebidas', to: '/entrada/dfe', description: 'Notas emitidas contra o seu CNPJ e manifestação' },
          { label: 'Notas de entrada', to: '/entrada/notas', description: 'Notas de compra lançadas no sistema' },
          { label: 'Importar XML', to: '/entrada/nf-e/nova', description: 'Lançar a compra a partir do XML do fornecedor' },
        ],
      },
    ],
  },

  estoque: {
    key: 'estoque',
    label: 'Estoque',
    description: 'Posição, movimentações e estrutura de locais',
    icon: 'box',
    permissionKey: 'estoque',
    groups: [
      {
        title: 'Movimento',
        items: [
          { label: 'Posição atual', to: '/estoque/posicao', description: 'Saldo de cada produto por local' },
          { label: 'Movimentações', to: '/estoque/movimentacoes', description: 'Entradas, saídas e ajustes' },
          { label: 'Transferências', to: '/estoque/transferencias', description: 'Mover produtos entre locais' },
        ],
      },
      {
        title: 'Estrutura',
        items: [
          { label: 'Inventário', to: '/estoque/inventario', description: 'Contagem física e acerto de saldo' },
          { label: 'Locais de estoque', to: '/estoque/locais', description: 'Lojas, depósitos e prateleiras' },
        ],
      },
    ],
  },

  frota: {
    key: 'frota',
    label: 'Frota e OS',
    description: 'Ordens de serviço, obras, máquinas e custos de operação',
    icon: 'wrench',
    permissionKey: 'frota',
    groups: [
      {
        title: 'Operação',
        items: [
          { label: 'Ordens de serviço', to: '/frota/ordens-servico', description: 'Turnos, horímetro e valor de cada serviço' },
          { label: 'Obras e projetos', to: '/frota/obras', description: 'Obras em andamento e medições' },
        ],
      },
      {
        title: 'Frota',
        items: [
          { label: 'Máquinas', to: '/frota/maquinas', description: 'Máquinas, veículos e horímetro atual' },
          { label: 'Abastecimentos', to: '/frota/abastecimentos', description: 'Litros, custo e consumo por máquina' },
          { label: 'Manutenções', to: '/frota/manutencoes', description: 'Revisões por data ou horímetro' },
        ],
      },
    ],
  },

  financeiro: {
    key: 'financeiro',
    label: 'Financeiro',
    description: 'Contas a receber e a pagar, caixa e bancos',
    icon: 'money',
    permissionKey: 'financeiro',
    groups: [
      {
        title: 'Movimentos',
        items: [
          { label: 'Contas a receber', to: '/financeiro/contas-receber', description: 'Títulos de clientes, baixas e atrasos' },
          { label: 'Contas a pagar', to: '/financeiro/contas-pagar', description: 'Contas de fornecedores, impostos e despesas' },
          { label: 'Fluxo de caixa', to: '/financeiro/fluxo-caixa', description: 'Saldo previsto dia a dia' },
        ],
      },
      {
        title: 'Bancos',
        items: [
          { label: 'Contas bancárias', to: '/financeiro/contas-bancarias', description: 'Saldos e extrato de cada conta' },
          { label: 'Conciliação bancária', to: '/financeiro/conciliacao/nova', description: 'Conferir o extrato OFX com os lançamentos' },
        ],
      },
      {
        title: 'Cobrança',
        items: [
          { label: 'Régua de cobrança', to: '/financeiro/regua-cobranca', description: 'Lembretes automáticos antes e depois do vencimento' },
        ],
      },
    ],
  },

  contabilidade: {
    key: 'contabilidade',
    label: 'Contabilidade',
    description: 'Escrituração, demonstrativos e integração com o contador',
    icon: 'book',
    permissionKey: 'financeiro',
    groups: [
      {
        title: 'Escrituração',
        items: [
          { label: 'Plano de contas', to: '/contabilidade/plano-contas', description: 'Contas usadas nos lançamentos' },
          { label: 'Lançamentos', to: '/contabilidade/lancamentos', description: 'Partidas dobradas do período' },
        ],
      },
      {
        title: 'Demonstrativos',
        items: [
          { label: 'Balancete', to: '/contabilidade/balancete', description: 'Saldo das contas por período' },
          { label: 'DRE', to: '/contabilidade/dre', description: 'Receitas, custos e resultado' },
        ],
      },
      {
        title: 'Integração',
        items: [{ label: 'Exportações', to: '/contabilidade/exportacoes', description: 'Arquivos para o sistema do contador' }],
      },
    ],
  },

  cadastros: {
    key: 'cadastros',
    label: 'Cadastros',
    description: 'Pessoas, produtos e as tabelas usadas pelos outros módulos',
    icon: 'users',
    permissionKey: 'cadastros',
    groups: [
      {
        title: 'Pessoas',
        items: [
          { label: 'Clientes', to: '/cadastros/clientes', description: 'Dados, endereço e situação fiscal dos clientes' },
          { label: 'Fornecedores', to: '/cadastros/fornecedores', description: 'Dados e contatos dos fornecedores' },
          { label: 'Vendedores', to: '/cadastros/vendedores', description: 'Equipe comercial e comissão' },
          { label: 'Transportadoras', to: '/cadastros/transportadoras', description: 'Transportadoras usadas nas notas' },
          { label: 'Funcionários', to: '/cadastros/funcionarios', description: 'Equipe, CNH e matrícula' },
        ],
      },
      {
        title: 'Produtos e serviços',
        items: [
          { label: 'Produtos', to: '/cadastros/produtos', description: 'Preço, estoque mínimo e tributação' },
          { label: 'Serviços', to: '/cadastros/servicos', description: 'Serviços prestados e código municipal' },
          { label: 'Grupos de produtos', to: '/cadastros/grupos-produtos', description: 'Agrupar produtos para busca e relatório' },
          { label: 'Unidades de medida', to: '/cadastros/unidades-medida', description: 'UN, KG, M² e conversões' },
          { label: 'Tabelas de preço', to: '/cadastros/tabelas-preco', description: 'Preços por tipo de cliente' },
          { label: 'Tabela NCM', to: '/faturamento/ncm', description: 'Classificação fiscal usada nos produtos', permissionKey: 'faturamento' },
          { label: 'Substituição tributária', to: '/faturamento/icms-st', description: 'Regras de ICMS-ST por NCM e UF (CSOSN 201, 202 e 203)', permissionKey: 'faturamento' },
        ],
      },
      {
        title: 'Financeiro',
        items: [
          { label: 'Categorias financeiras', to: '/cadastros/categorias-financeiras', description: 'Classificação de receitas e despesas' },
          { label: 'Centros de custo', to: '/cadastros/centros-custo', description: 'Separar resultado por área ou projeto' },
          { label: 'Condições de pagamento', to: '/cadastros/condicoes-pagamento', description: 'Prazos e parcelas usados nas vendas' },
        ],
      },
    ],
  },

  configuracoes: {
    key: 'configuracoes',
    label: 'Configurações',
    description: 'Empresa, emissão de notas, acesso e ajustes do sistema',
    icon: 'gear',
    permissionKey: 'configuracoes',
    groups: [
      {
        title: 'Empresa',
        items: [
          { label: 'Empresas e filiais', to: '/configuracoes/filiais', description: 'CNPJ, regime tributário e certificado digital' },
          { label: 'Assinatura', to: '/subscription-management', description: 'Plano, cobrança e limites' },
        ],
      },
      {
        title: 'Notas fiscais',
        items: [
          { label: 'Emissão de NF-e', to: '/configuracoes/faturamento', description: 'Série, numeração e ambiente da NF-e', permissionKey: 'faturamento' },
          { label: 'Emissão de NFS-e', to: '/configuracoes/nfse', description: 'Série, município e código de serviço padrão', permissionKey: 'faturamento' },
        ],
      },
      {
        title: 'Acesso',
        items: [
          { label: 'Usuários', to: '/configuracoes/usuarios', description: 'Quem acessa o sistema' },
          { label: 'Permissões', to: '/configuracoes/permissoes', description: 'O que cada perfil pode ver e alterar' },
        ],
      },
      {
        title: 'Sistema',
        items: [
          { label: 'Personalização', to: '/configuracoes/personalizacao', description: 'Tema e blocos da tela de início' },
          { label: 'Conexões', to: '/configuracoes/conexoes', description: 'Integrações com outros sistemas' },
          { label: 'Log de erros', to: '/configuracoes/logs', description: 'Falhas registradas para o suporte' },
        ],
      },
    ],
  },
};

/** Grupos e telas do módulo que o usuário pode abrir. Vazio = o módulo não aparece para ele. */
export function gruposVisiveis(mod: HubModule, temAcesso: (permissionKey: string) => boolean): HubGroup[] {
  return mod.groups
    .map(group => ({
      ...group,
      items: group.items.filter(item => {
        const chave = item.permissionKey ?? mod.permissionKey;
        return !chave || temAcesso(chave);
      }),
    }))
    .filter(group => group.items.length > 0);
}

/** Primeiro segmento da URL quando ele não é a chave do módulo. */
const MODULO_DO_SEGMENTO: Record<string, string> = {
  'vendas-crm': 'vendas',
  faturamento: 'vendas',
  entrada: 'compras',
  'subscription-management': 'configuracoes',
};

/** Módulo dono da rota: o que lista a tela ou, em telas fora do menu, o do primeiro segmento da URL. */
export function moduleForPath(pathname: string): HubModule | null {
  const dono = Object.values(HUB_MODULES).find(mod =>
    mod.groups.some(group => group.items.some(item => pathname === item.to || pathname.startsWith(`${item.to}/`))),
  );
  if (dono) return dono;
  const segmento = pathname.split('/')[1] ?? '';
  return HUB_MODULES[MODULO_DO_SEGMENTO[segmento] ?? segmento] ?? null;
}

export interface SidebarNavItem {
  key: string;
  label: string;
  to: string;
  icon: IconKey;
  /** Ausente nas telas que não são módulo (Início, Relatórios). */
  modulo?: HubModule;
}

export interface SidebarSection {
  title: string;
  items: SidebarNavItem[];
}

const modulo = (key: string): SidebarNavItem => {
  const mod = HUB_MODULES[key];
  return { key, label: mod.label, to: `/${key}`, icon: mod.icon, modulo: mod };
};

/**
 * Estrutura da lateral, na ordem em que o trabalho acontece: vender, comprar,
 * guardar, executar e depois o dinheiro. Os títulos servem a leitores de tela;
 * visualmente, um filete separa os grupos. Configurações fica na barra superior.
 */
export const SIDEBAR_SECTIONS: SidebarSection[] = [
  { title: 'Início', items: [{ key: 'app', label: 'Início', to: '/app', icon: 'home' }] },
  { title: 'Dia a dia', items: [modulo('crm'), modulo('vendas'), modulo('compras'), modulo('estoque'), modulo('frota')] },
  {
    title: 'Resultado',
    items: [
      modulo('financeiro'),
      modulo('contabilidade'),
      { key: 'relatorios', label: 'Relatórios', to: '/relatorios', icon: 'chart' },
    ],
  },
  { title: 'Base', items: [modulo('cadastros')] },
];

export interface CreateAction {
  label: string;
  to: string;
  permissionKey: string;
}

/** Menu "Novo" da barra superior: o que se lança no dia a dia, agrupado por módulo. */
export const CREATE_ACTIONS: { title: string; items: CreateAction[] }[] = [
  {
    title: 'Vendas',
    items: [
      { label: 'NF-e de venda', to: '/faturamento/nf-venda/nova', permissionKey: 'faturamento' },
      { label: 'NFS-e de serviço', to: '/faturamento/nfse/nova', permissionKey: 'faturamento' },
      { label: 'Cotação', to: '/faturamento/cotacoes/nova', permissionKey: 'faturamento' },
      { label: 'Pedido de venda', to: '/vendas-crm/pedidos/novo', permissionKey: 'faturamento' },
    ],
  },
  {
    title: 'Compras',
    items: [
      { label: 'Nota de entrada por XML', to: '/entrada/nf-e/nova', permissionKey: 'faturamento' },
      { label: 'Pedido de compra', to: '/compras/pedidos/novo', permissionKey: 'faturamento' },
    ],
  },
  {
    title: 'Financeiro',
    items: [
      { label: 'Conta a receber', to: '/financeiro/contas-receber/novo', permissionKey: 'financeiro' },
      { label: 'Conta a pagar', to: '/financeiro/contas-pagar/novo', permissionKey: 'financeiro' },
    ],
  },
  {
    title: 'Cadastros',
    items: [
      { label: 'Cliente', to: '/cadastros/pessoas/novo?tipo=cliente', permissionKey: 'cadastros' },
      { label: 'Produto', to: '/cadastros/produtos/novo', permissionKey: 'cadastros' },
      { label: 'Serviço', to: '/cadastros/servicos/novo', permissionKey: 'cadastros' },
    ],
  },
];
