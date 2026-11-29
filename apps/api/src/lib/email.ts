/**
 * Envio de e-mail transacional via Cloudflare Email Service (`env.EMAIL.send`).
 * Sem API key de terceiro: o remetente precisa estar no domínio onboardado
 * (Compute → Email Service → Email Sending → Onboard Domain).
 */

import { resolvePlanForTenant } from './planLimits'

export type EmailAddress = { email: string; name?: string }

/** Anexo do Cloudflare Email Service: conteúdo em base64; mensagem total ≤ 5 MiB. */
export type EmailAttachment = {
  content: string
  filename: string
  type: string
  disposition: 'attachment' | 'inline'
}

export type SendEmailBinding = {
  send(message: {
    to: string | EmailAddress | Array<string | EmailAddress>
    from: string | EmailAddress
    replyTo?: string | EmailAddress
    subject: string
    html?: string
    text?: string
    attachments?: EmailAttachment[]
  }): Promise<{ messageId: string }>
}

export interface EmailEnv {
  EMAIL?: SendEmailBinding
  EMAIL_FROM?: string
  FRONTEND_URL?: string
  SUPPORT_DESK_URL?: string
}

const DEFAULT_FROM: EmailAddress = { name: 'SISCR', email: 'noreply@siscr.com.br' }

export function hasEmailBinding<T extends { EMAIL?: SendEmailBinding }>(
  env: T,
): env is T & { EMAIL: SendEmailBinding } {
  return typeof env.EMAIL?.send === 'function'
}

