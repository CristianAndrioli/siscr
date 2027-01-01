/**
 * Devolução de mercadoria no ERP: nota de devolução a partir da nota de origem, efeitos depois da
 * autorização (estoque e títulos) e o estorno desses efeitos se a devolução for cancelada no Fisco.
 *
 *   compra → NF-e de saída ao fornecedor, a partir de uma NF-e de entrada importada (nf_entradas):
 *            saída do estoque; abate as contas a pagar em aberto da entrada e o que sobrar vira
 *            crédito a receber do fornecedor.
 *   venda  → NF-e de entrada emitida pelo vendedor, a partir de uma NF-e de venda autorizada:
 *            volta ao estoque; abate as contas a receber em aberto da venda e o que sobrar vira
 *            reembolso a pagar ao cliente.
 */
import type { Env } from '../../index'
import { hojeBrasilia, somarDias } from '../dataLocal'
import { chaveDfeFormatoValido } from '../documento'
import {
  cfopDevolucaoCompra,
  cfopDevolucaoVenda,
  FINALIDADES_COMPRA,
  finalidadeProvavel,
  itemDevolvido,
  opcoesCfopDevolucao,
  opcoesDoItem,
  origemComSt,
  type FinalidadeCompra,
  type ItemOrigem,
  type OpcaoCfop,
  lerNfeOrigem,
  naturezaDevolucao,
  textoReferencia,
  valorNotaDevolucao,
  type ItemDevolvido,
  type NfeOrigem,
} from '../nfe/devolucao'
import { resolveIdDest } from '../nfe/operacaoDestino'
import { NotaCicloError } from './ciclo'

export type TipoDevolucao = 'compra' | 'venda'

const r2 = (n: number) => Math.round(n * 100) / 100
const LOCAL = 'GERAL'

type Origem = {
  tipo: TipoDevolucao
  origemId: string
  nfe: NfeOrigem
  empresaId: string
  filialId: string | null
  destinatarioId: string
  destinatarioNome: string | null
  /** produto_id por nItem da nota de origem */
  produtos: Map<number, string | null>
  ufEmitente: string
  ufDestinatario: string
  paisDestinatario: string
  crt: string
}

async function lerXmlR2(env: Env, path: string | null): Promise<string> {
  if (!path || path.startsWith('manual/')) throw new NotaCicloError('Esta nota não tem XML: só notas com XML (importado ou autorizado) podem ser devolvidas.')
  if (!env.R2_STORAGE) throw new NotaCicloError('Armazenamento não configurado.', 503)
  const obj = await env.R2_STORAGE.get(path)
  if (!obj) throw new NotaCicloError('XML da nota de origem não encontrado.', 404)
  return obj.text()
}

