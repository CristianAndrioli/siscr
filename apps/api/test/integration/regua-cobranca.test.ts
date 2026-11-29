/**
 * Régua de cobrança de ponta a ponta: cron (scheduled) agenda as etapas do dia e o
 * consumidor da fila (queue handler do Worker) envia o e-mail pelo binding EMAIL falso.
 */
import {
  createExecutionContext,
  createMessageBatch,
  createScheduledController,
  getQueueResult,
  waitOnExecutionContext,
} from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import worker from '../../src/index'
import { hojeBrasilia } from '../../src/lib/cobranca/reguaCobranca'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
const hoje = hojeBrasilia()

beforeEach(async () => {
  t = await seedTenant()
  const regua = await t.api('POST', '/api/tenant/financeiro/reguas-cobranca', {
    nome: 'Padrão',
    perfil: 'geral',
    ativo: true,
    ehPadrao: true,
    etapas: [
      { ordem: 1, offsetDias: 0, canal: 'email', mensagemTemplate: 'Olá {cliente}, o título {descricao} de {valor} vence hoje.' },
      { ordem: 2, offsetDias: 0, canal: 'whatsapp', mensagemTemplate: 'sem provedor ainda' },
    ],
  })
  expect(regua.status, JSON.stringify(regua.body)).toBe(201)
})

async function criarTitulo(opts: { email?: string | null; vencimento?: string } = {}): Promise<string> {
  const pessoaId = await t.criarPessoa({ email: opts.email === undefined ? 'cliente@cliente.test' : opts.email })
  const r = await t.api('POST', '/api/tenant/financeiro/receber', {
    pessoaId,
    descricao: 'Mensalidade dezembro',
    valor: 350,
    vencimento: opts.vencimento ?? hoje,
    empresaId: t.empresaId,
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  return r.body.id
}

/** Roda o cron diário real (06:00 UTC) do Worker. */
async function rodarCron() {
  const ctx = createExecutionContext()
  await worker.scheduled(createScheduledController({ cron: '0 6 * * *', scheduledTime: Date.now() }) as unknown as ScheduledEvent, t.env, ctx)
  await waitOnExecutionContext(ctx)
}

async function envios(contaId: string) {
  const { results } = await t.env.DB_SHARED
    .prepare('SELECT id, canal, status, destinatario, erro FROM regua_cobranca_envios WHERE conta_receber_id = ?')
    .bind(contaId)
    .all<{ id: string; canal: string; status: string; destinatario: string | null; erro: string | null }>()
  return results
}

/** Entrega mensagens ao consumidor da fila real do Worker. */
async function entregarNaFila(envioIds: string[]) {
  const batch = createMessageBatch(
    'siscr-tasks-test',
    envioIds.map((envioId, i) => ({ id: `m${i}`, timestamp: new Date(), attempts: 1, body: { type: 'regua_cobranca_envio', envioId } })),
  )
  const ctx = createExecutionContext()
  await worker.queue(batch, t.env, ctx)
  return getQueueResult(batch, ctx)
}

describe('régua de cobrança', () => {
  it('cron agenda só a etapa de e-mail do dia; a fila envia uma única vez', async () => {
    const conta = await criarTitulo()
    await rodarCron()

    const agendados = await envios(conta)
    expect(agendados.map((e) => [e.canal, e.status])).toEqual([['email', 'pendente']])

    const res = await entregarNaFila([agendados[0]!.id])
    expect(res.explicitAcks).toEqual(['m0'])
    expect(t.email.sent).toHaveLength(1)
    const msg = t.email.sent[0]!
    expect(msg.to).toEqual(['cliente@cliente.test'])
    expect(msg.subject).toMatch(/vence hoje/)
    expect(msg.html).toContain('Mensalidade dezembro')
    expect(msg.html).toContain('R$')
    expect(msg.replyTo).toBe('financeiro@empresa.test')
    expect((await envios(conta))[0]).toMatchObject({ status: 'enviado', destinatario: 'cliente@cliente.test' })

    // Idempotência: rodar cron e fila de novo não duplica nem reenvia.
    await rodarCron()
    await entregarNaFila([agendados[0]!.id])
    expect(await envios(conta)).toHaveLength(1)
    expect(t.email.sent).toHaveLength(1)
  })

  it('título fora da data da etapa não é agendado', async () => {
    const conta = await criarTitulo({ vencimento: '2099-01-01' })
    await rodarCron()
    expect(await envios(conta)).toHaveLength(0)
  })

  it('cliente sem e-mail → ignorado, sem envio', async () => {
    const conta = await criarTitulo({ email: null })
    await rodarCron()
    const [envio] = await envios(conta)
    await entregarNaFila([envio!.id])
    expect(t.email.sent).toHaveLength(0)
    expect((await envios(conta))[0]).toMatchObject({ status: 'ignorado' })
    expect((await envios(conta))[0]!.erro).toMatch(/sem e-mail/)
  })

  it('título pago antes do envio → ignorado', async () => {
    const conta = await criarTitulo()
    await rodarCron()
    const pg = await t.api('PATCH', `/api/tenant/financeiro/receber/${conta}/pagar`, { dataPagamento: hoje, valorPago: 350 })
    expect(pg.status).toBe(200)
    const [envio] = await envios(conta)
    await entregarNaFila([envio!.id])
    expect(t.email.sent).toHaveLength(0)
    expect((await envios(conta))[0]!.status).toBe('ignorado')
  })

  it('falha do provedor → volta para pendente e a mensagem é reprocessada (retry)', async () => {
    const conta = await criarTitulo()
    await rodarCron()
    const [envio] = await envios(conta)
    t.email.failNext()
    const res = await entregarNaFila([envio!.id])
    expect(res.retryMessages.map((m) => m.msgId)).toEqual(['m0'])
    expect((await envios(conta))[0]).toMatchObject({ status: 'pendente' })

    await entregarNaFila([envio!.id])
    expect(t.email.sent).toHaveLength(1)
    expect((await envios(conta))[0]!.status).toBe('enviado')
  })
})
