/**
 * Notas recebidas (Distribuição DF-e) e manifestação do destinatário, montadas em /api/tenant/entrada:
 *   POST /dfe/consultar {empresaId}            busca os documentos novos na Sefaz (espera de 1 h quando não há)
 *   GET  /dfe/status?empresaId=                estado da sincronização (NSU, próxima consulta)
 *   GET  /dfe/notas?empresaId=&status=         notas por chave, com manifestação e prazos
 *   GET  /dfe/notas/:id                        nota e histórico de manifestações
 *   GET  /dfe/notas/:id/xml                    XML completo (ou o resumo, se ainda não liberado)
 *   POST /dfe/notas/manifestar {ids, evento, justificativa}  ciência, confirmação, desconhecimento, não realizada
 *   POST /dfe/notas/:id/baixar-xml             busca o XML completo pela chave
 *   POST /dfe/notas/:id/status {status}        ignorar / reativar
 *   GET  /dfe/documentos?empresaId=&status=    documentos brutos por NSU
 *   GET  /dfe/documentos/:id/xml
 *   POST /dfe/documentos/:id/status
 */
import { Hono, type Context } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import { TIPO_POR_CODIGO } from '../lib/dfe/manifestacao'
import {
  baixarXmlCompleto,
  DfeError,
  listarNotasRecebidas,
  manifestarNotas,
  marcarStatusNota,
  obterNotaRecebida,
  sincronizarDfe,
  xmlNotaRecebida,
} from '../lib/dfe/notasRecebidas'

const app = new Hono<{ Bindings: Env }>()

function erro(c: Context, e: unknown) {
  if (e instanceof DfeError) return c.json({ error: e.message }, e.status)
  const msg = e instanceof Error ? e.message : String(e)
  console.error('[dfe]', msg)
  return c.json({ error: msg }, 502)
}

app.post('/dfe/consultar', zValidator('json', z.object({ empresaId: z.string().min(1) })), async (c) => {
  try {
    return c.json(await sincronizarDfe(c.env, c.get('tenant').tenantId, c.req.valid('json').empresaId))
  } catch (e) {
    return erro(c, e)
  }
})

app.get('/dfe/status', async (c) => {
  const empresaId = c.req.query('empresaId')
  if (!empresaId) return c.json({ error: 'empresaId é obrigatório.' }, 400)
  const sync = await c.env.DB_SHARED.prepare(
    `SELECT ult_nsu, max_nsu, ultima_consulta_em, ultimo_status, ultimo_erro, proxima_consulta_em, consulta_chave_bloqueada_ate
     FROM dfe_sync WHERE tenant_id = ? AND empresa_id = ?`,
  ).bind(c.get('tenant').tenantId, empresaId).first()
  return c.json({ sync: sync ?? null })
})

// ─── Notas recebidas ─────────────────────────────────────────────────────────

app.get('/dfe/notas', async (c) => {
  const empresaId = c.req.query('empresaId')
  if (!empresaId) return c.json({ error: 'empresaId é obrigatório.' }, 400)
  const notas = await listarNotasRecebidas(c.env.DB_SHARED, c.get('tenant').tenantId, empresaId, c.req.query('status') || null)
  return c.json({ notas })
})

app.post(
  '/dfe/notas/manifestar',
  zValidator(
    'json',
    z.object({
      ids: z.array(z.string().min(1)).min(1).max(200),
      evento: z.enum(['ciencia', 'confirmacao', 'desconhecimento', 'nao_realizada']),
      justificativa: z.string().max(500).optional().nullable(),
    }),
  ),
  async (c) => {
    const b = c.req.valid('json')
    try {
      const r = await manifestarNotas(c.env, c.get('tenant').tenantId, auditUserId(c), {
        ids: b.ids,
        tipo: TIPO_POR_CODIGO[b.evento]!,
        justificativa: b.justificativa,
      })
      // Uma nota só e recusada pelas regras: erro de validação, como nos demais eventos.
      if (r.resultados.length === 1 && !r.resultados[0]!.ok && !r.resultados[0]!.cStat) {
        return c.json({ error: r.message, resultados: r.resultados }, 400)
      }
      return c.json(r)
    } catch (e) {
      return erro(c, e)
    }
  },
)