/** Carrega a nota de origem (com o XML) e quem recebe a devolução. */
async function carregarOrigem(env: Env, tenantId: string, tipo: TipoDevolucao, origemId: string): Promise<Origem> {
  const db = env.DB_SHARED
  let base: { empresaId: string; filialId: string | null; destinatarioId: string | null; xmlPath: string | null; chave: string; produtos: Map<number, string | null> }

  if (tipo === 'compra') {
    const e = await db
      .prepare('SELECT id, empresa_id, filial_id, fornecedor_id, chave_acesso, xml_path, itens_json FROM nf_entradas WHERE id = ? AND tenant_id = ?')
      .bind(origemId, tenantId)
      .first<{ empresa_id: string; filial_id: string | null; fornecedor_id: string | null; chave_acesso: string; xml_path: string | null; itens_json: string | null }>()
    if (!e) throw new NotaCicloError('Nota de entrada não encontrada.', 404)
    if (!e.fornecedor_id) throw new NotaCicloError('Vincule o fornecedor à nota de entrada antes de devolver.')
    const produtos = new Map<number, string | null>()
    try {
      for (const it of JSON.parse(e.itens_json ?? '[]') as { nItem?: number; produto_id?: string }[]) {
        if (it.nItem) produtos.set(Number(it.nItem), it.produto_id ?? null)
      }
    } catch {
      /* sem vínculo de produto: a devolução não mexe no estoque desses itens */
    }
    base = { empresaId: e.empresa_id, filialId: e.filial_id, destinatarioId: e.fornecedor_id, xmlPath: e.xml_path, chave: e.chave_acesso, produtos }
  } else {
    const n = await db
      .prepare(
        `SELECT id, empresa_id, filial_id, destinatario_id, chave_acesso, xml_path, status, protocolo_autorizacao, tipo, finalidade, tipo_operacao
         FROM notas_fiscais WHERE id = ? AND tenant_id = ?`,
      )
      .bind(origemId, tenantId)
      .first<{
        empresa_id: string; filial_id: string | null; destinatario_id: string | null; chave_acesso: string | null; xml_path: string | null
        status: string; protocolo_autorizacao: string | null; tipo: string; finalidade: number | null; tipo_operacao: number | null
      }>()
    if (!n || n.tipo !== 'nfe') throw new NotaCicloError('NF-e de venda não encontrada.', 404)
    if (Number(n.finalidade ?? 1) !== 1 || Number(n.tipo_operacao ?? 1) !== 1) throw new NotaCicloError('Só uma NF-e de venda pode ser devolvida.')
    if (!n.protocolo_autorizacao || !['autorizada', 'emitida'].includes(n.status)) {
      throw new NotaCicloError('A NF-e de venda precisa estar autorizada (e não cancelada) para registrar a devolução.')
    }
    if (!n.destinatario_id) throw new NotaCicloError('A NF-e de venda não tem destinatário.')
    const { results } = await db
      .prepare('SELECT produto_id FROM nota_fiscal_itens WHERE nota_fiscal_id = ? ORDER BY created_at')
      .bind(origemId)
      .all<{ produto_id: string | null }>()
    // Mesma ordem do XML (prepareNfeEnvio numera os itens pela ordem de criação).
    const produtos = new Map((results ?? []).map((r, i) => [i + 1, r.produto_id] as [number, string | null]))
    base = { empresaId: n.empresa_id, filialId: n.filial_id, destinatarioId: n.destinatario_id, xmlPath: n.xml_path, chave: n.chave_acesso ?? '', produtos }
  }

  if (!chaveDfeFormatoValido(base.chave)) throw new NotaCicloError('A nota de origem não tem chave de acesso válida.')
  if (base.chave.slice(20, 22) !== '55') throw new NotaCicloError('Na devolução só pode ser referenciada uma NF-e (modelo 55).')
  const nfe = lerNfeOrigem(await lerXmlR2(env, base.xmlPath))
  if (nfe.chave && nfe.chave !== base.chave) throw new NotaCicloError('O XML guardado não corresponde à chave da nota de origem.', 409)
  nfe.chave = base.chave

  const empresa = await db
    .prepare('SELECT uf, crt FROM empresas WHERE id = ? AND tenant_id = ?')
    .bind(base.empresaId, tenantId)
    .first<{ uf: string | null; crt: string | null }>()
  const filial = base.filialId
    ? await db.prepare('SELECT uf FROM filiais WHERE id = ? AND tenant_id = ?').bind(base.filialId, tenantId).first<{ uf: string | null }>()
    : null
  const pessoa = await db
    .prepare('SELECT nome, uf, codigo_pais, ind_ie_dest FROM pessoas WHERE id = ? AND tenant_id = ?')
    .bind(base.destinatarioId, tenantId)
    .first<{ nome: string | null; uf: string | null; codigo_pais: string | null; ind_ie_dest: string | null }>()
  if (!pessoa) throw new NotaCicloError(tipo === 'compra' ? 'Fornecedor não encontrado.' : 'Cliente não encontrado.', 404)
  if (tipo === 'venda' && String(pessoa.ind_ie_dest ?? '') === '1') {
    throw new NotaCicloError('O cliente é contribuinte do ICMS (tem IE): a nota de devolução é emitida por ele e chega como entrada.')
  }

  return {
    tipo,
    origemId,
    nfe,
    empresaId: base.empresaId,
    filialId: base.filialId,
    destinatarioId: base.destinatarioId!,
    destinatarioNome: pessoa.nome,
    produtos: base.produtos,
    ufEmitente: filial?.uf || empresa?.uf || '',
    ufDestinatario: pessoa.uf ?? '',
    paisDestinatario: pessoa.codigo_pais || '1058',
    crt: String(empresa?.crt ?? '1'),
  }
}

/** Quantidade já devolvida por item da origem (devoluções não canceladas, inclusive rascunhos). */
async function jaDevolvido(env: Env, tenantId: string, origemId: string, ignorarNotaId?: string): Promise<Map<number, number>> {
  const { results } = await env.DB_SHARED
    .prepare(
      `SELECT ni.origem_n_item AS n, SUM(ni.quantidade) AS q
       FROM nota_fiscal_itens ni JOIN notas_fiscais nf ON nf.id = ni.nota_fiscal_id
       WHERE nf.tenant_id = ? AND nf.devolucao_origem_id = ? AND nf.finalidade = 4
         AND nf.status NOT IN ('cancelada', 'inutilizada') AND nf.id != ?
       GROUP BY ni.origem_n_item`,
    )
    .bind(tenantId, origemId, ignorarNotaId ?? '')
    .all<{ n: number; q: number }>()
  return new Map((results ?? []).map((r) => [Number(r.n), Number(r.q)]))
}

