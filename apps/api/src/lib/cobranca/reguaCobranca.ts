/**
 * Execução da régua de cobrança (canal e-mail).
 *
 * 1. Cron diário: `agendarEnviosRegua` cria uma linha em `regua_cobranca_envios` para cada
 *    (título em aberto × etapa) cuja data (vencimento + offset_dias) caiu na janela dos
 *    últimos 3 dias — tolera cron perdido sem reenviar (índice único conta × etapa).
 * 2. Cada envio pendente vira uma mensagem na fila; `processarEnvioRegua` envia o e-mail.
 *
 * Régua aplicada ao título: a do próprio título (`contas_receber.regua_id`) ou, se vazia,
 * a régua padrão ativa do tenant. SMS e WhatsApp ainda não têm provedor: não são agendados.
 */

import type { Env } from '../../index'
import {
  EmailQuotaExceededError,
  parseEmailList,
  renderCobrancaTemplate,
  sendCobrancaEmail,
} from '../email'

export const QUEUE_TASK_REGUA = 'regua_cobranca_envio'

const TEMPLATE_PADRAO =
  'Olá {cliente},\n\nEste é um lembrete sobre o título "{descricao}", no valor de {valor}, com vencimento em {vencimento}.\n\nAtenciosamente,\n{empresa}'

/** Data de hoje no fuso de Brasília (AAAA-MM-DD). */
export function hojeBrasilia(d = new Date()): string {
  return d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' }).slice(0, 10)
}

export async function agendarEnviosRegua(db: D1Database, hoje: string): Promise<number> {
  const now = new Date().toISOString()
  const r = await db
    .prepare(
      `INSERT OR IGNORE INTO regua_cobranca_envios
         (id, tenant_id, conta_receber_id, regua_id, etapa_id, canal, data_prevista, status, created_at, updated_at)
       SELECT lower(hex(randomblob(16))), cr.tenant_id, cr.id, r.id, e.id, e.canal,
              date(cr.vencimento, printf('%+d days', e.offset_dias)), 'pendente', ?, ?
       FROM contas_receber cr
       JOIN tenants t ON t.id = cr.tenant_id AND t.status = 'active'
       JOIN regua_cobranca r
         ON r.tenant_id = cr.tenant_id AND r.ativo = 1
        AND r.id = COALESCE(
              cr.regua_id,
              (SELECT d.id FROM regua_cobranca d
               WHERE d.tenant_id = cr.tenant_id AND d.eh_padrao = 1 AND d.ativo = 1 LIMIT 1))
       JOIN regua_cobranca_etapa e ON e.regua_id = r.id AND e.canal = 'email'
       WHERE cr.status IN ('pendente', 'parcialmente_pago')
         AND date(cr.vencimento, printf('%+d days', e.offset_dias)) BETWEEN date(?, '-2 days') AND ?`,
    )
    .bind(now, now, hoje, hoje)
    .run()
  return Number(r.meta?.changes ?? 0)
}

