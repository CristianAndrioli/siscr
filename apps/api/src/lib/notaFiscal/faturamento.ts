/**
 * Faturamento no ERP de uma nota autorizada: status `emitida`, saídas de estoque (NF-e),
 * parcelas em Contas a Receber e lançamento contábil.
 *
 * Chamado pelo "Faturar no ERP" manual e, automaticamente, logo após a autorização no Fisco —
 * assim nenhuma nota fica autorizada sem financeiro.
 */

import type { Env } from '../../index'
import { lcNFeSaida } from '../contabilidade/lancamentosAutomaticos'
import { hojeBrasilia, somarDias } from '../dataLocal'
import { NotaCicloError } from './ciclo'
import { aplicarEfeitosDevolucao } from './devolucao'
import { marcarOriginalSubstituida, transferirFinanceiroSubstituicao, type TransferenciaSubstituicao } from './substituicaoNfse'

export type CondicaoPagamento = {
  parcelas?: number
  /** Vencimento da 1ª parcela (AAAA-MM-DD). Padrão: hoje + intervalo. */
  vencimento?: string
  intervalo_dias?: number
}

export type FaturamentoResult = {
  itensBaixados: number
  parcelasCriadas: number
  /** Só na devolução: quanto foi abatido dos títulos da origem e o crédito/reembolso que sobrou. */
  devolucao?: { abatido: number; credito: number }
  /** Só na NFS-e substituta: títulos que vieram da NFS-e substituída. */
  substituicao?: TransferenciaSubstituicao
}