export type ItemSaldoDevolucao = {
  nItem: number
  descricao: string
  unidade: string
  quantidade: number
  valorUnitario: number
  jaDevolvido: number
  saldo: number
  cfopSugerido: string
  /** A origem tinha ICMS-ST (CFOP do emitente ou grupo de ICMS do XML). */
  comSt: boolean
  /** Compra: CFOP de devolução para cada finalidade da compra. */
  cfops?: Record<FinalidadeCompra, string>
  produtoId: string | null
}

/** CFOP sugerido do item (compra: pela finalidade informada ou a provável). */
function cfopDoItem(tipo: TipoDevolucao, it: ItemOrigem, idDest: ReturnType<typeof resolveIdDest>, crt: string, finalidade?: FinalidadeCompra) {
  return tipo === 'compra' ? cfopDevolucaoCompra(it, idDest, crt, finalidade ?? finalidadeProvavel(it.cfop)) : cfopDevolucaoVenda(it, idDest, crt)
}

/** Finalidade mais provável da compra inteira (a dos itens, se todos concordam; senão revenda). */
function finalidadeDaNota(itens: ItemOrigem[]): FinalidadeCompra {
  const f = new Set(itens.map((i) => finalidadeProvavel(i.cfop)))
  return f.size === 1 ? [...f][0]! : 'revenda'
}

/** Nota de origem com o saldo devolvível de cada item e as devoluções já feitas. */
export async function saldoDevolucao(env: Env, tenantId: string, tipo: TipoDevolucao, origemId: string) {
  const o = await carregarOrigem(env, tenantId, tipo, origemId)
  const ja = await jaDevolvido(env, tenantId, origemId)
  const idDest = resolveIdDest({ ufEmitente: o.ufEmitente, ufDestinatario: o.ufDestinatario, codigoPaisDestinatario: o.paisDestinatario })
  const itens: ItemSaldoDevolucao[] = o.nfe.itens.map((it) => {
    const usado = r2(ja.get(it.nItem) ?? 0)
    return {
      nItem: it.nItem,
      descricao: it.xProd,
      unidade: it.uCom,
      quantidade: it.qCom,
      valorUnitario: it.vUnCom,
      jaDevolvido: usado,
      saldo: Math.max(0, Math.round((it.qCom - usado) * 10000) / 10000),
      cfopSugerido: cfopDoItem(tipo, it, idDest, o.crt),
      comSt: origemComSt(it),
      ...(tipo === 'compra'
        ? { cfops: Object.fromEntries(FINALIDADES_COMPRA.map((f) => [f, cfopDevolucaoCompra(it, idDest, o.crt, f)])) as Record<FinalidadeCompra, string> }
        : {}),
      produtoId: o.produtos.get(it.nItem) ?? null,
    }
  })
  const { results: devolucoes } = await env.DB_SHARED
    .prepare(
      `SELECT id, numero, serie, status, valor_total, created_at FROM notas_fiscais
       WHERE tenant_id = ? AND devolucao_origem_id = ? AND finalidade = 4 ORDER BY created_at`,
    )
    .bind(tenantId, origemId)
    .all()
  const opcoesCfop: OpcaoCfop[] = opcoesCfopDevolucao(tipo, idDest, o.crt)
  return {
    tipo,
    origem: { chave: o.nfe.chave, numero: o.nfe.nNF, serie: o.nfe.serie, dataEmissao: o.nfe.dhEmi, destinatario: o.destinatarioNome },
    itens,
    opcoesCfop,
    ...(tipo === 'compra' ? { finalidadeSugerida: finalidadeDaNota(o.nfe.itens) } : {}),
    mei: o.crt === '4',
    devolucoes: devolucoes ?? [],
  }
}

export type ResumoDevolucoes = {
  devolucoes: {
    id: string
    numero: number | null
    serie: string | null
    status: string
    valor_total: number
    created_at: string
    data_autorizacao: string | null
    chave_acesso: string | null
    itens: number
  }[]
  itens: { nItem: number; descricao: string; unidade: string; quantidade: number; devolvido: number; emAndamento: number; saldo: number }[]
}