/** Envios ainda pendentes dentro da janela (inclui os que falharam por erro transitório). */
export async function listarEnviosPendentes(db: D1Database, hoje: string, limit = 2000): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT id FROM regua_cobranca_envios
       WHERE status = 'pendente' AND data_prevista BETWEEN date(?, '-2 days') AND ?
       ORDER BY data_prevista, created_at
       LIMIT ?`,
    )
    .bind(hoje, hoje, limit)
    .all<{ id: string }>()
  return (results ?? []).map((r) => r.id)
}

export async function enfileirarEnviosRegua(queue: Queue, ids: string[]): Promise<void> {
  for (let i = 0; i < ids.length; i += 100) {
    await queue.sendBatch(ids.slice(i, i + 100).map((envioId) => ({ body: { type: QUEUE_TASK_REGUA, envioId } })))
  }
}

type EnvioRow = {
  id: string
  tenant_id: string
  status: string
  data_prevista: string
  offset_dias: number
  mensagem_template: string | null
  cr_status: string
  descricao: string
  valor: number
  valor_pago: number | null
  vencimento: string
  cliente_nome: string | null
  cliente_email: string | null
  razao_social: string | null
  nome_fantasia: string | null
  empresa_email: string | null
}

async function finalizar(db: D1Database, id: string, status: string, extra: { erro?: string; destinatario?: string } = {}) {
  const now = new Date().toISOString()
  await db
    .prepare(
      `UPDATE regua_cobranca_envios
       SET status = ?, erro = ?, destinatario = COALESCE(?, destinatario),
           enviado_em = CASE WHEN ? = 'enviado' THEN ? ELSE enviado_em END, updated_at = ?
       WHERE id = ?`,
    )
    .bind(status, extra.erro ?? null, extra.destinatario ?? null, status, now, now, id)
    .run()
}

/**
 * Envia um item da régua. Idempotente: só quem "reserva" a linha (pendente → enviando) envia.
 * Erro transitório devolve a linha para `pendente` e relança (a fila tenta de novo).
 */
export async function processarEnvioRegua(env: Env, envioId: string): Promise<void> {
  const db = env.DB_SHARED
  const claim = await db
    .prepare(`UPDATE regua_cobranca_envios SET status = 'enviando', updated_at = ? WHERE id = ? AND status = 'pendente'`)
    .bind(new Date().toISOString(), envioId)
    .run()
  if (Number(claim.meta?.changes ?? 0) === 0) return

  const row = await db
    .prepare(
      `SELECT x.id, x.tenant_id, x.status, x.data_prevista,
              e.offset_dias, e.mensagem_template,
              cr.status AS cr_status, cr.descricao, cr.valor, cr.valor_pago, cr.vencimento,
              p.nome AS cliente_nome, p.email AS cliente_email,
              emp.razao_social, emp.nome_fantasia, emp.email AS empresa_email
       FROM regua_cobranca_envios x
       JOIN contas_receber cr ON cr.id = x.conta_receber_id AND cr.tenant_id = x.tenant_id
       JOIN regua_cobranca_etapa e ON e.id = x.etapa_id
       LEFT JOIN pessoas p ON p.id = cr.pessoa_id AND p.tenant_id = cr.tenant_id
       LEFT JOIN empresas emp ON emp.id = cr.empresa_id AND emp.tenant_id = cr.tenant_id
       WHERE x.id = ?`,
    )
    .bind(envioId)
    .first<EnvioRow>()
  if (!row) {
    await finalizar(db, envioId, 'ignorado', { erro: 'Título ou etapa removidos.' })
    return
  }
  if (row.cr_status !== 'pendente' && row.cr_status !== 'parcialmente_pago') {
    await finalizar(db, envioId, 'ignorado', { erro: `Título não está mais em aberto (${row.cr_status}).` })
    return
  }
  const para = parseEmailList(row.cliente_email).slice(0, 3)
  if (para.length === 0) {
    await finalizar(db, envioId, 'ignorado', { erro: 'Cliente sem e-mail válido no cadastro.' })
    return
  }

  const empresa = (row.nome_fantasia || row.razao_social || 'Financeiro').trim()
  const emAberto = Math.max(0, Number(row.valor) - Number(row.valor_pago ?? 0))
  const template = row.mensagem_template?.trim() || TEMPLATE_PADRAO
  const mensagemHtml = renderCobrancaTemplate(template, {
    cliente: row.cliente_nome || 'cliente',
    descricao: row.descricao,
    vencimento: row.vencimento,
    valor: emAberto,
    empresa,
  })
  const venc = row.vencimento.split('-').reverse().join('/')
  const subject =
    row.offset_dias < 0
      ? `Lembrete: título vence em ${venc} — ${empresa}`
      : row.offset_dias === 0
        ? `Seu título vence hoje (${venc}) — ${empresa}`
        : `Título em atraso desde ${venc} — ${empresa}`

  try {
    await sendCobrancaEmail(env, para, {
      tenantId: row.tenant_id,
      empresaNome: empresa,
      empresaEmail: row.empresa_email,
      subject,
      mensagemHtml,
    })
    await finalizar(db, envioId, 'enviado', { destinatario: para.join(', ') })
  } catch (e) {
    if (e instanceof EmailQuotaExceededError) {
      await finalizar(db, envioId, 'ignorado', { erro: e.message })
      return
    }
    const msg = e instanceof Error ? e.message : String(e)
    await db
      .prepare(`UPDATE regua_cobranca_envios SET status = 'pendente', erro = ?, updated_at = ? WHERE id = ?`)
      .bind(msg.slice(0, 500), new Date().toISOString(), envioId)
      .run()
    throw e
  }
}