app.get('/dfe/notas/:id', async (c) => {
  try {
    return c.json(await obterNotaRecebida(c.env.DB_SHARED, c.get('tenant').tenantId, c.req.param('id')))
  } catch (e) {
    return erro(c, e)
  }
})

app.get('/dfe/notas/:id/xml', async (c) => {
  try {
    const r = await xmlNotaRecebida(c.env, c.get('tenant').tenantId, c.req.param('id'))
    return new Response(r.xml, {
      headers: {
        'Content-Type': 'application/xml; charset=utf-8',
        'Content-Disposition': `attachment; filename="${r.chave}${r.completo ? '' : '-resumo'}.xml"`,
        'X-Xml-Completo': r.completo ? '1' : '0',
      },
    })
  } catch (e) {
    return erro(c, e)
  }
})

app.post('/dfe/notas/:id/baixar-xml', async (c) => {
  try {
    return c.json(await baixarXmlCompleto(c.env, c.get('tenant').tenantId, c.req.param('id')))
  } catch (e) {
    return erro(c, e)
  }
})

app.post('/dfe/notas/:id/status', zValidator('json', z.object({ status: z.enum(['nova', 'ignorada']) })), async (c) => {
  try {
    await marcarStatusNota(c.env.DB_SHARED, c.get('tenant').tenantId, c.req.param('id'), c.req.valid('json').status)
    return c.json({ message: 'Status atualizado.' })
  } catch (e) {
    return erro(c, e)
  }
})

// ─── Documentos brutos (por NSU) ─────────────────────────────────────────────

app.get('/dfe/documentos', async (c) => {
  const empresaId = c.req.query('empresaId')
  const status = c.req.query('status')
  if (!empresaId) return c.json({ error: 'empresaId é obrigatório.' }, 400)
  const { results } = await c.env.DB_SHARED.prepare(
    `SELECT id, nsu, schema_doc, tipo, chave_acesso, emitente_cnpj, emitente_nome, valor_total, dh_emissao, status, created_at
     FROM dfe_documentos WHERE tenant_id = ? AND empresa_id = ? ${status ? 'AND status = ?' : ''}
     ORDER BY CAST(nsu AS INTEGER) DESC LIMIT 200`,
  ).bind(c.get('tenant').tenantId, empresaId, ...(status ? [status] : [])).all()
  return c.json({ documentos: results })
})

app.get('/dfe/documentos/:id/xml', async (c) => {
  const doc = await c.env.DB_SHARED.prepare('SELECT xml_path, chave_acesso, nsu FROM dfe_documentos WHERE id = ? AND tenant_id = ?')
    .bind(c.req.param('id'), c.get('tenant').tenantId)
    .first<{ xml_path: string; chave_acesso: string | null; nsu: string }>()
  if (!doc) return c.json({ error: 'Documento não encontrado.' }, 404)
  if (!c.env.R2_STORAGE) return c.json({ error: 'Armazenamento R2 não configurado.' }, 503)
  const obj = await c.env.R2_STORAGE.get(doc.xml_path)
  if (!obj) return c.json({ error: 'XML não encontrado no storage.' }, 404)
  return new Response(await obj.text(), {
    headers: { 'Content-Type': 'application/xml', 'Content-Disposition': `attachment; filename="${doc.chave_acesso ?? doc.nsu}.xml"` },
  })
})

app.post('/dfe/documentos/:id/status', zValidator('json', z.object({ status: z.enum(['novo', 'importada', 'ignorada']) })), async (c) => {
  const { meta } = await c.env.DB_SHARED.prepare('UPDATE dfe_documentos SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .bind(c.req.valid('json').status, new Date().toISOString(), c.req.param('id'), c.get('tenant').tenantId)
    .run()
  if (!meta.changes) return c.json({ error: 'Documento não encontrado.' }, 404)
  return c.json({ message: 'Status atualizado.' })
})

export default app
