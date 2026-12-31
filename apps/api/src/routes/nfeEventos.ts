/**
 * Carta de correção (CC-e) e inutilização de numeração da NF-e, montadas em /api/tenant/faturamento:
 *   GET  /notas/:id/cartas-correcao              CC-e registradas na nota
 *   POST /notas/:id/carta-correcao  {texto}      registra uma CC-e (próxima sequência)
 *   GET  /notas/:id/cartas-correcao/:seq/xml     procEventoNFe da CC-e
 *   POST /notas/:id/inutilizar      {justificativa}  inutiliza o número de uma NF-e nunca autorizada
 *   GET  /nfe/inutilizacao?empresaId=            faixas a inutilizar e inutilizações feitas
 *   POST /nfe/inutilizacao                       inutiliza uma faixa
 *   GET  /nfe/inutilizacao/:id/xml               procInutNFe
 *   GET  /notas/:id/substituicao                 NFS-e: dados para substituir (motivos, campos travados)
 *   POST /notas/:id/substituir                   NFS-e: cria a substituta em rascunho
 */
import { Hono, type Context } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import { NotaCicloError } from '../lib/notaFiscal/ciclo'
import {
  inutilizarFaixa,
  inutilizarNumeroDaNota,
  listarCartasCorrecao,
  registrarCartaCorrecao,
  situacaoNumeracao,
  xmlCartaCorrecao,
  xmlInutilizacao,
} from '../lib/notaFiscal/eventosFiscais'
import { criarSubstituta, infoSubstituicao } from '../lib/notaFiscal/substituicaoNfse'

const app = new Hono<{ Bindings: Env }>()

function erro(c: Context, e: unknown) {
  if (e instanceof NotaCicloError) return c.json({ error: e.message, code: e.code }, e.status)
  const msg = e instanceof Error ? e.message : String(e)
  console.error('[nfe-eventos]', msg)
  return c.json({ error: msg }, 502)
}

const xmlResposta = (r: { xml: string; nome: string }) =>
  new Response(r.xml, { headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Content-Disposition': `attachment; filename="${r.nome}"` } })

app.get('/notas/:id/cartas-correcao', async (c) => c.json({ cartas: await listarCartasCorrecao(c.env.DB_SHARED, c.get('tenant').tenantId, c.req.param('id')) }))

app.post('/notas/:id/carta-correcao', zValidator('json', z.object({ texto: z.string().max(2000) })), async (c) => {
  try {
    const carta = await registrarCartaCorrecao(c.env, c.get('tenant').tenantId, auditUserId(c), c.req.param('id'), c.req.valid('json').texto)
    return c.json({ carta, message: `Carta de correção nº ${carta.sequencia} registrada na Sefaz.` }, 201)
  } catch (e) {
    return erro(c, e)
  }
})

app.get('/notas/:id/cartas-correcao/:seq/xml', async (c) => {
  const r = await xmlCartaCorrecao(c.env, c.get('tenant').tenantId, c.req.param('id'), Number(c.req.param('seq')))
  return r ? xmlResposta(r) : c.json({ error: 'XML da carta de correção não encontrado.' }, 404)
})

app.post('/notas/:id/inutilizar', zValidator('json', z.object({ justificativa: z.string().max(500) })), async (c) => {
  try {
    const r = await inutilizarNumeroDaNota(c.env, c.get('tenant').tenantId, auditUserId(c), c.req.param('id'), c.req.valid('json').justificativa)
    return c.json({ inutilizacao: r, message: `Número ${r.numero_inicial} inutilizado na Sefaz.` })
  } catch (e) {
    return erro(c, e)
  }
})

app.get('/nfe/inutilizacao', async (c) => {
  try {
    return c.json(await situacaoNumeracao(c.env, c.get('tenant').tenantId, c.req.query('empresaId') || null))
  } catch (e) {
    return erro(c, e)
  }
})

app.post(
  '/nfe/inutilizacao',
  zValidator(
    'json',
    z.object({
      empresaId: z.string().optional().nullable(),
      serie: z.string().regex(/^\d{1,3}$/),
      inicio: z.number().int().positive(),
      fim: z.number().int().positive(),
      justificativa: z.string().max(500),
    }),
  ),
  async (c) => {
    try {
      const r = await inutilizarFaixa(c.env, c.get('tenant').tenantId, auditUserId(c), c.req.valid('json'))
      const faixa = r.numero_inicial === r.numero_final ? `Número ${r.numero_inicial}` : `Números ${r.numero_inicial} a ${r.numero_final}`
      return c.json({ inutilizacao: r, message: `${faixa} inutilizado(s) na Sefaz.` }, 201)
    } catch (e) {
      return erro(c, e)
    }
  },
)

app.get('/nfe/inutilizacao/:id/xml', async (c) => {
  const r = await xmlInutilizacao(c.env, c.get('tenant').tenantId, c.req.param('id'))
  return r ? xmlResposta(r) : c.json({ error: 'XML da inutilização não encontrado.' }, 404)
})

app.get('/notas/:id/substituicao', async (c) => {
  try {
    return c.json(await infoSubstituicao(c.env, c.get('tenant').tenantId, c.req.param('id')))
  } catch (e) {
    return erro(c, e)
  }
})

app.post(
  '/notas/:id/substituir',
  zValidator(
    'json',
    z.object({
      cMotivo: z.enum(['01', '02', '03', '04', '05', '99']),
      xMotivo: z.string().max(500).optional().nullable(),
      descricaoServico: z.string().max(2000).optional().nullable(),
      codigoServico: z.string().max(20).optional().nullable(),
      nbs: z.string().max(20).optional().nullable(),
      aliquotaIss: z.number().min(0).max(5).optional().nullable(),
      issRetido: z.boolean().optional().nullable(),
      valor: z.number().positive().optional().nullable(),
    }),
  ),
  async (c) => {
    try {
      const r = await criarSubstituta(c.env, c.get('tenant').tenantId, auditUserId(c), c.req.param('id'), c.req.valid('json'))
      return c.json({ ...r, message: `NFS-e substituta nº ${r.numero} criada. Gere a DPS e transmita.` }, 201)
    } catch (e) {
      return erro(c, e)
    }
  },
)

export default app