function parseFrom(raw?: string): EmailAddress {
  if (!raw?.trim()) return DEFAULT_FROM
  const named = raw.match(/^\s*(.+?)\s*<([^>]+)>\s*$/)
  if (named) {
    return { name: named[1]!.replace(/^["']|["']$/g, '').trim(), email: named[2]!.trim() }
  }
  return { email: raw.trim() }
}

function currentYm(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

export class EmailQuotaExceededError extends Error {
  readonly code = 'EMAIL_QUOTA_EXCEEDED'
  constructor(
    readonly used: number,
    readonly limit: number,
  ) {
    super(`Cota mensal de e-mails atingida (${used}/${limit}).`)
    this.name = 'EmailQuotaExceededError'
  }
}

export async function getEmailUsoMes(db: D1Database, tenantId: string, ym = currentYm()): Promise<number> {
  const row = await db
    .prepare('SELECT qtd FROM email_envio_uso WHERE tenant_id = ? AND ym = ?')
    .bind(tenantId, ym)
    .first<{ qtd: number }>()
  return row?.qtd ?? 0
}

async function incrementEmailUsoMes(db: D1Database, tenantId: string, n = 1): Promise<void> {
  const ym = currentYm()
  await db
    .prepare(
      `INSERT INTO email_envio_uso (tenant_id, ym, qtd, updated_at)
       VALUES (?, ?, ?, datetime('now'))
       ON CONFLICT(tenant_id, ym) DO UPDATE SET
         qtd = qtd + excluded.qtd,
         updated_at = datetime('now')`,
    )
    .bind(tenantId, ym, n)
    .run()
}

/** Teto anti-abuso. Não usar em verificação de e-mail nem reset de senha. */
export async function assertEmailQuotaAvailable(db: D1Database, tenantId: string, n = 1): Promise<void> {
  const plan = await resolvePlanForTenant(db, tenantId)
  const limit = Math.max(0, plan.max_emails_mes)
  const used = await getEmailUsoMes(db, tenantId)
  if (used + n > limit) {
    throw new EmailQuotaExceededError(used, limit)
  }
}

function htmlToText(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim()
}

async function sendEmail(
  env: EmailEnv,
  to: string | string[],
  subject: string,
  html: string,
  opts?: { fromName?: string; replyTo?: string; attachments?: EmailAttachment[] },
): Promise<void> {
  if (!hasEmailBinding(env)) {
    throw new Error('Binding EMAIL ausente. Configure [[send_email]] no wrangler.toml.')
  }
  const from = parseFrom(env.EMAIL_FROM)
  // O endereço continua o do domínio onboardado; só o nome exibido muda (ex.: razão social).
  if (opts?.fromName?.trim()) from.name = opts.fromName.trim().replace(/[\r\n"<>]/g, '').slice(0, 80)
  try {
    await env.EMAIL.send({
      from,
      to,
      subject,
      html,
      text: htmlToText(html),
      ...(opts?.replyTo ? { replyTo: opts.replyTo } : {}),
      ...(opts?.attachments?.length ? { attachments: opts.attachments } : {}),
    })
  } catch (err) {
    const code = err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : ''
    console.error('[Email] Falha ao enviar:', code || err)
    throw err
  }
}

// ─── Templates ────────────────────────────────────────────────

function baseTemplate(title: string, content: string, opts?: { header?: string; footer?: string }): string {
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>${title}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f1f5f9; margin: 0; padding: 32px 16px; }
    .card { background: #ffffff; border-radius: 12px; max-width: 520px; margin: 0 auto; padding: 40px 36px; box-shadow: 0 1px 4px rgba(0,0,0,.08); }
    .logo { font-size: 22px; font-weight: 700; color: #0f172a; margin-bottom: 28px; }
    .logo span { color: #6366f1; }
    h1 { font-size: 20px; font-weight: 600; color: #0f172a; margin: 0 0 12px; }
    p { font-size: 15px; color: #475569; line-height: 1.6; margin: 0 0 20px; }
    .btn { display: inline-block; background: #6366f1; color: #ffffff !important; text-decoration: none; padding: 12px 28px; border-radius: 8px; font-weight: 600; font-size: 15px; margin: 8px 0 24px; }
    .muted { font-size: 13px; color: #94a3b8; }
    .divider { border: none; border-top: 1px solid #e2e8f0; margin: 28px 0; }
  </style>
</head>
<body>
  <div class="card">
    <div class="logo">${opts?.header ?? 'SISC<span>R</span>'}</div>
    ${content}
    <hr class="divider"/>
    <p class="muted">${opts?.footer ?? 'Este e-mail foi enviado automaticamente. Não responda a esta mensagem.'}</p>
  </div>
</body>
</html>`
}

// ─── Verificação de e-mail ─────────────────────────────────────

export async function sendEmailVerification(
  env: EmailEnv,
  to: string,
  nome: string,
  token: string,
): Promise<void> {
  const link = `${env.FRONTEND_URL}/verify-email?token=${token}`
  const html = baseTemplate('Confirme seu e-mail — SISCR', `
    <h1>Confirme seu e-mail</h1>
    <p>Olá, <strong>${nome}</strong>!</p>
    <p>Clique no botão abaixo para confirmar seu endereço de e-mail e continuar com o cadastro:</p>
    <a href="${link}" class="btn">Confirmar e-mail</a>
    <p>O link expira em <strong>24 horas</strong>.</p>
    <p class="muted">Se você não solicitou este cadastro, ignore este e-mail.</p>
  `)
  await sendEmail(env, to, 'Confirme seu e-mail — SISCR', html)
}

// ─── Boas-vindas (pós-pagamento) ───────────────────────────────

export async function sendWelcomeEmail(
  env: EmailEnv & { DB_SHARED?: D1Database },
  to: string,
  nome: string,
  tenantSlug: string,
  plan: string,
  tenantId?: string,
): Promise<void> {
  const link = `${env.FRONTEND_URL}/login`
  const planLabel: Record<string, string> = {
    free: 'Free',
    basico: 'Básico',
    pro: 'Pro',
    enterprise: 'Enterprise',
  }
  const html = baseTemplate('Bem-vindo ao SISCR!', `
    <h1>Conta criada com sucesso! 🎉</h1>
    <p>Olá, <strong>${nome}</strong>!</p>
    <p>Sua conta no SISCR foi criada no plano <strong>${planLabel[plan] ?? plan}</strong>. Seu identificador de empresa é <strong>${tenantSlug}</strong>.</p>
    <a href="${link}" class="btn">Acessar o SISCR</a>
    <p>Se tiver qualquer dúvida, responda este e-mail que nossa equipe te ajuda.</p>
  `)
  await sendEmail(env, to, 'Bem-vindo ao SISCR!', html)
  if (tenantId && env.DB_SHARED) {
    try {
      await incrementEmailUsoMes(env.DB_SHARED, tenantId, 1)
    } catch (err) {
      console.error('[email] Falha ao registrar uso de e-mail:', err)
    }
  }
}

// ─── Recuperação de senha ──────────────────────────────────────

export async function sendPasswordResetEmail(
  env: EmailEnv,
  to: string,
  nome: string,
  userId: string,
  token: string,
): Promise<void> {
  const link = `${env.FRONTEND_URL}/reset-password/${userId}/${token}`
  const html = baseTemplate('Redefinição de senha — SISCR', `
    <h1>Redefinir senha</h1>
    <p>Olá, <strong>${nome}</strong>!</p>
    <p>Recebemos uma solicitação para redefinir a senha da sua conta. Clique no botão abaixo:</p>
    <a href="${link}" class="btn">Redefinir senha</a>
    <p>O link expira em <strong>1 hora</strong>.</p>
    <p class="muted">Se você não solicitou a redefinição, ignore este e-mail. Sua senha permanece a mesma.</p>
  `)
  await sendEmail(env, to, 'Redefinição de senha — SISCR', html)
}

export async function sendSupportTicketEmail(
  env: EmailEnv & { DB_SHARED?: D1Database },
  to: string[],
  data: {
    subject: string
    ticketId: string
    tenantNome: string
    tenantSlug: string
    userNome: string
    userEmail: string
    tenantId?: string
  },
): Promise<void> {
  if (to.length === 0) return
  const n = to.length
  if (data.tenantId && env.DB_SHARED) {
    try {
      await assertEmailQuotaAvailable(env.DB_SHARED, data.tenantId, n)
    } catch (err) {
      console.warn('[email] Cota de e-mail atingida; chamado criado sem notificar mesa:', err)
      return
    }
  }
  const link = `${env.SUPPORT_DESK_URL ?? 'https://suporte-staging.siscr.com.br'}/tickets/${data.ticketId}`
  const html = baseTemplate('Novo chamado SISCR', `
    <h1>Novo chamado de suporte</h1>
    <p><strong>${escapeHtml(data.subject)}</strong></p>
    <p>Cliente: <strong>${escapeHtml(data.tenantNome)}</strong> (@${escapeHtml(data.tenantSlug)})</p>
    <p>Usuário: ${escapeHtml(data.userNome)} (${escapeHtml(data.userEmail)})</p>
    <a href="${link}" class="btn">Abrir no painel</a>
  `)
  await sendEmail(env, to, `[SISCR] ${data.subject}`, html)
  if (data.tenantId && env.DB_SHARED) {
    try {
      await incrementEmailUsoMes(env.DB_SHARED, data.tenantId, n)
    } catch (err) {
      console.error('[email] Falha ao registrar uso de e-mail (ticket):', err)
    }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

// ─── Utilitários (nota fiscal / cobrança) ──────────────────────

const EMAIL_RE = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/

export function isValidEmail(v: string): boolean {
  return EMAIL_RE.test(v.trim())
}

/** Separa "a@x.com; b@y.com, c@z.com" em endereços válidos, sem duplicar. */
export function parseEmailList(raw: string | null | undefined): string[] {
  const out: string[] = []
  for (const part of String(raw ?? '').split(/[;,\s]+/)) {
    const e = part.trim().toLowerCase()
    if (e && isValidEmail(e) && !out.includes(e)) out.push(e)
  }
  return out
}

export function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function brl(v: number): string {
  return (Number.isFinite(v) ? v : 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function dataBr(iso: string | null | undefined): string {
  const m = String(iso ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso ?? '')
}

// ─── Nota fiscal ao tomador/destinatário ───────────────────────

export async function sendNotaFiscalEmail(
  env: EmailEnv & { DB_SHARED?: D1Database },
  to: string[],
  data: {
    tenantId: string
    tipo: 'nfe' | 'nfse'
    numero: string
    serie: string
    chaveAcesso: string | null
    valorTotal: number
    dataEmissao: string | null
    emitenteNome: string
    emitenteEmail?: string | null
    destinatarioNome?: string | null
    attachments: EmailAttachment[]
  },
): Promise<void> {
  if (to.length === 0) throw new Error('Nenhum destinatário de e-mail válido.')
  if (env.DB_SHARED) await assertEmailQuotaAvailable(env.DB_SHARED, data.tenantId, to.length)

  const rotulo = data.tipo === 'nfse' ? 'NFS-e' : 'NF-e'
  const subject = `${rotulo} nº ${data.numero} — ${data.emitenteNome}`
  const html = baseTemplate(
    subject,
    `
    <h1>${rotulo} nº ${escapeHtml(data.numero)}</h1>
    <p>Olá${data.destinatarioNome ? `, <strong>${escapeHtml(data.destinatarioNome)}</strong>` : ''}!</p>
    <p><strong>${escapeHtml(data.emitenteNome)}</strong> emitiu a ${rotulo} abaixo para você.
      O XML e a representação para impressão seguem em anexo.</p>
    <p>
      Número/série: <strong>${escapeHtml(data.numero)} / ${escapeHtml(data.serie)}</strong><br/>
      ${data.dataEmissao ? `Emissão: <strong>${escapeHtml(dataBr(data.dataEmissao))}</strong><br/>` : ''}
      Valor: <strong>${escapeHtml(brl(data.valorTotal))}</strong><br/>
      ${data.chaveAcesso ? `Chave de acesso: <span style="font-family:monospace;font-size:13px">${escapeHtml(data.chaveAcesso)}</span>` : ''}
    </p>
    <p class="muted">Guarde o XML: ele é o documento fiscal com validade jurídica.</p>
  `,
    {
      header: escapeHtml(data.emitenteNome),
      footer: data.emitenteEmail
        ? `Dúvidas sobre este documento? Responda este e-mail para falar com ${escapeHtml(data.emitenteNome)}.`
        : 'Este e-mail foi enviado automaticamente pelo SISCR em nome do emitente.',
    },
  )
  await sendEmail(env, to, subject, html, {
    fromName: data.emitenteNome,
    replyTo: data.emitenteEmail && isValidEmail(data.emitenteEmail) ? data.emitenteEmail : undefined,
    attachments: data.attachments,
  })
  if (env.DB_SHARED) {
    try {
      await incrementEmailUsoMes(env.DB_SHARED, data.tenantId, to.length)
    } catch (err) {
      console.error('[email] Falha ao registrar uso de e-mail (nota fiscal):', err)
    }
  }
}

// ─── Régua de cobrança ─────────────────────────────────────────

/** Substitui {cliente}, {descricao}, {vencimento}, {valor}, {empresa} (valores escapados). */
export function renderCobrancaTemplate(
  template: string,
  vars: { cliente: string; descricao: string; vencimento: string; valor: number; empresa: string },
): string {
  const map: Record<string, string> = {
    cliente: vars.cliente,
    descricao: vars.descricao,
    vencimento: dataBr(vars.vencimento),
    valor: brl(vars.valor),
    empresa: vars.empresa,
  }
  return escapeHtml(template)
    .replace(/\{(cliente|descricao|vencimento|valor|empresa)\}/g, (_, k: string) => escapeHtml(map[k] ?? ''))
    .replace(/\r?\n/g, '<br/>')
}

export async function sendCobrancaEmail(
  env: EmailEnv & { DB_SHARED?: D1Database },
  to: string[],
  data: {
    tenantId: string
    empresaNome: string
    empresaEmail?: string | null
    subject: string
    mensagemHtml: string
  },
): Promise<void> {
  if (to.length === 0) throw new Error('Nenhum destinatário de e-mail válido.')
  if (env.DB_SHARED) await assertEmailQuotaAvailable(env.DB_SHARED, data.tenantId, to.length)
  const html = baseTemplate(data.subject, `<p>${data.mensagemHtml}</p>`, {
    header: escapeHtml(data.empresaNome),
    footer: data.empresaEmail
      ? `Já pagou? Desconsidere esta mensagem. Dúvidas: responda este e-mail.`
      : 'Já pagou? Desconsidere esta mensagem.',
  })
  await sendEmail(env, to, data.subject, html, {
    fromName: data.empresaNome,
    replyTo: data.empresaEmail && isValidEmail(data.empresaEmail) ? data.empresaEmail : undefined,
  })
  if (env.DB_SHARED) {
    try {
      await incrementEmailUsoMes(env.DB_SHARED, data.tenantId, to.length)
    } catch (err) {
      console.error('[email] Falha ao registrar uso de e-mail (cobrança):', err)
    }
  }
}