/**
 * Devoluções feitas a partir de uma nota (aba "Devoluções"): cada NF-e de devolução e o saldo por item.
 * Só lê o banco (não exige XML nem as condições de criar uma devolução nova).
 *   devolvido   = em devoluções autorizadas
 *   emAndamento = em devoluções ainda não autorizadas (rascunho / XML gerado), que já reservam o saldo
 */
export async function resumoDevolucoes(env: Env, tenantId: string, tipo: TipoDevolucao, origemId: string): Promise<ResumoDevolucoes> {
  const db = env.DB_SHARED
  let origem: { nItem: number; descricao: string; unidade: string; quantidade: number }[]
  if (tipo === 'compra') {
    const e = await db.prepare('SELECT itens_json FROM nf_entradas WHERE id = ? AND tenant_id = ?').bind(origemId, tenantId).first<{ itens_json: string | null }>()
    if (!e) throw new NotaCicloError('Nota de entrada não encontrada.', 404)
    let lista: { nItem?: number; descricao?: string; unidade?: string; quantidade?: number }[] = []
    try {
      lista = JSON.parse(e.itens_json ?? '[]')
    } catch {
      lista = []
    }
    origem = lista.map((it, i) => ({ nItem: Number(it.nItem) || i + 1, descricao: String(it.descricao ?? ''), unidade: String(it.unidade ?? 'UN'), quantidade: Number(it.quantidade) || 0 }))
  } else {
    const n = await db.prepare("SELECT id FROM notas_fiscais WHERE id = ? AND tenant_id = ? AND tipo = 'nfe'").bind(origemId, tenantId).first()
    if (!n) throw new NotaCicloError('NF-e de venda não encontrada.', 404)
    const { results } = await db
      .prepare('SELECT descricao, unidade, quantidade FROM nota_fiscal_itens WHERE nota_fiscal_id = ? ORDER BY created_at')
      .bind(origemId)
      .all<{ descricao: string; unidade: string | null; quantidade: number }>()
    origem = (results ?? []).map((r, i) => ({ nItem: i + 1, descricao: r.descricao, unidade: r.unidade || 'UN', quantidade: Number(r.quantidade) || 0 }))
  }

  const { results: somas } = await db
    .prepare(
      `SELECT ni.origem_n_item AS n,
              SUM(CASE WHEN nf.status IN ('autorizada', 'emitida') THEN ni.quantidade ELSE 0 END) AS devolvido,
              SUM(CASE WHEN nf.status IN ('autorizada', 'emitida') THEN 0 ELSE ni.quantidade END) AS andamento
       FROM nota_fiscal_itens ni JOIN notas_fiscais nf ON nf.id = ni.nota_fiscal_id
       WHERE nf.tenant_id = ? AND nf.devolucao_origem_id = ? AND nf.finalidade = 4 AND nf.status NOT IN ('cancelada', 'inutilizada')
       GROUP BY ni.origem_n_item`,
    )
    .bind(tenantId, origemId)
    .all<{ n: number; devolvido: number; andamento: number }>()
  const por = new Map((somas ?? []).map((r) => [Number(r.n), r]))
  const q4 = (n: number) => Math.round(n * 10000) / 10000

  const { results: devolucoes } = await db
    .prepare(
      `SELECT nf.id, nf.numero, nf.serie, nf.status, nf.valor_total, nf.created_at, nf.data_autorizacao, nf.chave_acesso,
              (SELECT COUNT(*) FROM nota_fiscal_itens ni WHERE ni.nota_fiscal_id = nf.id) AS itens
       FROM notas_fiscais nf
       WHERE nf.tenant_id = ? AND nf.devolucao_origem_id = ? AND nf.finalidade = 4
       ORDER BY nf.created_at`,
    )
    .bind(tenantId, origemId)
    .all<ResumoDevolucoes['devolucoes'][number]>()

  return {
    devolucoes: devolucoes ?? [],
    itens: origem.map((o) => {
      const r = por.get(o.nItem)
      const devolvido = q4(Number(r?.devolvido ?? 0))
      const emAndamento = q4(Number(r?.andamento ?? 0))
      return { ...o, devolvido, emAndamento, saldo: Math.max(0, q4(o.quantidade - devolvido - emAndamento)) }
    }),
  }
}

export type PedidoDevolucao = {
  tipo: TipoDevolucao
  origemId: string
  itens: { nItem: number; quantidade: number; cfop?: string }[]
  /** Compra: para que a empresa comprou (define o CFOP dos itens sem CFOP informado). */
  finalidade?: FinalidadeCompra | null
  motivo?: string | null
}

