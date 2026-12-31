/**
 * Substituição de NFS-e no ERP: cria a NFS-e substituta (rascunho com o grupo subst), marca a original
 * como substituída quando a substituta é autorizada e passa o financeiro da original para ela.
 */
import type { Env } from '../../index'
import { chaveNfseFormatoValido, normalizarChave } from '../documento'
import { opSimpNacFromRegime, type OpSimpNac } from '../nfse/buildDpsXml'
import {
  camposTravados,
  errosMotivoSubstituicao,
  lerNfseOriginal,
  MOTIVOS_SUBSTITUICAO,
  type CampoTravado,
  type NfseOriginal,
} from '../nfse/substituicao'
import { appendNotaEventoLog } from '../notaEventoLog'
import { estornarFaturamentoNota, NotaCicloError } from './ciclo'

const ROTA_NFSE = '/faturamento/nfse'
const r2 = (n: number) => Math.round(n * 100) / 100
const num6 = (n: unknown) => String(Math.max(0, Number(n) || 0)).padStart(6, '0')

type NotaRow = Record<string, unknown> & {
  id: string
  tipo: string
  status: string
  numero: number | null
  empresa_id: string
  protocolo_autorizacao: string | null
  chave_acesso: string | null
  xml_path: string | null
  valor_total: number
  substituida_por_id: string | null
}

async function carregarOriginal(env: Env, tenantId: string, notaId: string): Promise<{ nota: NotaRow; original: NfseOriginal; opAtual: OpSimpNac }> {
  const db = env.DB_SHARED
  const nota = await db.prepare('SELECT * FROM notas_fiscais WHERE id = ? AND tenant_id = ?').bind(notaId, tenantId).first<NotaRow>()
  if (!nota) throw new NotaCicloError('Nota fiscal não encontrada.', 404)
  if (nota.tipo !== 'nfse') throw new NotaCicloError('Substituição é só para NFS-e (na NF-e, use carta de correção ou cancelamento).')
  if (nota.substituida_por_id) throw new NotaCicloError('Esta NFS-e já foi substituída.')
  if (nota.status === 'cancelada') throw new NotaCicloError('NFS-e cancelada não pode ser substituída (E0046).')
  if (!nota.protocolo_autorizacao || !['autorizada', 'emitida'].includes(nota.status)) {
    throw new NotaCicloError('Só uma NFS-e autorizada pode ser substituída.')
  }
  const chave = normalizarChave(nota.chave_acesso)
  if (!chaveNfseFormatoValido(chave)) throw new NotaCicloError('A NFS-e não tem chave de acesso do Sistema Nacional.')
  if (!nota.xml_path || !env.R2_STORAGE) throw new NotaCicloError('XML da NFS-e autorizada não disponível.', 404)
  const obj = await env.R2_STORAGE.get(nota.xml_path)
  if (!obj) throw new NotaCicloError('XML da NFS-e autorizada não encontrado.', 404)
  const original = lerNfseOriginal(await obj.text())
  const empresa = await db
    .prepare('SELECT regime_tributario, crt FROM empresas WHERE id = ? AND tenant_id = ?')
    .bind(nota.empresa_id, tenantId)
    .first<{ regime_tributario: string | null; crt: string | null }>()
  return { nota, original: { ...original, chave }, opAtual: opSimpNacFromRegime(empresa?.regime_tributario, empresa?.crt) }
}

