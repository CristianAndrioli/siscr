/**
 * routes/icmsSt.ts — regras de ICMS-ST do Simples substituto e IE de substituto por UF.
 *
 * Prefixo: /tenant/faturamento (permissão do módulo 'faturamento').
 *  - GET    /icms-st?empresaId=          regras da empresa e IEs de substituto
 *  - POST   /icms-st/regras              cria regra
 *  - PUT    /icms-st/regras/:id          altera regra
 *  - DELETE /icms-st/regras/:id          exclui regra
 *  - PUT    /icms-st/ie-st               grava (ou, vazia, remove) a IE de substituto na UF
 */
import { Hono, type Context } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import {
  IcmsStError,
  excluirRegraSt,
  listarIeSt,
  listarRegrasSt,
  salvarIeSt,
  salvarRegraSt,
} from '../lib/fiscal/icmsStRegras'

const app = new Hono<{ Bindings: Env }>()

const pct = z.number().finite().nullable().optional()
const regraSchema = z.object({
  empresaId: z.string().min(1),
  // formato (UF, NCM, CEST) conferido em salvarRegraSt, com mensagem para o usuário
  ufDestino: z.string().max(4),
  ncm: z.string().trim().max(12),
  cest: z.string().trim().max(12).nullable().optional(),
  descricao: z.string().trim().max(200).nullable().optional(),
  mva: z.number().finite(),
  aliquotaInterna: z.number().finite(),
  reducaoBase: pct,
  fcp: pct,
  aliquotaPropria: pct,
  ativo: z.boolean().optional(),
})

function erro(c: Context, e: unknown) {
  if (e instanceof IcmsStError) return c.json({ error: e.message }, e.status)
  throw e
}

app.get('/icms-st', async (c) => {
  const empresaId = c.req.query('empresaId') ?? ''
  if (!empresaId) return c.json({ error: 'Informe a empresa.' }, 400)
  const tenantId = c.get('tenant').tenantId
  const [regras, ies] = await Promise.all([
    listarRegrasSt(c.env.DB_SHARED, tenantId, empresaId),
    listarIeSt(c.env.DB_SHARED, tenantId, empresaId),
  ])
  return c.json({ regras, ies })
})

app.post('/icms-st/regras', zValidator('json', regraSchema), async (c) => {
  try {
    const regra = await salvarRegraSt(c.env.DB_SHARED, c.get('tenant').tenantId, auditUserId(c), c.req.valid('json'))
    return c.json({ regra }, 201)
  } catch (e) {
    return erro(c, e)
  }
})

app.put('/icms-st/regras/:id', zValidator('json', regraSchema), async (c) => {
  try {
    const regra = await salvarRegraSt(c.env.DB_SHARED, c.get('tenant').tenantId, auditUserId(c), c.req.valid('json'), c.req.param('id'))
    return c.json({ regra })
  } catch (e) {
    return erro(c, e)
  }
})

app.delete('/icms-st/regras/:id', async (c) => {
  try {
    await excluirRegraSt(c.env.DB_SHARED, c.get('tenant').tenantId, c.req.param('id'))
    return c.json({ ok: true })
  } catch (e) {
    return erro(c, e)
  }
})

app.put(
  '/icms-st/ie-st',
  zValidator('json', z.object({ empresaId: z.string().min(1), uf: z.string().max(4), inscricaoEstadual: z.string().trim().max(20).nullable() })),
  async (c) => {
    try {
      const b = c.req.valid('json')
      const ies = await salvarIeSt(c.env.DB_SHARED, c.get('tenant').tenantId, b.empresaId, b.uf, b.inscricaoEstadual)
      return c.json({ ies })
    } catch (e) {
      return erro(c, e)
    }
  },
)

export default app