/** Cria a NF-e de devolução em rascunho (segue o ciclo normal: gerar XML → transmitir). */
export async function criarNotaDevolucao(env: Env, tenantId: string, userId: string | null, p: PedidoDevolucao): Promise<{ id: string; numero: number }> {
  const db = env.DB_SHARED
  const o = await carregarOrigem(env, tenantId, p.tipo, p.origemId)
  const ja = await jaDevolvido(env, tenantId, p.origemId)
  const idDest = resolveIdDest({ ufEmitente: o.ufEmitente, ufDestinatario: o.ufDestinatario, codigoPaisDestinatario: o.paisDestinatario })
  const tipoOperacao = p.tipo === 'compra' ? 1 : 0

  const opcoes = opcoesCfopDevolucao(p.tipo, idDest, o.crt)
  const pedidos = p.itens.filter((i) => i.quantidade > 0)
  if (!pedidos.length) throw new NotaCicloError('Informe a quantidade de pelo menos um item a devolver.')
  const vistos = new Set<number>()
  const itens: (ItemDevolvido & { produto_id: string | null })[] = []
  for (const pedido of pedidos) {
    if (vistos.has(pedido.nItem)) throw new NotaCicloError(`Item ${pedido.nItem} informado mais de uma vez.`)
    vistos.add(pedido.nItem)
    const it = o.nfe.itens.find((x) => x.nItem === pedido.nItem)
    if (!it) throw new NotaCicloError(`Item ${pedido.nItem} não existe na nota de origem.`)
    const saldo = Math.round((it.qCom - (ja.get(it.nItem) ?? 0)) * 10000) / 10000
    if (pedido.quantidade > saldo + 1e-9) {
      throw new NotaCicloError(`Item ${it.nItem} (${it.xProd}): só restam ${saldo} ${it.uCom} para devolver.`)
    }
    const sugerido = cfopDoItem(p.tipo, it, idDest, o.crt, p.finalidade ?? undefined)
    const cfop = (pedido.cfop ?? '').replace(/\D/g, '').slice(0, 4) || sugerido
    const comSt = origemComSt(it)
    const doItem = opcoesDoItem(opcoes, comSt)
    if (!doItem.some((x) => x.cfop === cfop)) {
      const motivo = !opcoes.some((x) => x.cfop === cfop)
        ? 'não serve para esta devolução'
        : comSt
          ? 'é de operação sem ST, mas a compra deste item teve ICMS-ST'
          : 'é de operação com ST, mas a compra deste item não teve ICMS-ST'
      throw new NotaCicloError(`Item ${it.nItem}: CFOP ${cfop} ${motivo}. Use um destes: ${doItem.map((x) => x.cfop).join(', ')}.`)
    }
    itens.push({ ...itemDevolvido(it, pedido.quantidade, { crt: o.crt, cfop, tipoOperacao }), produto_id: o.produtos.get(it.nItem) ?? null })
  }

  const em = await db
    .prepare('SELECT nfe_serie, nfe_ambiente FROM empresas WHERE id = ? AND tenant_id = ?')
    .bind(o.empresaId, tenantId)
    .first<{ nfe_serie: string | null; nfe_ambiente: number | null }>()
  const reserva = await db
    .prepare(
      `UPDATE empresas SET nfe_proximo_numero = COALESCE(NULLIF(nfe_proximo_numero, 0), 1) + 1
       WHERE id = ? AND tenant_id = ? RETURNING (nfe_proximo_numero - 1) AS num`,
    )
    .bind(o.empresaId, tenantId)
    .first<{ num: number }>()
  if (!reserva?.num || reserva.num < 1) throw new NotaCicloError('Não foi possível reservar o número da NF-e na empresa.', 409)

  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const valorProdutos = r2(itens.reduce((s, i) => s + i.quantidade * i.valor_unitario, 0))
  const valorTotal = valorNotaDevolucao(itens)
  const observacoes = [textoReferencia(o.nfe), (p.motivo ?? '').trim() && `Motivo: ${(p.motivo ?? '').trim()}`].filter(Boolean).join(' ')

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO notas_fiscais
          (id, tenant_id, empresa_id, filial_id, tipo, numero, serie, destinatario_id, natureza_operacao, observacoes,
           valor_produtos, valor_desconto, valor_total, status, ambiente, modelo, forma_pagamento, mod_frete, valor_troco,
           ind_pres, ind_final, finalidade, tipo_operacao, chave_referenciada, devolucao_origem_tipo, devolucao_origem_id,
           created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, 'nfe', ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, 55, '90', 9, 0, ?, ?, 4, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id, tenantId, o.empresaId, o.filialId, reserva.num, em?.nfe_serie || '1', o.destinatarioId, naturezaDevolucao(p.tipo), observacoes,
        valorProdutos, 0, valorTotal, em?.nfe_ambiente ?? 2,
        // compra: envio ao fornecedor (9, não presencial); venda: cliente devolve no estabelecimento (1).
        p.tipo === 'venda' ? 1 : 9, p.tipo === 'venda' ? 1 : null, tipoOperacao, o.nfe.chave, p.tipo, p.origemId,
        now, now, userId, userId,
      ),
  ]
  // created_at crescente: o XML numera os itens nessa ordem.
  itens.forEach((it, i) => {
    const criado = new Date(Date.parse(now) + i).toISOString()
    stmts.push(
      db
        .prepare(
          `INSERT INTO nota_fiscal_itens
            (id, nota_fiscal_id, tenant_id, produto_id, descricao, quantidade, valor_unitario, desconto, valor_total, cfop, ncm, cest, unidade, origem,
             icms_cst, icms_csosn, icms_modalidade_bc, icms_base_calculo, icms_aliquota, icms_valor,
             icms_st_modalidade_bc, icms_st_mva, icms_st_base_calculo, icms_st_aliquota, icms_st_valor,
             pis_cst, cofins_cst, origem_n_item, devolucao_percentual, ipi_devolvido_valor, created_at, updated_at, created_by, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), id, tenantId, it.produto_id, it.descricao, it.quantidade, it.valor_unitario, it.desconto, it.valor_total,
          it.cfop, it.ncm, it.cest, it.unidade, it.origem,
          it.icms_cst, it.icms_csosn, it.icms_modalidade_bc, it.icms_base_calculo, it.icms_aliquota, it.icms_valor,
          it.icms_st_modalidade_bc, it.icms_st_mva, it.icms_st_base_calculo, it.icms_st_aliquota, it.icms_st_valor,
          it.pis_cst, it.cofins_cst, it.origem_n_item, it.devolucao_percentual, it.ipi_devolvido_valor, criado, criado, userId, userId,
        ),
    )
  })
  // O desconto fica nos itens (vDesc de cada um): a nota não tem desconto global.
  await db.batch(stmts)
  return { id, numero: reserva.num }
}

// ─── Depois da autorização ────────────────────────────────────────────────────

type Ajuste = { tabela: 'contas_pagar' | 'contas_receber'; id: string; valor: number; status: string }

export type EfeitosDevolucao = {
  itensBaixados: number
  parcelasCriadas: number
  /** Quanto foi abatido dos títulos em aberto da nota de origem. */
  abatido: number
  /** Crédito a receber do fornecedor (compra) ou reembolso a pagar ao cliente (venda). */
  credito: number
}

/** Estoque e títulos da devolução autorizada; marca a nota como emitida. */
export async function aplicarEfeitosDevolucao(db: D1Database, p: { tenantId: string; notaId: string; userId: string | null }): Promise<EfeitosDevolucao> {
  const { tenantId, notaId, userId } = p
  const now = new Date().toISOString()
  const nota = await db
    .prepare(
      `SELECT id, empresa_id, filial_id, destinatario_id, valor_total, numero, devolucao_origem_tipo, devolucao_origem_id
       FROM notas_fiscais WHERE id = ? AND tenant_id = ?`,
    )
    .bind(notaId, tenantId)
    .first<{
      empresa_id: string | null; filial_id: string | null; destinatario_id: string | null; valor_total: number; numero: number | null
      devolucao_origem_tipo: string | null; devolucao_origem_id: string | null
    }>()
  if (!nota) throw new NotaCicloError('Nota fiscal não encontrada.', 404)
  const compra = nota.devolucao_origem_tipo === 'compra'
  const num = String(nota.numero ?? 0).padStart(6, '0')
  const rotulo = compra ? `Devolução de compra NF-e ${num}` : `Devolução de venda NF-e ${num}`

  const { results: itens } = await db
    .prepare('SELECT produto_id, quantidade, descricao FROM nota_fiscal_itens WHERE nota_fiscal_id = ? AND produto_id IS NOT NULL')
    .bind(notaId)
    .all<{ produto_id: string; quantidade: number; descricao: string }>()

  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE notas_fiscais SET status = 'emitida', updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?").bind(now, userId, notaId, tenantId),
  ]
  for (const it of itens ?? []) stmts.push(...movimentoEstoque(db, { tenantId, empresaId: nota.empresa_id, produtoId: it.produto_id, quantidade: it.quantidade, saida: compra, motivo: `${rotulo} — ${it.descricao}`.slice(0, 200), referenciaId: notaId, userId, now }))

  // Abate os títulos em aberto da origem (do último vencimento para o primeiro).
  const tabela = compra ? 'contas_pagar' : 'contas_receber'
  const filtro = compra ? 'nf_entrada_id = ?' : 'nota_fiscal_id = ?'
  const { results: titulos } = await db
    .prepare(
      `SELECT id, valor, COALESCE(valor_pago, 0) AS pago, status FROM ${tabela}
       WHERE tenant_id = ? AND ${filtro} AND status IN ('pendente', 'parcialmente_pago') ORDER BY vencimento DESC`,
    )
    .bind(tenantId, nota.devolucao_origem_id)
    .all<{ id: string; valor: number; pago: number; status: string }>()
  let restante = r2(Number(nota.valor_total) || 0)
  const ajustes: Ajuste[] = []
  for (const t of titulos ?? []) {
    if (restante <= 0) break
    const abate = r2(Math.min(restante, t.valor - t.pago))
    if (abate <= 0) continue
    const novoValor = r2(t.valor - abate)
    const novoStatus = novoValor <= t.pago + 0.001 ? (t.pago > 0 ? 'pago' : 'cancelado') : t.status
    stmts.push(
      db
        .prepare(`UPDATE ${tabela} SET valor = ?, status = ?, observacoes = TRIM(COALESCE(observacoes, '') || ' ' || ?), updated_at = ? WHERE id = ? AND tenant_id = ?`)
        .bind(novoValor, novoStatus, `[Abatido R$ ${abate.toFixed(2)} pela ${rotulo}]`, now, t.id, tenantId),
    )
    ajustes.push({ tabela, id: t.id, valor: t.valor, status: t.status })
    restante = r2(restante - abate)
  }
  const abatido = r2((Number(nota.valor_total) || 0) - restante)

  // O que sobrar: crédito com o fornecedor (receber) ou reembolso ao cliente (pagar).
  let parcelasCriadas = 0
  if (restante > 0.004 && nota.destinatario_id) {
    const venc = somarDias(hojeBrasilia(), compra ? 30 : 7)
    if (compra) {
      stmts.push(
        db
          .prepare(
            `INSERT INTO contas_receber
              (id, tenant_id, empresa_id, pessoa_id, descricao, valor, vencimento, status, categoria, nota_fiscal_id, parcela, total_parcelas,
               created_at, updated_at, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', 'Devolução de compra', ?, 1, 1, ?, ?, ?, ?)`,
          )
          .bind(crypto.randomUUID(), tenantId, nota.empresa_id, nota.destinatario_id, `Crédito da ${rotulo}`, restante, venc, notaId, now, now, userId, userId),
      )
    } else {
      stmts.push(
        db
          .prepare(
            `INSERT INTO contas_pagar
              (id, tenant_id, empresa_id, filial_id, pessoa_id, descricao, valor, vencimento, status, categoria, nota_fiscal_id,
               created_at, updated_at, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pendente', 'Devolução de venda', ?, ?, ?, ?, ?)`,
          )
          .bind(crypto.randomUUID(), tenantId, nota.empresa_id, nota.filial_id, nota.destinatario_id, `Reembolso da ${rotulo}`, restante, venc, notaId, now, now, userId, userId),
      )
    }
    parcelasCriadas = 1
  }
  stmts.push(db.prepare('UPDATE notas_fiscais SET devolucao_ajustes_json = ? WHERE id = ? AND tenant_id = ?').bind(JSON.stringify(ajustes), notaId, tenantId))

  await db.batch(stmts)
  return { itensBaixados: (itens ?? []).length, parcelasCriadas, abatido, credito: parcelasCriadas ? restante : 0 }
}