export async function faturarNotaNoErp(
  env: Env,
  p: { tenantId: string; notaId: string; userId: string | null; condicao?: CondicaoPagamento | null },
): Promise<FaturamentoResult> {
  const db = env.DB_SHARED
  const { tenantId, notaId: id, userId: uid } = p
  const cond = p.condicao ?? {}
  const now = new Date().toISOString()

  const nota = await db
    .prepare(
      `SELECT id, tipo, status, empresa_id, destinatario_id,
              valor_total, natureza_operacao, descricao_servico, numero,
              protocolo_autorizacao, finalidade, substitui_nota_id
       FROM notas_fiscais WHERE id = ? AND tenant_id = ?`,
    )
    .bind(id, tenantId)
    .first<{
      id: string
      tipo: string
      status: string
      empresa_id: string | null
      destinatario_id: string | null
      valor_total: number
      natureza_operacao: string | null
      descricao_servico: string | null
      numero: number | null
      protocolo_autorizacao: string | null
      finalidade: number | null
      substitui_nota_id: string | null
    }>()

  if (!nota) throw new NotaCicloError('Nota fiscal não encontrada.', 404)
  if (nota.status === 'emitida') throw new NotaCicloError('Nota já foi faturada.', 400, 'NOTA_JA_FATURADA')
  if (nota.status === 'cancelada') throw new NotaCicloError('Não é possível faturar uma nota cancelada.')
  if (nota.tipo === 'nfe' && !nota.protocolo_autorizacao) {
    throw new NotaCicloError(
      'Para NF-e, autorize na SEFAZ antes de faturar no ERP. Ordem: Gerar XML → Validar → Transmitir à SEFAZ.',
      400,
      'NFE_REQUIRES_SEFAZ',
    )
  }
  if (nota.tipo === 'nfse' && !nota.protocolo_autorizacao) {
    throw new NotaCicloError(
      'Para NFS-e, autorize no Emissor Nacional antes de faturar no ERP. Ordem: Gerar → Transmitir.',
      400,
      'NFSE_REQUIRES_EMISSOR_NACIONAL',
    )
  }

  // NFS-e substituta: a original vira substituída e os títulos dela passam para a substituta.
  if (nota.tipo === 'nfse' && nota.substitui_nota_id) {
    await marcarOriginalSubstituida(db, tenantId, id)
    const t = await transferirFinanceiroSubstituicao(db, { tenantId, substitutaId: id, userId: uid })
    if (t) return { itensBaixados: 0, parcelasCriadas: 0, substituicao: t }
  }

  // Devolução: estoque no sentido da devolução e abatimento dos títulos da nota de origem (sem venda nova).
  if (Number(nota.finalidade ?? 1) === 4) {
    const r = await aplicarEfeitosDevolucao(db, { tenantId, notaId: id, userId: uid })
    return { itensBaixados: r.itensBaixados, parcelasCriadas: r.parcelasCriadas, devolucao: { abatido: r.abatido, credito: r.credito } }
  }

  const { results: itens } = await db
    .prepare('SELECT produto_id, quantidade, descricao FROM nota_fiscal_itens WHERE nota_fiscal_id = ? AND produto_id IS NOT NULL')
    .bind(id)
    .all<{ produto_id: string; quantidade: number; descricao: string }>()

  const stmts: D1PreparedStatement[] = [
    db
      .prepare('UPDATE notas_fiscais SET status = ?, updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?')
      .bind('emitida', now, uid, id, tenantId),
  ]

  // Baixa de estoque apenas para NF-e com produtos vinculados
  const itensNfe = nota.tipo === 'nfe' ? itens ?? [] : []
  for (const item of itensNfe) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO movimentacoes_estoque
             (id, tenant_id, empresa_id, tipo, produto_id, quantidade, motivo, referencia_id, created_at, updated_at, created_by, updated_by)
           SELECT ?, ?, empresa_id, 'saida', ?, ?, ?, ?, ?, ?, ?, ?
           FROM notas_fiscais WHERE id = ?`,
        )
        .bind(
          crypto.randomUUID(), tenantId,
          item.produto_id, item.quantidade,
          `Faturamento NF-e — ${item.descricao}`,
          id, now, now, uid, uid, id,
        ),
    )
  }

  // Parcelas em Contas a Receber (se houver destinatário e valor)
  let parcelasCriadas = 0
  const valorTotal = Number(nota.valor_total ?? 0)
  if (nota.destinatario_id && valorTotal > 0) {
    const totalParcelas = Math.max(1, Math.min(Math.floor(Number(cond.parcelas) || 1), 36))
    const intervaloDias = Math.max(1, Math.floor(Number(cond.intervalo_dias) || 30))
    const primeiroVenc =
      cond.vencimento && /^\d{4}-\d{2}-\d{2}$/.test(cond.vencimento)
        ? cond.vencimento
        : somarDias(hojeBrasilia(), intervaloDias)

    const numeroFormatado = nota.numero ? String(nota.numero).padStart(6, '0') : 'S/N'
    const descricaoBase =
      nota.tipo === 'nfse'
        ? `NFS-e ${numeroFormatado} — ${nota.descricao_servico ?? 'Serviço prestado'}`
        : `NF-e ${numeroFormatado} — ${nota.natureza_operacao ?? 'Venda de mercadorias'}`

    // distribui o resto da divisão na última parcela
    const valorParcela = Math.floor((valorTotal / totalParcelas) * 100) / 100
    const valorUltima = Math.round((valorTotal - valorParcela * (totalParcelas - 1)) * 100) / 100
    const [baseYear, baseMonth, baseDay] = primeiroVenc.split('-').map(Number) as [number, number, number]

    for (let parc = 1; parc <= totalParcelas; parc++) {
      const venc = new Date(Date.UTC(baseYear, baseMonth - 1, baseDay + (parc - 1) * intervaloDias))
        .toISOString()
        .slice(0, 10)
      const valor = parc === totalParcelas ? valorUltima : valorParcela
      const descricao = totalParcelas > 1 ? `${descricaoBase} (${parc}/${totalParcelas})` : descricaoBase
      stmts.push(
        db
          .prepare(
            `INSERT OR IGNORE INTO contas_receber
               (id, tenant_id, empresa_id, pessoa_id, descricao, valor, vencimento,
                status, categoria, nota_fiscal_id, parcela, total_parcelas,
                created_at, updated_at, created_by, updated_by)
             VALUES (?, ?, ?, ?, ?, ?, ?, 'pendente', 'Faturamento', ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            crypto.randomUUID(), tenantId, nota.empresa_id ?? null,
            nota.destinatario_id, descricao, valor, venc,
            id, parc, totalParcelas,
            now, now, uid, uid,
          ),
      )
    }
    parcelasCriadas = totalParcelas
  }

  await db.batch(stmts)

  try {
    // ICMS-ST retido (Simples substituto): está no total cobrado do cliente, mas vai para o passivo.
    const st = nota.tipo === 'nfe'
      ? await db
          .prepare('SELECT COALESCE(SUM(COALESCE(icms_st_valor, 0) + COALESCE(icms_st_fcp_valor, 0)), 0) AS v FROM nota_fiscal_itens WHERE nota_fiscal_id = ?')
          .bind(id)
          .first<{ v: number }>()
      : null
    await lcNFeSaida(db, {
      tenantId,
      empresaId: nota.empresa_id ?? null,
      nfeId: id,
      dataEmissao: hojeBrasilia(),
      valorTotal,
      tipo: nota.tipo as 'nfe' | 'nfse',
      valorSt: Number(st?.v ?? 0),
    })
  } catch (e) {
    console.warn('[contabilidade] Falha ao gerar lançamento automático (NF-e saída):', e)
  }

  return { itensBaixados: itensNfe.length, parcelasCriadas }
}

/**
 * Fatura logo após a autorização. Nunca derruba a autorização: se falhar, devolve o erro
 * para a tela oferecer o "Faturar no ERP" manual.
 */
export async function faturarAposAutorizacao(
  env: Env,
  p: { tenantId: string; notaId: string; userId: string | null; condicao?: CondicaoPagamento | null },
): Promise<{ ok: true; resultado: FaturamentoResult } | { ok: false; erro: string }> {
  try {
    return { ok: true, resultado: await faturarNotaNoErp(env, p) }
  } catch (e) {
    if (e instanceof NotaCicloError && e.code === 'NOTA_JA_FATURADA') {
      return { ok: true, resultado: { itensBaixados: 0, parcelasCriadas: 0 } }
    }
    const msg = e instanceof Error ? e.message : String(e)
    console.warn('[faturamento] Falha ao faturar após autorização:', msg)
    return { ok: false, erro: msg }
  }
}
