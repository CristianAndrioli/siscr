/**
 * Itens da busca universal (issue #18).
 * As telas vêm de `HUB_MODULES`, a mesma lista do menu; aqui ficam só os
 * sinônimos e o que não é tela de módulo.
 */
import { HUB_MODULES } from '../../config/hubConfig'

export type CommandPaletteItem = {
  id: string
  title: string
  path: string
  /** Onde a tela fica no menu, mostrado abaixo do título. */
  local: string
  /** Termos extras para busca (sinônimos, nomes antigos). */
  keywords: string[]
  /** Se omitido, qualquer usuário autenticado vê o item. */
  module?: string
  /** Se definido, exige também esta ação no módulo (ex.: importar NF entrada). */
  action?: 'view' | 'change'
}

/** Como as pessoas chamam cada tela, além do nome que aparece no menu. */
const SINONIMOS: Record<string, string[]> = {
  '/vendas-crm/funil': ['oportunidade', 'pipeline', 'negócio', 'lead'],
  '/vendas-crm/interacoes': ['ligação', 'visita', 'contato', 'histórico do cliente'],
  '/vendas-crm/metas': ['comissão', 'vendedor', 'realizado'],
  '/faturamento/cotacoes': ['orçamento', 'proposta', 'faturamento'],
  '/vendas-crm/pedidos': ['faturar', 'pedido cliente'],
  '/faturamento/nf-venda': ['nota fiscal', 'nf-e venda', 'emitir', 'danfe', 'nfe', 'faturamento', 'devolução', 'carta de correção'],
  '/faturamento/nfse': ['nota fiscal', 'serviço', 'nota serviço', 'iss', 'danfse', 'faturamento'],
  '/compras/cotacoes': ['orçamento fornecedor', 'preço de compra'],
  '/compras/pedidos': ['ordem de compra', 'fornecedor', 'suprimentos'],
  '/entrada/dfe': ['entrada', 'sefaz', 'monitor nfe', 'nsu', 'notas destinadas', 'download automático', 'distribuição dfe', 'manifestação do destinatário', 'ciência da operação', 'confirmar operação'],
  '/entrada/notas': ['nf entrada', 'xml importado', 'nota de compra', 'lançamento manual'],
  '/entrada/nf-e/nova': ['entrada', 'compra', 'fornecedor xml', 'importar nota', 'entrada mercadoria', 'nf-e de entrada'],
  '/estoque/posicao': ['relatório de estoque', 'saldo', 'quantidade'],
  '/estoque/movimentacoes': ['entrada saída', 'movimento', 'ajuste'],
  '/estoque/transferencias': ['transferir', 'entre locais'],
  '/estoque/locais': ['armazém', 'depósito'],
  '/estoque/inventario': ['contagem', 'balanço'],
  '/frota/ordens-servico': ['os', 'ordem serviço', 'horimetro', 'horas maquina', 'turno'],
  '/frota/obras': ['obra', 'projeto', 'canteiro', 'medição'],
  '/frota/maquinas': ['equipamento', 'trator', 'veículo'],
  '/frota/abastecimentos': ['combustível', 'diesel', 'litros'],
  '/frota/manutencoes': ['revisão', 'oficina'],
  '/financeiro/contas-receber': ['título', 'cobrança cliente', 'boleto', 'recebimento'],
  '/financeiro/contas-pagar': ['fornecedor', 'título', 'despesa', 'pagamento'],
  '/financeiro/fluxo-caixa': ['saldo previsto', 'projeção', 'previsão'],
  '/financeiro/contas-bancarias': ['banco', 'extrato', 'saldo'],
  '/financeiro/conciliacao/nova': ['ofx', 'extrato', 'banco'],
  '/financeiro/regua-cobranca': ['lembrete', 'vencimento', 'cobrança automática', 'email', 'whatsapp'],
  '/contabilidade/lancamentos': ['partida dobrada', 'débito', 'crédito', 'diário'],
  '/contabilidade/dre': ['demonstrativo de resultado', 'lucro', 'prejuízo'],
  '/contabilidade/exportacoes': ['contador', 'sped', 'ecd', 'xml'],
  '/cadastros/clientes': ['cadastrar cliente', 'pessoa', 'contato', 'crm'],
  '/cadastros/fornecedores': ['cadastrar fornecedor', 'pessoa', 'contato', 'compras'],
  '/cadastros/funcionarios': ['motorista', 'operador', 'cnh'],
  '/cadastros/produtos': ['mercadoria', 'sku', 'item'],
  '/cadastros/servicos': ['prestação'],
  '/cadastros/tabelas-preco': ['lista de preços', 'desconto'],
  '/cadastros/categorias-financeiras': ['receita', 'despesa', 'plano financeiro'],
  '/cadastros/condicoes-pagamento': ['prazo', 'parcelas'],
  '/faturamento/ncm': ['classificação fiscal', 'faturamento'],
  '/faturamento/contingencia-nfe': ['contingência', 'contingencia', 'svc', 'svc-an', 'svc-rs', 'sefaz fora', 'status sefaz', 'tpemis'],
  '/faturamento/icms-st': ['icms-st', 'st', 'mva', 'substituto tributário', 'cest', 'iest', 'gnre'],
  '/configuracoes/filiais': ['matriz', 'cnpj empresa', 'certificado digital'],
  '/configuracoes/faturamento': ['certificado digital', 'sefaz', 'série', 'faturamento'],
  '/configuracoes/nfse': ['série', 'município', 'faturamento'],
  '/configuracoes/usuarios': ['acesso', 'equipe'],
  '/configuracoes/permissoes': ['perfil', 'módulos'],
  '/configuracoes/conexoes': ['credenciais', 'api', 'integração', 'contabilidade', 'domínio', 'token'],
  '/configuracoes/logs': ['diagnóstico', 'falha'],
  '/subscription-management': ['plano', 'pagamento', 'mensalidade'],
}

