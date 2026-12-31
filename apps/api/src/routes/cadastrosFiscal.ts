/**
 * routes/cadastrosFiscal.ts — buscas fiscais do cadastro de produtos.
 *
 * Prefixo: /tenant/cadastros/fiscal (montado com cadastros.ts; mesma permissão de módulo 'cadastros').
 *  - GET  /fiscal/ibs-cbs/cst                    tabela CST do IBS/CBS
 *  - GET  /fiscal/ibs-cbs/classificacoes?q=      busca na tabela cClassTrib (código, nome, descrição)
 *  - GET  /fiscal/sugestoes/ncm/:ncm             cClassTrib (anexos da LC 214) e CEST (Conv. ICMS 142/18) do NCM
 *  - POST /fiscal/ncm/sugerir { descricao }      NCM pela descrição (catálogo oficial + Workers AI)
 *  - GET  /fiscal/gtin/:gtin?empresaId=          Cadastro Centralizado de GTIN (SEFAZ) + sugestões do NCM
 */
import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { CST_IBS_CBS, FONTE_CCLASSTRIB } from '../lib/fiscal/dados/cclassTrib'
import { buscarClassTrib, normalizarNcm, sugerirCestPorNcm, sugerirClassTribPorNcm, type DocumentoFiscal } from '../lib/fiscal/sugestoes'
import { sugerirNcm } from '../lib/fiscal/sugerirNcm'
import { consultarGtin } from '../lib/nfe/consultaGtin'
import { buscarNbs, buscarServicosNacionais, sugestoesDoServico } from '../lib/fiscal/servicos'

const app = new Hono<{ Bindings: Env }>()

const documentoDaQuery = (v: string | undefined): DocumentoFiscal => (v === 'nfce' || v === 'nfse' ? v : 'nfe')

function sugestoesDoNcm(ncm: string, documento: DocumentoFiscal) {
  return {
    ncm,
    cClassTrib: sugerirClassTribPorNcm(ncm, { documento }),
    cest: documento === 'nfse' ? [] : sugerirCestPorNcm(ncm),
  }
}

/** CSTs com ao menos um cClassTrib vigente para o documento (padrão NF-e); ?todos=1 devolve a tabela inteira. */
app.get('/fiscal/ibs-cbs/cst', (c) => {
  if (c.req.query('todos') === '1') return c.json({ fonte: FONTE_CCLASSTRIB, cst: CST_IBS_CBS })
  const usados = new Set(buscarClassTrib('', { documento: documentoDaQuery(c.req.query('documento')), limite: 10_000 }).map((x) => x.cst))
  return c.json({ fonte: FONTE_CCLASSTRIB, cst: CST_IBS_CBS.filter((x) => usados.has(x.cst)) })
})

app.get('/fiscal/ibs-cbs/classificacoes', (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 80)
  const cst = (c.req.query('cst') ?? '').replace(/\D/g, '')
  const itens = buscarClassTrib(q, { documento: documentoDaQuery(c.req.query('documento')), limite: 200 }).filter(
    (x) => !cst || x.cst === cst.padStart(3, '0'),
  )
  return c.json({ fonte: FONTE_CCLASSTRIB, itens: itens.slice(0, 50) })
})

app.get('/fiscal/sugestoes/ncm/:ncm', (c) => {
  const ncm = normalizarNcm(c.req.param('ncm'))
  if (ncm.length !== 8) return c.json({ error: 'Informe o NCM com 8 dígitos.' }, 400)
  return c.json(sugestoesDoNcm(ncm, documentoDaQuery(c.req.query('documento'))))
})

app.post('/fiscal/ncm/sugerir', zValidator('json', z.object({ descricao: z.string().trim().min(3).max(300) })), async (c) => {
  const { descricao } = c.req.valid('json')
  return c.json(await sugerirNcm(c.env, descricao))
})

// ─── Serviços (NFS-e) ───
app.get('/fiscal/servicos/lista', (c) => c.json({ itens: buscarServicosNacionais((c.req.query('q') ?? '').slice(0, 80)) }))
app.get('/fiscal/servicos/nbs', (c) => c.json({ itens: buscarNbs((c.req.query('q') ?? '').slice(0, 80)) }))
app.get('/fiscal/servicos/sugestoes/:cTribNac', (c) => {
  const r = sugestoesDoServico(c.req.param('cTribNac'))
  return r ? c.json(r) : c.json({ error: 'Código não está na lista de serviços nacional.' }, 404)
})

app.get('/fiscal/gtin/:gtin', async (c) => {
  const tenant = c.get('tenant')
  try {
    const r = await consultarGtin(c.env, tenant.tenantId, { gtin: c.req.param('gtin'), empresaId: c.req.query('empresaId') || null })
    return c.json({ ...r, sugestoes: r.ncm ? sugestoesDoNcm(r.ncm, 'nfe') : null })
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Falha na consulta de GTIN.' }, 400)
  }
})

export default app
