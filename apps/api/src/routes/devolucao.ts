/**
 * Devolução de mercadoria (NF-e finNFe 4), montada em /api/tenant/faturamento:
 *   GET  /devolucoes/:tipo/:origemId         saldo devolvível por item (lê o XML; para criar uma devolução)
 *   GET  /devolucoes/:tipo/:origemId/resumo  devoluções já feitas e saldo por item (aba "Devoluções")
 *   POST /devolucoes                  cria a NF-e de devolução em rascunho
 * tipo = compra (origem: nf_entradas) | venda (origem: NF-e de venda autorizada).
 */
import { Hono, type Context } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import { NotaCicloError } from '../lib/notaFiscal/ciclo'
import { criarNotaDevolucao, resumoDevolucoes, saldoDevolucao } from '../lib/notaFiscal/devolucao'

const app = new Hono<{ Bindings: Env }>()

const tipoSchema = z.enum(['compra', 'venda'])

const criarSchema = z.object({
  tipo: tipoSchema,
  origemId: z.string().min(1),
  itens: z
    .array(
      z.object({
        nItem: z.number().int().positive(),
        quantidade: z.number().positive(),
        cfop: z.string().regex(/^\d{4}$/).optional(),
      }),
    )
    .min(1)
    .max(990),
  finalidade: z.enum(['revenda', 'industrializacao', 'uso_consumo', 'ativo']).optional().nullable(),
  motivo: z.string().max(500).optional().nullable(),
})

function erro(c: Context, e: unknown) {
  if (e instanceof NotaCicloError) return c.json({ error: e.message, code: e.code }, e.status)
  const msg = e instanceof Error ? e.message : String(e)
  console.error('[devolucao]', msg)
  return c.json({ error: msg }, 422)
}

app.get('/devolucoes/:tipo/:origemId', async (c) => {
  const tipo = tipoSchema.safeParse(c.req.param('tipo'))
  if (!tipo.success) return c.json({ error: 'Tipo de devolução inválido (compra ou venda).' }, 400)
  try {
    return c.json(await saldoDevolucao(c.env, c.get('tenant').tenantId, tipo.data, c.req.param('origemId')))
  } catch (e) {
    return erro(c, e)
  }
})

app.get('/devolucoes/:tipo/:origemId/resumo', async (c) => {
  const tipo = tipoSchema.safeParse(c.req.param('tipo'))
  if (!tipo.success) return c.json({ error: 'Tipo de devolução inválido (compra ou venda).' }, 400)
  try {
    return c.json(await resumoDevolucoes(c.env, c.get('tenant').tenantId, tipo.data, c.req.param('origemId')))
  } catch (e) {
    return erro(c, e)
  }
})

app.post('/devolucoes', zValidator('json', criarSchema), async (c) => {
  try {
    const r = await criarNotaDevolucao(c.env, c.get('tenant').tenantId, auditUserId(c), c.req.valid('json'))
    return c.json(r, 201)
  } catch (e) {
    return erro(c, e)
  }
})

export default app