const TELAS: CommandPaletteItem[] = Object.values(HUB_MODULES).flatMap((mod) =>
  mod.groups.flatMap((group) =>
    group.items.map((item) => ({
      id: item.to,
      title: item.label,
      path: item.to,
      local: mod.label,
      keywords: [mod.label, ...(SINONIMOS[item.to] ?? [])],
      module: item.permissionKey ?? mod.permissionKey,
    })),
  ),
)

export const COMMAND_PALETTE_ITEMS: CommandPaletteItem[] = [
  { id: 'app-home', title: 'Início', path: '/app', local: 'Menu principal', keywords: ['home', 'dashboard', 'painel'] },
  ...TELAS,
  { id: 'relatorios', title: 'Relatórios', path: '/relatorios', local: 'Menu principal', keywords: ['imprimir', 'exportar', 'análise'] },
  {
    id: 'nova-nfe',
    title: 'Nova NF-e de venda',
    path: '/faturamento/nf-venda/nova',
    local: 'Vendas',
    keywords: ['emitir nf-e', 'nova nota', 'lançar venda'],
    module: 'faturamento',
    action: 'change',
  },
  {
    id: 'nova-nfse',
    title: 'Nova NFS-e de serviço',
    path: '/faturamento/nfse/nova',
    local: 'Vendas',
    keywords: ['emitir nfs-e', 'nova nota'],
    module: 'faturamento',
    action: 'change',
  },
  {
    id: 'nova-entrada-manual',
    title: 'Lançar nota de entrada sem XML',
    path: '/entrada/notas/novo',
    local: 'Compras',
    keywords: ['nota compra manual', 'lançar entrada'],
    module: 'faturamento',
    action: 'change',
  },
  {
    id: 'pessoas',
    title: 'Todas as pessoas',
    path: '/cadastros/pessoas',
    local: 'Cadastros',
    keywords: ['cliente', 'fornecedor', 'contato'],
    module: 'cadastros',
  },
  {
    id: 'cad-geral',
    title: 'Cadastro geral',
    path: '/cadastros/geral',
    local: 'Cadastros',
    keywords: ['tabelas auxiliares'],
    module: 'cadastros',
  },
  {
    id: 'fin-dash',
    title: 'Resumo financeiro',
    path: '/financeiro/dashboard',
    local: 'Financeiro',
    keywords: ['relatório financeiro', 'dashboard'],
    module: 'financeiro',
  },
  {
    id: 'est-inst',
    title: 'Instruções de estoque',
    path: '/estoque/instrucoes',
    local: 'Estoque',
    keywords: ['ajuda estoque'],
    module: 'estoque',
  },
  { id: 'perfil', title: 'Meu perfil', path: '/perfil', local: 'Sua conta', keywords: ['conta', 'usuário', 'senha'] },
]