async function substitutaEmAndamento(db: D1Database, tenantId: string, notaId: string) {
  return db
    .prepare(
      `SELECT id, numero FROM notas_fiscais WHERE tenant_id = ? AND substitui_nota_id = ?
       AND status IN ('rascunho', 'pendente_emissao') ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(tenantId, notaId)
    .first<{ id: string; numero: number | null }>()
}

export type InfoSubstituicao = {
  motivos: typeof MOTIVOS_SUBSTITUICAO
  travados: CampoTravado[]
  opSimpNacOriginal: OpSimpNac
  opSimpNacAtual: OpSimpNac
  original: {
    numero: string
    chave: string
    competencia: string
    valor: number
    tomadorDoc: string
    descricao: string
    codigoServico: string
    nbs: string
    aliquotaIss: number | null
    issRetido: boolean
    itens: number
  }
  substitutaEmAndamento: { id: string; numero: number | null } | null
}

/** O que o modal de substituição precisa: dados da original, motivos e campos travados. */
export async function infoSubstituicao(env: Env, tenantId: string, notaId: string): Promise<InfoSubstituicao> {
  const { nota, original, opAtual } = await carregarOriginal(env, tenantId, notaId)
  const itens = await env.DB_SHARED.prepare('SELECT COUNT(*) AS n FROM nota_fiscal_itens WHERE nota_fiscal_id = ?').bind(notaId).first<{ n: number }>()
  return {
    motivos: MOTIVOS_SUBSTITUICAO,
    travados: camposTravados(original.opSimpNac, opAtual),
    opSimpNacOriginal: original.opSimpNac,
    opSimpNacAtual: opAtual,
    original: {
      numero: original.nNFSe || String(nota.numero ?? ''),
      chave: original.chave,
      competencia: original.dCompet,
      valor: original.vServ || Number(nota.valor_total) || 0,
      tomadorDoc: original.tomadorDoc,
      descricao: original.xDescServ || String(nota.descricao_servico ?? ''),
      codigoServico: original.cTribNac,
      nbs: original.nbs,
      aliquotaIss: original.pAliq ?? (nota.aliquota_iss == null ? null : Number(nota.aliquota_iss)),
      issRetido: original.issRetido,
      itens: Number(itens?.n ?? 0),
    },
    substitutaEmAndamento: await substitutaEmAndamento(env.DB_SHARED, tenantId, notaId),
  }
}

export type PedidoSubstituicao = {
  cMotivo: string
  xMotivo?: string | null
  descricaoServico?: string | null
  codigoServico?: string | null
  nbs?: string | null
  aliquotaIss?: number | null
  issRetido?: boolean | null
  valor?: number | null
}

/**
 * Cria a NFS-e substituta em rascunho: copia a original (tomador, itens, serviço), aplica só o que pode
 * mudar e guarda a competência, a chave substituída e o motivo para a DPS.
 */
export async function criarSubstituta(env: Env, tenantId: string, userId: string | null, notaId: string, p: PedidoSubstituicao): Promise<{ id: string; numero: number }> {
  const db = env.DB_SHARED
  const { nota, original, opAtual } = await carregarOriginal(env, tenantId, notaId)
  const erros = errosMotivoSubstituicao(p.cMotivo, p.xMotivo)
  if (erros.length) throw new NotaCicloError(erros.join(' '))
  const andamento = await substitutaEmAndamento(db, tenantId, notaId)
  if (andamento) {
    throw new NotaCicloError(`Já existe uma NFS-e substituta em andamento (nº ${andamento.numero ?? '—'}). Transmita ou exclua aquela antes.`, 409, 'SUBSTITUTA_EM_ANDAMENTO')
  }

  const travados = camposTravados(original.opSimpNac, opAtual)
  const valorOriginal = r2(Number(nota.valor_total) || original.vServ)
  const valor = p.valor == null ? valorOriginal : r2(p.valor)
  if (valor !== valorOriginal && travados.includes('valor')) {
    throw new NotaCicloError('No Simples Nacional a substituta não pode mudar o valor do serviço (E0063). Para outro valor, cancele e emita uma nova NFS-e.')
  }
  if (!(valor > 0)) throw new NotaCicloError('Valor do serviço deve ser maior que zero.')
  const codigoOriginal = String(nota.codigo_servico ?? '') || original.cTribNac
  const codigo = (p.codigoServico ?? '').replace(/\D/g, '') || codigoOriginal
  if (codigo.replace(/\D/g, '') !== codigoOriginal.replace(/\D/g, '') && travados.includes('codigoServico')) {
    throw new NotaCicloError('Não optante pelo Simples: a substituta não pode mudar o código de tributação nacional (E0059).')
  }

  const { results: itens } = await db
    .prepare('SELECT * FROM nota_fiscal_itens WHERE nota_fiscal_id = ? ORDER BY created_at')
    .bind(notaId)
    .all<Record<string, unknown>>()
  if (valor !== valorOriginal && (itens ?? []).length > 1) {
    throw new NotaCicloError('Para mudar o valor, a NFS-e original precisa ter um item só. Cancele e emita uma nova NFS-e.')
  }

  const ultima = await db
    .prepare("SELECT numero FROM notas_fiscais WHERE tenant_id = ? AND tipo = 'nfse' ORDER BY created_at DESC LIMIT 1")
    .bind(tenantId)
    .first<{ numero: number | null }>()
  const numero = Number(ultima?.numero ?? 0) + 1
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const aliquota = p.aliquotaIss ?? (nota.aliquota_iss == null ? null : Number(nota.aliquota_iss))
  const descricao = (p.descricaoServico ?? '').trim() || String(nota.descricao_servico ?? '') || original.xDescServ
  const issRetido = p.issRetido == null ? (nota.iss_retido == null ? null : Number(nota.iss_retido)) : p.issRetido ? 1 : 0
  const nbs = (p.nbs ?? '').replace(/\D/g, '') || (nota.nbs == null ? null : String(nota.nbs))
  const motivo = MOTIVOS_SUBSTITUICAO.find((m) => m.codigo === p.cMotivo)!.descricao
  const obsOriginal = String(nota.observacoes ?? '').trim()
  const observacoes = [obsOriginal, `Substitui a NFS-e nº ${original.nNFSe || num6(nota.numero)} (${motivo}).`].filter(Boolean).join(' ')

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO notas_fiscais
          (id, tenant_id, empresa_id, filial_id, pedido_id, tipo, numero, serie, destinatario_id, natureza_operacao,
           descricao_servico, aliquota_iss, valor_iss, codigo_servico, observacoes, valor_produtos, valor_desconto, valor_total,
           status, ambiente, modelo, nbs, iss_retido, competencia, substitui_nota_id, chave_substituida, subst_motivo, subst_xmotivo,
           created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, 'nfse', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id, tenantId, nota.empresa_id, nota.filial_id ?? null, nota.pedido_id ?? null, numero, nota.serie ?? '1', nota.destinatario_id ?? null,
        nota.natureza_operacao ?? null, descricao, aliquota, aliquota ? r2((valor * aliquota) / 100) : null, codigo || null, observacoes,
        valor === valorOriginal ? Number(nota.valor_produtos ?? valor) : valor, valor === valorOriginal ? Number(nota.valor_desconto ?? 0) : 0, valor,
        nota.ambiente ?? 2, nota.modelo ?? null, nbs, issRetido, original.dCompet || null, notaId, original.chave, p.cMotivo,
        (p.xMotivo ?? '').replace(/\s+/g, ' ').trim() || null, now, now, userId, userId,
      ),
  ]
  ;(itens ?? []).forEach((it, i) => {
    const criado = new Date(Date.parse(now) + i).toISOString()
    const unico = valor !== valorOriginal
    stmts.push(
      db
        .prepare(
          `INSERT INTO nota_fiscal_itens (id, nota_fiscal_id, tenant_id, produto_id, servico_id, descricao, quantidade, valor_unitario, desconto, valor_total, cfop, ncm, unidade, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), id, tenantId, it.produto_id ?? null, it.servico_id ?? null, it.descricao ?? descricao,
          unico ? 1 : it.quantidade, unico ? valor : it.valor_unitario, unico ? 0 : (it.desconto ?? 0), unico ? valor : it.valor_total,
          it.cfop ?? null, it.ncm ?? null, it.unidade ?? 'UN', criado,
        ),
    )
  })
  await db.batch(stmts)
  await appendNotaEventoLog(db, {
    tenantId,
    notaId,
    routePrefix: ROTA_NFSE,
    friendlyMessage: `NFS-e substituta criada (nº ${numero}, motivo ${p.cMotivo}).`,
    context: 'Substituição de NFS-e',
  }).catch(() => {})
  return { id, numero }
}