function movimentoEstoque(
  db: D1Database,
  m: { tenantId: string; empresaId: string | null; produtoId: string; quantidade: number; saida: boolean; motivo: string; referenciaId: string; userId: string | null; now: string },
): D1PreparedStatement[] {
  const delta = m.saida ? -m.quantidade : m.quantidade
  return [
    db
      .prepare(
        `INSERT INTO movimentacoes_estoque
          (id, tenant_id, empresa_id, tipo, produto_id, quantidade, location, motivo, referencia_id, usuario_id, created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), m.tenantId, m.empresaId, m.saida ? 'saida' : 'entrada', m.produtoId, m.quantidade, LOCAL, m.motivo, m.referenciaId, m.userId, m.now, m.now, m.userId, m.userId),
    db
      .prepare(
        `INSERT INTO estoque (id, tenant_id, produto_id, location, quantidade, updated_at, created_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, produto_id, location) DO UPDATE SET quantidade = quantidade + ?, updated_at = ?, updated_by = ?`,
      )
      .bind(crypto.randomUUID(), m.tenantId, m.produtoId, LOCAL, delta, m.now, m.now, m.userId, m.userId, delta, m.now, m.userId),
  ]
}

// ─── Cancelamento da devolução no Fisco ───────────────────────────────────────

/**
 * Desfaz o estoque e os abatimentos de uma devolução cancelada (idempotente). O crédito/reembolso
 * criado por ela é cancelado junto com os demais títulos da nota (estornarFaturamentoNota).
 */
export async function estornarDevolucao(db: D1Database, p: { tenantId: string; notaId: string; userId: string | null }): Promise<{ movimentos: number; ajustes: number }> {
  const { tenantId, notaId, userId } = p
  const now = new Date().toISOString()
  const nota = await db
    .prepare('SELECT empresa_id, devolucao_ajustes_json FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(notaId, tenantId)
    .first<{ empresa_id: string | null; devolucao_ajustes_json: string | null }>()
  if (!nota) return { movimentos: 0, ajustes: 0 }

  const stmts: D1PreparedStatement[] = []
  const jaEstornado = await db
    .prepare(`SELECT 1 AS x FROM movimentacoes_estoque WHERE tenant_id = ? AND referencia_id = ? AND motivo LIKE 'Estorno cancelamento devolução%' LIMIT 1`)
    .bind(tenantId, notaId)
    .first()
  let movimentos = 0
  if (!jaEstornado) {
    const { results } = await db
      .prepare(`SELECT produto_id, quantidade, tipo FROM movimentacoes_estoque WHERE tenant_id = ? AND referencia_id = ? AND motivo LIKE 'Devolução de %'`)
      .bind(tenantId, notaId)
      .all<{ produto_id: string; quantidade: number; tipo: string }>()
    for (const m of results ?? []) {
      stmts.push(
        ...movimentoEstoque(db, {
          tenantId, empresaId: nota.empresa_id, produtoId: m.produto_id, quantidade: m.quantidade, saida: m.tipo === 'entrada',
          motivo: 'Estorno cancelamento devolução NF-e', referenciaId: notaId, userId, now,
        }),
      )
      movimentos++
    }
  }

  let ajustes: Ajuste[] = []
  try {
    ajustes = JSON.parse(nota.devolucao_ajustes_json ?? '[]') as Ajuste[]
  } catch {
    ajustes = []
  }
  for (const a of ajustes) {
    if (a.tabela !== 'contas_pagar' && a.tabela !== 'contas_receber') continue
    stmts.push(
      db
        .prepare(
          `UPDATE ${a.tabela} SET valor = ?,
             status = CASE WHEN COALESCE(valor_pago, 0) >= ? - 0.001 THEN 'pago' WHEN COALESCE(valor_pago, 0) > 0 THEN 'parcialmente_pago' ELSE 'pendente' END,
             observacoes = TRIM(COALESCE(observacoes, '') || ' [Abatimento desfeito: devolução cancelada]'), updated_at = ?
           WHERE id = ? AND tenant_id = ?`,
        )
        .bind(a.valor, a.valor, now, a.id, tenantId),
    )
  }
  stmts.push(db.prepare('UPDATE notas_fiscais SET devolucao_ajustes_json = NULL WHERE id = ? AND tenant_id = ?').bind(notaId, tenantId))
  // Reembolso ao cliente (contas a pagar) criado pela devolução de venda.
  stmts.push(
    db
      .prepare(
        `UPDATE contas_pagar SET status = 'cancelado', observacoes = TRIM(COALESCE(observacoes, '') || ' [Devolução cancelada]'), updated_at = ?, updated_by = ?
         WHERE tenant_id = ? AND nota_fiscal_id = ? AND status = 'pendente' AND COALESCE(valor_pago, 0) = 0`,
      )
      .bind(now, userId, tenantId, notaId),
  )
  await db.batch(stmts)
  return { movimentos, ajustes: ajustes.length }
}