/**
 * Substituta autorizada: a Sefin cancela a original por substituição. No ERP, a original passa a
 * cancelada com o vínculo para a substituta (idempotente).
 */
export async function marcarOriginalSubstituida(db: D1Database, tenantId: string, substitutaId: string): Promise<string | null> {
  const s = await db
    .prepare('SELECT substitui_nota_id, numero, protocolo_autorizacao, subst_motivo FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(substitutaId, tenantId)
    .first<{ substitui_nota_id: string | null; numero: number | null; protocolo_autorizacao: string | null; subst_motivo: string | null }>()
  if (!s?.substitui_nota_id || !s.protocolo_autorizacao) return null
  const now = new Date().toISOString()
  const r = await db
    .prepare(
      `UPDATE notas_fiscais SET status = 'cancelada', substituida_por_id = ?,
         data_cancelamento = COALESCE(data_cancelamento, ?),
         motivo_cancelamento = COALESCE(motivo_cancelamento, ?), updated_at = ?
       WHERE id = ? AND tenant_id = ? AND substituida_por_id IS NULL`,
    )
    .bind(substitutaId, now, `Substituída pela NFS-e nº ${s.numero ?? '—'} (motivo ${s.subst_motivo ?? '99'})`, now, s.substitui_nota_id, tenantId)
    .run()
  if (Number(r.meta?.changes ?? 0) > 0) {
    await appendNotaEventoLog(db, {
      tenantId,
      notaId: s.substitui_nota_id,
      routePrefix: ROTA_NFSE,
      friendlyMessage: `NFS-e cancelada por substituição: a NFS-e nº ${s.numero ?? '—'} foi autorizada no lugar dela.`,
      context: 'Substituição de NFS-e',
    }).catch(() => {})
  }
  return s.substitui_nota_id
}

export type TransferenciaSubstituicao = { titulosTransferidos: number; aviso?: string }

/**
 * Financeiro da substituição, chamado no faturamento da substituta:
 *  - original sem títulos → null (a substituta fatura normalmente);
 *  - mesmo valor → os títulos (e os lançamentos) passam para a substituta, sem gerar parcelas novas;
 *  - valor diferente e nada recebido → estorna a original e devolve null (fatura normal);
 *  - valor diferente com recebimento → transfere e avisa para ajustar os títulos.
 */
export async function transferirFinanceiroSubstituicao(
  db: D1Database,
  p: { tenantId: string; substitutaId: string; userId: string | null },
): Promise<TransferenciaSubstituicao | null> {
  const { tenantId, substitutaId, userId } = p
  const s = await db
    .prepare('SELECT substitui_nota_id, numero, valor_total FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(substitutaId, tenantId)
    .first<{ substitui_nota_id: string | null; numero: number | null; valor_total: number }>()
  if (!s?.substitui_nota_id) return null
  const o = await db
    .prepare('SELECT numero, valor_total FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(s.substitui_nota_id, tenantId)
    .first<{ numero: number | null; valor_total: number }>()
  if (!o) return null
  const { results: titulos } = await db
    .prepare("SELECT id, COALESCE(valor_pago, 0) AS pago, status FROM contas_receber WHERE tenant_id = ? AND nota_fiscal_id = ? AND status != 'cancelado'")
    .bind(tenantId, s.substitui_nota_id)
    .all<{ id: string; pago: number; status: string }>()
  if (!(titulos ?? []).length) return null

  const mesmoValor = Math.abs(r2(Number(s.valor_total) || 0) - r2(Number(o.valor_total) || 0)) < 0.005
  const recebido = (titulos ?? []).some((t) => t.pago > 0 || t.status === 'pago' || t.status === 'parcialmente_pago')
  if (!mesmoValor && !recebido) {
    await estornarFaturamentoNota(db, { tenantId, notaId: s.substitui_nota_id, tipo: 'nfse', userId, motivo: `Substituída pela NFS-e nº ${s.numero ?? '—'}` })
    return null
  }
  const now = new Date().toISOString()
  const nota = `[Transferido da NFS-e nº ${num6(o.numero)} para a substituta nº ${num6(s.numero)}]`
  await db.batch([
    db
      .prepare(
        `UPDATE contas_receber SET nota_fiscal_id = ?, observacoes = TRIM(COALESCE(observacoes, '') || ' ' || ?), updated_at = ?, updated_by = ?
         WHERE tenant_id = ? AND nota_fiscal_id = ? AND status != 'cancelado'`,
      )
      .bind(substitutaId, nota, now, userId, tenantId, s.substitui_nota_id),
    db
      .prepare("UPDATE lancamentos_contabeis SET origem_id = ? WHERE tenant_id = ? AND origem_id = ? AND status = 'ativo'")
      .bind(substitutaId, tenantId, s.substitui_nota_id),
    db
      .prepare("UPDATE notas_fiscais SET status = 'emitida', updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?")
      .bind(now, userId, substitutaId, tenantId),
  ])
  return {
    titulosTransferidos: (titulos ?? []).length,
    ...(mesmoValor ? {} : { aviso: 'O valor mudou e a NFS-e original já tinha recebimento: ajuste os títulos transferidos no financeiro.' }),
  }
}
