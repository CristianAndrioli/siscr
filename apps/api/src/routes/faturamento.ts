import { Hono, type Context } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import { parseListPagination } from '../lib/listPagination'
import { prepareNfeEnvio } from '../lib/nfe/prepareNfeEnvio'
import { buildDanfePreviewHtml } from '../lib/nfe/danfePreviewHtml'
import { buildNfsePreviewHtml } from '../lib/nfse/nfsePreviewHtml'
import { bytesParaBase64, pdfDaNota, pdfDoXml } from '../lib/pdf/documentoAuxiliar'
import { verificarAssinaturaNfeXml } from '../lib/nfe/verifyNfeSignature'
import { validateNfeXmlDocumento } from '../lib/nfe/validateNfeXmlDocumento'
import { enviarNfeAutorizacao } from '../lib/nfe/autorizacaoNfe'
import {
  assertFiscalDocQuotaAvailable,
  FiscalQuotaExceededError,
  incrementFiscalDocUsoMes,
} from '../lib/fiscalDocQuota'
import { prepareNfseEnvio } from '../lib/nfse/prepareNfseEnvio'
import { getNfseAdapter } from '../lib/nfse'
import { situacaoDaNfse } from '../lib/nfse/situacaoNfse'
import { decryptA1Bundle } from '../lib/certBlob'
import { onlyDigits } from '../lib/nfe/xmlEscape'
import { appendNotaEventoLog } from '../lib/notaEventoLog'
import {
  fetchBrasilApiNcmJson,
  fetchClassifNcmJson,
  runNcmSync,
} from '../lib/ncm/syncNcmCatalog'
import { consultarSituacaoNfe, enviarCancelamentoNfe } from '../lib/nfe/eventosNfe'
import { extractDpsId } from '../lib/nfse/buildPedRegEvento'
import type { NfseCert, NfseMunicipalAdapter, NfseTransmitResult } from '../lib/nfse/types'
import type { AutorizacaoNfeResult } from '../lib/nfe/autorizacaoNfe'
import {
  carregarCertA1Nota,
  carregarNotaCiclo,
  cnpjEmitenteNota,
  NotaCicloError,
  registrarAutorizacaoNota,
  registrarCancelamentoNota,
  servidorNota,
  titulosComBaixa,
  tpAmbNota,
  ufEmitenteNota,
  type NotaFiscalCiclo,
} from '../lib/notaFiscal/ciclo'
import { explicarRejeicaoSvc, nomeServidor, tpEmisDaChave, tpEmisSvc } from '../lib/nfe/contingencia'
import { faturarAposAutorizacao, faturarNotaNoErp, type CondicaoPagamento } from '../lib/notaFiscal/faturamento'
import {
  EmailQuotaExceededError,
  parseEmailList,
  sendNotaFiscalEmail,
  utf8ToBase64,
  type EmailAttachment,
} from '../lib/email'
import { createCotacaoService } from '../services/faturamento/factory'
import type {
  CotacaoCreateInput,
  CotacaoUpdateInput,
} from '../services/faturamento/CotacaoService'
import { chaveDfeFormatoValido, chaveNfseFormatoValido, normalizarChave, normalizarCnpj } from '../lib/documento'

const app = new Hono<{ Bindings: Env }>()

/** Registra na aba Logs da nota o resultado do faturamento automático pós-autorização. */
async function logFaturamentoAutomatico(
  env: Env,
  tenantId: string,
  notaId: string,
  routePrefix: string,
  rotulo: string,
  fat: Awaited<ReturnType<typeof faturarAposAutorizacao>>,
): Promise<void> {
  await appendNotaEventoLog(env.DB_SHARED, {
    tenantId,
    notaId,
    routePrefix,
    friendlyMessage: fat.ok
      ? `${rotulo} faturada no ERP automaticamente (${fat.resultado.parcelasCriadas} parcela(s)` +
        (fat.resultado.itensBaixados ? `, ${fat.resultado.itensBaixados} item(ns) baixado(s)` : '') +
        ').'
      : `${rotulo} autorizada, mas o faturamento automático falhou: ${fat.erro}`,
    context: 'Faturamento automático',
  }).catch(() => {})
}

function respostaErroCiclo(c: Context<{ Bindings: Env }>, e: unknown) {
  if (e instanceof NotaCicloError) {
    return c.json({ error: e.message, ...(e.code ? { code: e.code } : {}) }, e.status)
  }
  return c.json({ error: e instanceof Error ? e.message : 'Erro inesperado.' }, 400)
}

/**
 * NFS-e: quando a transmissão falha (timeout, ponte acordando) ou é rejeitada,
 * verifica se a DPS já foi processada (GET /dps/{id}) e recupera a NFS-e.
 * Evita nota presa em "rejeitada" com o documento válido no Sistema Nacional.
 */
async function recuperarNfsePorDps(
  env: Env,
  tenantId: string,
  adapter: NfseMunicipalAdapter,
  xmlDps: string,
  ambiente: 1 | 2,
  cert: NfseCert,
): Promise<NfseTransmitResult | null> {
  try {
    const idDps = extractDpsId(xmlDps)
    if (!idDps) return null
    const porDps = await adapter.consultarPorDps(env, tenantId, { idDps, ambiente, cert })
    if (!porDps.encontrada || !porDps.chaveAcesso) return null
    const q = await adapter
      .consultarPorChave(env, tenantId, { chaveAcesso: porDps.chaveAcesso, ambiente, cert })
      .catch(() => null)
    return {
      autorizada: true,
      protocolo: porDps.chaveAcesso,
      chaveAcesso: porDps.chaveAcesso,
      cStat: situacaoDaNfse(q?.xmlNfse).cStat,
      xMotivo: 'NFS-e já processada pelo Sistema Nacional (recuperada pela consulta da DPS).',
      xmlRetorno: q?.xmlNfse ?? null,
      dhRecbto: q?.dhProcessamento || porDps.dhProcessamento || new Date().toISOString(),
    }
  } catch (e) {
    console.warn('[nfse] Recuperação por DPS falhou:', e instanceof Error ? e.message : e)
    return null
  }
}

/** NF-e: cStat que indicam que a nota pode já estar autorizada (duplicidade / lote em processamento). */
const NFE_CSTAT_CONSULTAR = new Set(['103', '105', '204'])

async function recuperarNfePorConsulta(
  env: Env,
  tenantId: string,
  params: { tpAmb: 1 | 2; ufEmitente: string; chave: string; xmlAssinado: string; cert: NfseCert; servidor?: number },
): Promise<AutorizacaoNfeResult | null> {
  try {
    const r = await consultarSituacaoNfe(env, tenantId, {
      tpAmb: params.tpAmb,
      ufEmitente: params.ufEmitente,
      chave: params.chave,
      xmlAssinadoLocal: params.xmlAssinado,
      cert: params.cert,
      servidor: params.servidor,
    })
    if (r.situacao !== 'autorizada' || !r.nProt) return null
    return {
      cStat: r.cStat,
      xMotivo: `${r.xMotivo} (recuperada pela consulta de protocolo)`,
      nProt: r.nProt,
      dhRecbto: r.dhRecbto,
      autorizada: true,
      procNfeXml: r.procNfeXml,
      rawSoap: r.rawSoap,
    }
  } catch (e) {
    console.warn('[nfe] Recuperação por consulta falhou:', e instanceof Error ? e.message : e)
    return null
  }
}

// ─── Cotações ─────────────────────────────────────────────────────
//
// Rotas finas: toda regra (cálculo de total, numeração, batch
// atômica) está em `CotacaoService` + `CotacaoRepository`.

app.get('/cotacoes', async (c) => {
  const tenant = c.get('tenant')
  const { status, busca, tipo, empresaId, filialId } = c.req.query()
  const { limit, page, offset } = parseListPagination(c)
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  // Sem `tipo` na query, mantém o comportamento histórico da tela de
  // Faturamento (só cotações de venda) — Compras sempre passa tipo=compra.
  const result = await svc.list({
    status,
    busca,
    tipo: (tipo as 'venda' | 'compra') || 'venda',
    empresaId: empresaId || undefined,
    // `filialId=` (vazio) = filtrar só matriz; omitido = todas.
    filialId: filialId === undefined ? undefined : filialId === '' ? null : filialId,
    limit,
    offset,
  })
  return c.json({ ...result, page, limit })
})

app.get('/cotacoes/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  const found = await svc.findById(c.req.param('id'))
  if (!found) return c.json({ error: 'Cotação não encontrada.' }, 404)
  return c.json({ cotacao: { ...(found.header as object), itens: found.itens } })
})

/** UUID opcional: string vazia / null vira `undefined` (evita 400 do Zod). */
const uuidOpcional = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  z.string().uuid().optional(),
)

/** Filial opcional: string vazia vira `null` (matriz). */
const filialOpcional = z.preprocess(
  (v) => (v === '' ? null : v),
  z.string().uuid().nullish(),
)

const itemSchema = z.object({
  produtoId: uuidOpcional,
  servicoId: uuidOpcional,
  descricao: z.string().min(1),
  quantidade: z.number().positive(),
  valorUnitario: z.number().min(0),
  desconto: z.number().min(0).default(0),
  unidade: z.string().default('UN'),
})

const cotacaoStatusEnum = z.enum(['rascunho', 'enviada', 'aprovada', 'recusada', 'expirada'])

const cotacaoSchema = z.object({
  tipo: z.enum(['venda', 'compra']).default('venda'),
  empresaId: z.string().uuid(),
  filialId: filialOpcional,
  pessoaId: uuidOpcional,
  validade: z.string().optional(),
  observacoes: z.string().optional(),
  desconto: z.number().min(0).default(0),
  status: cotacaoStatusEnum.default('rascunho'),
  itens: z.array(itemSchema).default([]),
})

const statusBatchSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  status: cotacaoStatusEnum,
})

/**
 * Altera o status de várias cotações sem abrir cada registro —
 * equivalente à tela de aprovação/controle dos ERPs (Protheus MATA416).
 * Registrado antes de `/:id` para não capturar "status" como UUID.
 */
app.patch('/cotacoes/status', zValidator('json', statusBatchSchema), async (c) => {
  const tenant = c.get('tenant')
  const { ids, status } = c.req.valid('json')
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  const atualizadas = await svc.updateStatusBatch(ids, status, auditUserId(c))
  return c.json({ atualizadas, status, message: `${atualizadas} cotação(ões) atualizada(s).` })
})

app.post('/cotacoes', zValidator('json', cotacaoSchema), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as CotacaoCreateInput
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const { id, numero } = await svc.create(data, auditUserId(c))
    return c.json({ id, numero, message: 'Cotação criada.' }, 201)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return c.json({ error: msg }, 400)
  }
})

app.put('/cotacoes/:id', zValidator('json', cotacaoSchema.partial()), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as CotacaoUpdateInput
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  await svc.update(c.req.param('id'), data, auditUserId(c))
  return c.json({ message: 'Cotação atualizada.' })
})

app.delete('/cotacoes/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createCotacaoService(c.env.DB_SHARED, tenant.tenantId)
  await svc.delete(c.req.param('id'))
  return c.json({ message: 'Cotação removida.' })
})

// ─── Notas Fiscais ────────────────────────────────────────────────

app.get('/notas', async (c) => {
  const tenant = c.get('tenant')
  const { tipo, status, busca, pedidoId } = c.req.query()

  let query = `
    SELECT nf.id, nf.numero, nf.serie, nf.tipo, nf.status, nf.valor_total, nf.finalidade, nf.tipo_operacao,
           nf.substitui_nota_id, nf.substituida_por_id,
           nf.data_emissao, nf.chave_acesso, nf.created_at, nf.pedido_id,
           p.nome as destinatario
    FROM notas_fiscais nf
    LEFT JOIN pessoas p ON p.id = nf.destinatario_id
    WHERE nf.tenant_id = ?
  `
  const params: unknown[] = [tenant.tenantId]
  if (tipo) { query += ' AND nf.tipo = ?'; params.push(tipo) }
  if (status) { query += ' AND nf.status = ?'; params.push(status) }
  if (pedidoId) { query += ' AND nf.pedido_id = ?'; params.push(pedidoId) }
  if (busca) { query += ' AND (p.nome LIKE ? OR CAST(nf.numero AS TEXT) LIKE ?)'; params.push(`%${busca}%`, `%${busca}%`) }
  query += ' ORDER BY nf.created_at DESC LIMIT 100'

  const { results } = await c.env.DB_SHARED.prepare(query).bind(...params).all()
  return c.json({ notas: results })
})

app.get('/notas/:id', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')

  const nota = await c.env.DB_SHARED.prepare(`
    SELECT nf.*, p.nome as destinatario, p.cpf_cnpj, p.email
    FROM notas_fiscais nf
    LEFT JOIN pessoas p ON p.id = nf.destinatario_id
    WHERE nf.id = ? AND nf.tenant_id = ?
  `).bind(id, tenant.tenantId).first()

  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)

  const { results: itens } = await c.env.DB_SHARED.prepare(`
    SELECT ni.*, pr.codigo as produto_codigo
    FROM nota_fiscal_itens ni
    LEFT JOIN produtos pr ON pr.id = ni.produto_id
    WHERE ni.nota_fiscal_id = ?
  `).bind(id).all()

  return c.json({ nota: { ...nota, itens } })
})

/** Histórico de eventos/transmissões da nota (error_logs vinculados à URL da tela). */
app.get('/notas/:id/eventos', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')

  const nota = await c.env.DB_SHARED
    .prepare(`SELECT id, tipo FROM notas_fiscais WHERE id = ? AND tenant_id = ?`)
    .bind(id, tenant.tenantId)
    .first<{ id: string; tipo: string }>()
  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)

  const { limit, offset, page } = parseListPagination(c)
  // Match por id da nota (cobre /faturamento/nfse/:id e /faturamento/nf-venda/:id).
  const like = `%${id}%`

  const countRow = await c.env.DB_SHARED
    .prepare(
      `SELECT COUNT(*) as c FROM error_logs WHERE tenant_id = ? AND url LIKE ?`,
    )
    .bind(tenant.tenantId, like)
    .first<{ c: number }>()
  const total = Number(countRow?.c ?? 0)

  const { results } = await c.env.DB_SHARED
    .prepare(
      `SELECT id, timestamp, friendly_message, technical, url, context, created_at
       FROM error_logs
       WHERE tenant_id = ? AND url LIKE ?
       ORDER BY created_at DESC, timestamp DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(tenant.tenantId, like, limit, offset)
    .all()

  return c.json({ events: results, total, page, limit, notaId: id, tipo: nota.tipo })
})

/** Contas a receber e lançamentos contábeis vinculados à nota. */
app.get('/notas/:id/financeiro', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')

  const nota = await c.env.DB_SHARED
    .prepare(`SELECT id, tipo, status FROM notas_fiscais WHERE id = ? AND tenant_id = ?`)
    .bind(id, tenant.tenantId)
    .first<{ id: string; tipo: string; status: string }>()
  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)

  const { results: contasReceber } = await c.env.DB_SHARED
    .prepare(
      `SELECT cr.id, cr.codigo, cr.descricao, cr.valor, cr.vencimento, cr.status,
              cr.parcela, cr.total_parcelas, cr.valor_pago, cr.data_pagamento,
              cr.categoria, cr.created_at, p.nome AS cliente
       FROM contas_receber cr
       LEFT JOIN pessoas p ON p.id = cr.pessoa_id
       WHERE cr.tenant_id = ? AND cr.nota_fiscal_id = ?
       ORDER BY cr.parcela ASC, cr.vencimento ASC`,
    )
    .bind(tenant.tenantId, id)
    .all()

  const { results: lancamentos } = await c.env.DB_SHARED
    .prepare(
      `SELECT lc.id, lc.numero, lc.data_lancamento, lc.historico, lc.origem_tipo,
              lc.status, lc.created_at
       FROM lancamentos_contabeis lc
       WHERE lc.tenant_id = ? AND lc.origem_id = ?
       ORDER BY lc.data_lancamento DESC, lc.numero DESC`,
    )
    .bind(tenant.tenantId, id)
    .all()

  return c.json({
    notaId: id,
    tipo: nota.tipo,
    statusNota: nota.status,
    contasReceber: contasReceber ?? [],
    lancamentos: lancamentos ?? [],
  })
})

const nfItemSchema = z.object({
  produtoId: z.string().uuid().optional(),
  servicoId: z.string().uuid().optional(),
  descricao: z.string().min(1),
  quantidade: z.number().positive(),
  valorUnitario: z.number().min(0),
  desconto: z.number().min(0).default(0),
  unidade: z.string().default('UN'),
  cfop: z.string().optional(),
  ncm: z.string().optional(),
  origem: z.coerce.number().int().min(0).max(8).optional(),
  icmsCst: z.string().optional(),
  icmsCsosn: z.string().optional(),
  icmsModalidadeBc: z.coerce.number().int().optional(),
  icmsBaseCalculo: z.number().optional(),
  icmsAliquota: z.number().optional(),
  icmsValor: z.number().optional(),
  icmsCreditoAliquota: z.number().optional(),
  icmsCreditoValor: z.number().optional(),
  pisCst: z.string().optional(),
  pisBaseCalculo: z.number().optional(),
  pisAliquota: z.number().optional(),
  pisValor: z.number().optional(),
  cofinsCst: z.string().optional(),
  cofinsBaseCalculo: z.number().optional(),
  cofinsAliquota: z.number().optional(),
  cofinsValor: z.number().optional(),
  ipiCst: z.string().optional(),
  ipiBaseCalculo: z.number().optional(),
  ipiAliquota: z.number().optional(),
  ipiValor: z.number().optional(),
})

const nfSchema = z.object({
  tipo: z.enum(['nfe', 'nfse']).default('nfe'),
  destinatarioId: z.string().uuid().optional(),
  /** Preenche empresa, filial e destinatário (se omitidos) a partir do pedido. */
  pedidoId: z.string().uuid().optional(),
  empresaId: z.string().uuid().optional(),
  filialId: z.string().uuid().optional(),
  naturezaOperacao: z.string().optional(),
  descricaoServico: z.string().optional(),
  aliquotaIss: z.number().min(0).max(100).optional(),
  codigoServico: z.string().optional(),
  observacoes: z.string().optional(),
  desconto: z.number().min(0).default(0),
  formaPagamento: z.string().max(2).optional(),
  modFrete: z.coerce.number().int().min(0).max(9).optional(),
  ambiente: z.coerce.number().int().min(1).max(2).optional(),
  modelo: z.coerce.number().int().optional(),
  serie: z.string().max(3).optional(),
  valorTroco: z.number().min(0).optional(),
  /** ide/indPres: 1 presencial, 2 internet, 3 teleatendimento, 5 presencial fora do estabelecimento, 9 outros. null = automático. */
  indPres: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().refine((n) => [1, 2, 3, 5, 9].includes(n), 'Presença do comprador inválida.').nullable().optional()),
  /** ide/indFinal: 1 consumidor final, 0 não. null = automático pelo destinatário. */
  indFinal: z.preprocess((v) => (v === '' ? null : v), z.coerce.number().int().min(0).max(1).nullable().optional()),
  /** NFS-e: NBS 2.0 (9 dígitos) e ISS retido pelo tomador; null = do serviço cadastrado. */
  nbs: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '')), z.string().regex(/^\d{9}$/, 'NBS com 9 dígitos.').nullable().optional()),
  issRetido: z.preprocess((v) => (v === '' || v == null ? null : v === true || v === 1 || v === '1' ? 1 : 0), z.number().int().min(0).max(1).nullable().optional()),
  itens: z.array(nfItemSchema).default([]),
})

/** Total de um item: `qtd × valor unitário − desconto`. */
function calcItemTotal(item: { quantidade: number; valorUnitario: number; desconto: number }): number {
  return item.quantidade * item.valorUnitario - (item.desconto ?? 0)
}

app.post('/notas', zValidator('json', nfSchema), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json')
  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  const uid = auditUserId(c)

  let empresaId: string | null = data.empresaId ?? null
  let filialId: string | null = data.filialId ?? null
  let pedidoId: string | null = data.pedidoId ?? null
  let destinatarioId: string | null = data.destinatarioId ?? null

  if (data.pedidoId) {
    const ped = await c.env.DB_SHARED
      .prepare(
        'SELECT empresa_id, filial_id, cliente_id FROM pedidos_venda WHERE id = ? AND tenant_id = ?',
      )
      .bind(data.pedidoId, tenant.tenantId)
      .first<{ empresa_id: string; filial_id: string; cliente_id: string }>()
    if (!ped) return c.json({ error: 'Pedido não encontrado.' }, 404)
    if (!empresaId) empresaId = ped.empresa_id
    if (!filialId) filialId = ped.filial_id
    if (!destinatarioId) destinatarioId = ped.cliente_id
  }

  if ((data.tipo === 'nfe' || data.tipo === 'nfse') && !empresaId) {
    const row = await c.env.DB_SHARED
      .prepare(
        `SELECT e.id AS empresa_id,
          (SELECT f.id FROM filiais f WHERE f.empresa_id = e.id AND f.tenant_id = e.tenant_id ORDER BY f.created_at LIMIT 1) AS filial_id
         FROM empresas e WHERE e.tenant_id = ? ORDER BY e.created_at LIMIT 1`,
      )
      .bind(tenant.tenantId)
      .first<{ empresa_id: string; filial_id: string | null }>()
    if (!empresaId && row?.empresa_id) empresaId = row.empresa_id
    if (data.tipo === 'nfe' && !filialId && row?.filial_id) filialId = row.filial_id
  }
  // Filial é opcional: sem filial a nota é emitida pela matriz. `prepareNfeEnvio`
  // e `validateNfeBeforeXml` já usam os dados da empresa como fallback do emitente.
  if (data.tipo === 'nfe' && !empresaId) {
    return c.json(
      { error: 'Cadastre a empresa em Configurações antes de criar NF-e.' },
      400,
    )
  }
  if (data.tipo === 'nfse' && !empresaId) {
    return c.json(
      { error: 'Cadastre a empresa em Configurações antes de criar NFS-e.' },
      400,
    )
  }

  let serieNf = data.serie ?? '1'
  let ambienteNf = data.ambiente ?? 2
  if (empresaId && data.tipo === 'nfe') {
    const em = await c.env.DB_SHARED
      .prepare('SELECT nfe_serie, nfe_ambiente FROM empresas WHERE id = ? AND tenant_id = ?')
      .bind(empresaId, tenant.tenantId)
      .first<{ nfe_serie: string | null; nfe_ambiente: number | null }>()
    if (em?.nfe_serie) serieNf = em.nfe_serie
    if (em?.nfe_ambiente != null) ambienteNf = em.nfe_ambiente
  }
  if (empresaId && data.tipo === 'nfse') {
    const em = await c.env.DB_SHARED
      .prepare(
        'SELECT nfse_serie, nfse_ambiente, nfse_codigo_servico_padrao FROM empresas WHERE id = ? AND tenant_id = ?',
      )
      .bind(empresaId, tenant.tenantId)
      .first<{
        nfse_serie: string | null
        nfse_ambiente: number | null
        nfse_codigo_servico_padrao: string | null
      }>()
    if (em?.nfse_serie) serieNf = em.nfse_serie
    if (em?.nfse_ambiente != null) ambienteNf = em.nfse_ambiente
    // Código de tributação: o informado na nota; senão o do serviço cadastrado no item; senão o padrão da empresa.
    if (!data.codigoServico) {
      const servicoId = data.itens.find((i) => i.servicoId)?.servicoId
      const sv = servicoId
        ? await c.env.DB_SHARED
            .prepare('SELECT c_trib_nac FROM servicos WHERE id = ? AND tenant_id = ?')
            .bind(servicoId, tenant.tenantId)
            .first<{ c_trib_nac: string | null }>()
        : null
      const padrao = sv?.c_trib_nac || em?.nfse_codigo_servico_padrao
      if (padrao) (data as { codigoServico?: string }).codigoServico = padrao
    }
  }

  let numero: number
  if (data.tipo === 'nfe' && empresaId) {
    const r = await c.env.DB_SHARED
      .prepare(
        `UPDATE empresas
         SET nfe_proximo_numero = COALESCE(NULLIF(nfe_proximo_numero, 0), 1) + 1
         WHERE id = ? AND tenant_id = ?
         RETURNING (nfe_proximo_numero - 1) AS num`,
      )
      .bind(empresaId, tenant.tenantId)
      .first<{ num: number }>()
    if (r?.num == null || !Number.isFinite(r.num) || r.num < 1) {
      return c.json({ error: 'Não foi possível reservar o número da NF-e na empresa.' }, 500)
    }
    numero = r.num
  } else {
    const last = await c.env.DB_SHARED
      .prepare(
        'SELECT numero FROM notas_fiscais WHERE tenant_id = ? AND tipo = ? ORDER BY created_at DESC LIMIT 1',
      )
      .bind(tenant.tenantId, data.tipo)
      .first<{ numero: number }>()
    numero = (last?.numero ?? 0) + 1
  }

  const valorProdutos = data.itens.reduce((s, i) => s + calcItemTotal(i), 0)
  const valorTotal = valorProdutos - (data.desconto ?? 0)
  const valorIss = data.aliquotaIss ? valorTotal * (data.aliquotaIss / 100) : null
  const modeloNf = data.modelo ?? 55
  const modFreteNf = data.modFrete ?? 9
  const valorTrocoNf = data.valorTroco ?? 0

  const stmts = [
    c.env.DB_SHARED.prepare(`
      INSERT INTO notas_fiscais
        (id, tenant_id, empresa_id, filial_id, pedido_id, tipo, numero, serie, destinatario_id, natureza_operacao,
         descricao_servico, aliquota_iss, valor_iss, codigo_servico,
         observacoes, valor_produtos, valor_desconto, valor_total, status,
         ambiente, modelo, forma_pagamento, mod_frete, valor_troco, ind_pres, ind_final, nbs, iss_retido,
         created_at, updated_at, created_by, updated_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'rascunho', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).bind(
      id,
      tenant.tenantId,
      empresaId,
      filialId,
      pedidoId,
      data.tipo,
      numero,
      serieNf,
      destinatarioId,
      data.naturezaOperacao ?? null,
      data.descricaoServico ?? null,
      data.aliquotaIss ?? null,
      valorIss,
      data.codigoServico ?? null,
      data.observacoes ?? null,
      valorProdutos,
      data.desconto,
      valorTotal,
      ambienteNf,
      modeloNf,
      data.formaPagamento ?? null,
      modFreteNf,
      valorTrocoNf,
      data.indPres ?? null,
      data.indFinal ?? null,
      data.nbs ?? null,
      data.issRetido ?? null,
      now,
      now,
      uid,
      uid,
    ),
  ]

  for (const item of data.itens) {
    const itemTotal = calcItemTotal(item)
    stmts.push(
      c.env.DB_SHARED.prepare(`
        INSERT INTO nota_fiscal_itens
          (id, nota_fiscal_id, tenant_id, produto_id, servico_id, descricao, quantidade, valor_unitario, desconto, valor_total,
           cfop, ncm, unidade, origem,
           icms_cst, icms_csosn, icms_modalidade_bc, icms_base_calculo, icms_aliquota, icms_valor, icms_credito_aliquota, icms_credito_valor,
           pis_cst, pis_base_calculo, pis_aliquota, pis_valor,
           cofins_cst, cofins_base_calculo, cofins_aliquota, cofins_valor,
           ipi_cst, ipi_base_calculo, ipi_aliquota, ipi_valor,
           created_at, updated_at, created_by, updated_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?)
      `).bind(
        crypto.randomUUID(), id, tenant.tenantId, item.produtoId ?? null, item.servicoId ?? null,
        item.descricao, item.quantidade, item.valorUnitario, item.desconto, itemTotal,
        item.cfop ?? null, item.ncm ?? null, item.unidade, item.origem ?? 0,
        item.icmsCst ?? null, item.icmsCsosn ?? null, item.icmsModalidadeBc ?? null,
        item.icmsBaseCalculo ?? null, item.icmsAliquota ?? null, item.icmsValor ?? null,
        item.icmsCreditoAliquota ?? null, item.icmsCreditoValor ?? null,
        item.pisCst ?? null, item.pisBaseCalculo ?? null, item.pisAliquota ?? null, item.pisValor ?? null,
        item.cofinsCst ?? null, item.cofinsBaseCalculo ?? null, item.cofinsAliquota ?? null, item.cofinsValor ?? null,
        item.ipiCst ?? null, item.ipiBaseCalculo ?? null, item.ipiAliquota ?? null, item.ipiValor ?? null,
        now, now, uid, uid,
      ),
    )
  }

  await c.env.DB_SHARED.batch(stmts)
  return c.json({ id, numero, message: 'Nota fiscal criada.' }, 201)
})

app.put('/notas/:id', zValidator('json', nfSchema.partial()), async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const data = c.req.valid('json')
  const now = new Date().toISOString()
  const uid = auditUserId(c)

  const nota = await c.env.DB_SHARED
    .prepare('SELECT status, valor_desconto, aliquota_iss FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(id, tenant.tenantId)
    .first<{ status: string; valor_desconto: number | null; aliquota_iss: number | null }>()

  if (!nota) return c.json({ error: 'Nota não encontrada.' }, 404)
  if (nota.status === 'emitida') return c.json({ error: 'Não é possível editar uma nota já emitida.' }, 400)
  if (nota.status === 'autorizada') return c.json({ error: 'Não é possível editar uma nota autorizada pela SEFAZ.' }, 400)
  if (nota.status === 'cancelada') return c.json({ error: 'Não é possível editar uma nota cancelada.' }, 400)

  const invalidateXml =
    nota.status === 'pendente_emissao' &&
    (data.itens !== undefined ||
      data.destinatarioId !== undefined ||
      data.desconto !== undefined ||
      data.naturezaOperacao !== undefined ||
      data.observacoes !== undefined ||
      data.empresaId !== undefined ||
      data.filialId !== undefined ||
      data.pedidoId !== undefined ||
      data.descricaoServico !== undefined ||
      data.aliquotaIss !== undefined ||
      data.codigoServico !== undefined ||
      data.formaPagamento !== undefined ||
      data.modFrete !== undefined ||
      data.ambiente !== undefined ||
      data.modelo !== undefined ||
      data.serie !== undefined ||
      data.valorTroco !== undefined ||
      data.indPres !== undefined ||
      data.indFinal !== undefined ||
      data.nbs !== undefined ||
      data.issRetido !== undefined)

  const stmts: ReturnType<typeof c.env.DB_SHARED.prepare>[] = []

  if (invalidateXml) {
    stmts.push(
      c.env.DB_SHARED
        .prepare(
          `UPDATE notas_fiscais SET chave_acesso = NULL, xml_path = NULL, data_emissao = NULL, transmissao_erro = NULL,
           transmissao_tentativas = 0, status = 'rascunho', updated_at = ?, updated_by = ?
           WHERE id = ? AND tenant_id = ?`,
        )
        .bind(now, uid, id, tenant.tenantId),
    )
  }

  if (data.itens !== undefined) {
    stmts.push(
      c.env.DB_SHARED.prepare('DELETE FROM nota_fiscal_itens WHERE nota_fiscal_id = ? AND tenant_id = ?')
        .bind(id, tenant.tenantId)
    )
    for (const item of data.itens) {
      const itemTotal = item.quantidade! * item.valorUnitario! - (item.desconto ?? 0)
      stmts.push(
        c.env.DB_SHARED.prepare(`
          INSERT INTO nota_fiscal_itens
            (id, nota_fiscal_id, tenant_id, produto_id, servico_id, descricao, quantidade, valor_unitario, desconto, valor_total,
             cfop, ncm, unidade, origem,
             icms_cst, icms_csosn, icms_modalidade_bc, icms_base_calculo, icms_aliquota, icms_valor, icms_credito_aliquota, icms_credito_valor,
             pis_cst, pis_base_calculo, pis_aliquota, pis_valor,
             cofins_cst, cofins_base_calculo, cofins_aliquota, cofins_valor,
             ipi_cst, ipi_base_calculo, ipi_aliquota, ipi_valor,
             created_at, updated_at, created_by, updated_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?,
            ?, ?, ?, ?)
        `).bind(
          crypto.randomUUID(), id, tenant.tenantId, item.produtoId ?? null, item.servicoId ?? null,
          item.descricao!, item.quantidade!, item.valorUnitario!, item.desconto ?? 0, itemTotal,
          item.cfop ?? null, item.ncm ?? null, item.unidade ?? 'UN', item.origem ?? 0,
          item.icmsCst ?? null, item.icmsCsosn ?? null, item.icmsModalidadeBc ?? null,
          item.icmsBaseCalculo ?? null, item.icmsAliquota ?? null, item.icmsValor ?? null,
          item.icmsCreditoAliquota ?? null, item.icmsCreditoValor ?? null,
          item.pisCst ?? null, item.pisBaseCalculo ?? null, item.pisAliquota ?? null, item.pisValor ?? null,
          item.cofinsCst ?? null, item.cofinsBaseCalculo ?? null, item.cofinsAliquota ?? null, item.cofinsValor ?? null,
          item.ipiCst ?? null, item.ipiBaseCalculo ?? null, item.ipiAliquota ?? null, item.ipiValor ?? null,
          now, now, uid, uid,
        ),
      )
    }
  }

  const fields = ['updated_at = ?', 'updated_by = ?']
  const vals: unknown[] = [now, uid]
  if (data.pedidoId !== undefined) { fields.push('pedido_id = ?'); vals.push(data.pedidoId) }
  if (data.empresaId !== undefined) { fields.push('empresa_id = ?'); vals.push(data.empresaId) }
  if (data.filialId !== undefined) { fields.push('filial_id = ?'); vals.push(data.filialId) }
  if (data.destinatarioId !== undefined) { fields.push('destinatario_id = ?'); vals.push(data.destinatarioId) }
  if (data.naturezaOperacao !== undefined) { fields.push('natureza_operacao = ?'); vals.push(data.naturezaOperacao) }
  if (data.descricaoServico !== undefined) { fields.push('descricao_servico = ?'); vals.push(data.descricaoServico) }
  if (data.aliquotaIss !== undefined) { fields.push('aliquota_iss = ?'); vals.push(data.aliquotaIss) }
  if (data.observacoes !== undefined) { fields.push('observacoes = ?'); vals.push(data.observacoes) }
  if (data.desconto !== undefined) { fields.push('valor_desconto = ?'); vals.push(data.desconto) }
  if (data.formaPagamento !== undefined) { fields.push('forma_pagamento = ?'); vals.push(data.formaPagamento) }
  if (data.modFrete !== undefined) { fields.push('mod_frete = ?'); vals.push(data.modFrete) }
  if (data.ambiente !== undefined) { fields.push('ambiente = ?'); vals.push(data.ambiente) }
  if (data.modelo !== undefined) { fields.push('modelo = ?'); vals.push(data.modelo) }
  if (data.serie !== undefined) { fields.push('serie = ?'); vals.push(data.serie) }
  if (data.valorTroco !== undefined) { fields.push('valor_troco = ?'); vals.push(data.valorTroco) }
  if (data.indPres !== undefined) { fields.push('ind_pres = ?'); vals.push(data.indPres) }
  if (data.indFinal !== undefined) { fields.push('ind_final = ?'); vals.push(data.indFinal) }
  if (data.nbs !== undefined) { fields.push('nbs = ?'); vals.push(data.nbs) }
  if (data.issRetido !== undefined) { fields.push('iss_retido = ?'); vals.push(data.issRetido) }

  // Totais: itens, desconto ou alíquota mudaram → recalcula (antes a nota seguia com o valor antigo
  // e a DPS/NF-e e o faturamento usavam esse valor).
  if (data.itens !== undefined || data.desconto !== undefined || data.aliquotaIss !== undefined) {
    let valorProdutos: number
    if (data.itens !== undefined) {
      valorProdutos = data.itens.reduce((acc, i) => acc + calcItemTotal({
        quantidade: i.quantidade!, valorUnitario: i.valorUnitario!, desconto: i.desconto ?? 0,
      }), 0)
    } else {
      const soma = await c.env.DB_SHARED
        .prepare('SELECT COALESCE(SUM(valor_total), 0) AS s FROM nota_fiscal_itens WHERE nota_fiscal_id = ? AND tenant_id = ?')
        .bind(id, tenant.tenantId)
        .first<{ s: number }>()
      valorProdutos = Number(soma?.s ?? 0)
    }
    const desconto = data.desconto ?? Number(nota.valor_desconto ?? 0)
    const aliquota = data.aliquotaIss ?? nota.aliquota_iss
    const valorTotal = valorProdutos - desconto
    fields.push('valor_produtos = ?', 'valor_total = ?', 'valor_iss = ?')
    vals.push(valorProdutos, valorTotal, aliquota ? valorTotal * (aliquota / 100) : null)
  }

  stmts.push(
    c.env.DB_SHARED.prepare(`UPDATE notas_fiscais SET ${fields.join(', ')} WHERE id = ? AND tenant_id = ?`)
      .bind(...vals, id, tenant.tenantId)
  )

  await c.env.DB_SHARED.batch(stmts)
  return c.json({ message: 'Nota atualizada.' })
})

app.delete('/notas/:id', async (c) => {
  const tenant = c.get('tenant')
  const nota = await c.env.DB_SHARED
    .prepare('SELECT status, protocolo_autorizacao FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(c.req.param('id'), tenant.tenantId).first<{ status: string; protocolo_autorizacao: string | null }>()

  if (nota?.status === 'emitida') return c.json({ error: 'Não é possível excluir uma nota emitida. Cancele-a primeiro.' }, 400)
  // Documento autorizado no Fisco é registro fiscal: nunca some do ERP (cancelado ou não).
  if (nota?.protocolo_autorizacao) {
    return c.json({ error: 'Nota autorizada no Fisco não pode ser excluída. Use "Cancelar" para registrar o evento.' }, 400)
  }

  await c.env.DB_SHARED.prepare('DELETE FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(c.req.param('id'), tenant.tenantId).run()

  return c.json({ message: 'Nota removida.' })
})

/**
 * Cancela a nota.
 *  - Sem autorização no Fisco (rascunho/rejeitada): só descarta no ERP.
 *  - Autorizada: registra o evento de cancelamento (NFS-e e101101 na Sefin Nacional;
 *    NF-e 110111 na SEFAZ) e só então marca como cancelada e estorna o faturamento
 *    (títulos em aberto, saídas de estoque e lançamento contábil).
 * Body: { motivo: string (15–255), cMotivo?: 1 | 2 | 9 (NFS-e) }
 */
app.post('/notas/:id/cancelar', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const body = await c.req.json<{ motivo?: string; cMotivo?: number }>().catch(() => ({}) as { motivo?: string; cMotivo?: number })
  const motivo = String(body.motivo ?? '').trim().replace(/\s+/g, ' ')
  const now = new Date().toISOString()
  const uid = auditUserId(c)
  const routePrefix = '/faturamento/nfse'

  let nota: NotaFiscalCiclo
  try {
    nota = await carregarNotaCiclo(c.env.DB_SHARED, tenant.tenantId, id)
  } catch (e) {
    return respostaErroCiclo(c, e)
  }
  const prefix = nota.tipo === 'nfse' ? routePrefix : '/faturamento/nf-venda'
  const rotulo = nota.tipo === 'nfse' ? 'NFS-e' : 'NF-e'

  if (nota.status === 'cancelada') return c.json({ error: 'Nota já está cancelada.' }, 400)

  if (!nota.protocolo_autorizacao) {
    await c.env.DB_SHARED
      .prepare(
        `UPDATE notas_fiscais SET status = 'cancelada', motivo_cancelamento = ?, data_cancelamento = ?,
           updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?`,
      )
      .bind(motivo || null, now, now, uid, id, tenant.tenantId)
      .run()
    return c.json({
      message: `${rotulo} descartada no ERP (não havia autorização no Fisco).`,
      fiscal: false,
    })
  }

  if (motivo.length < 15 || motivo.length > 255) {
    return c.json(
      { error: 'Informe a justificativa do cancelamento (15 a 255 caracteres). Ela vai para o Fisco.', code: 'MOTIVO_INVALIDO' },
      400,
    )
  }

  const baixados = await titulosComBaixa(c.env.DB_SHARED, tenant.tenantId, id)
  if (baixados.length > 0) {
    const lista = baixados.map((t) => (t.codigo ? `#${t.codigo}` : t.descricao)).join(', ')
    return c.json(
      {
        error: `Há títulos desta nota com recebimento registrado (${lista}). Estorne os recebimentos no Financeiro antes de cancelar.`,
        code: 'NOTA_TITULOS_BAIXADOS',
      },
      409,
    )
  }

  try {
    const cert = await carregarCertA1Nota(c.env, tenant.tenantId, nota)
    const tpAmb = tpAmbNota(nota)
    const chave = normalizarChave(nota.chave_acesso)

    let cancelada = false
    let jaCancelada = false
    let cStat = ''
    let xMotivo = ''
    let protocolo: string | null = null
    let xmlCancelamento: string | null = null
    let tecnico = ''

    if (nota.tipo === 'nfse') {
      if (!chaveNfseFormatoValido(chave)) {
        return c.json({ error: 'NFS-e sem chave de acesso do Sistema Nacional — use "Consultar situação" primeiro.' }, 400)
      }
      const adapter = getNfseAdapter(onlyDigits(nota.filial_cmun || nota.empresa_cmun || ''))
      const cMotivo = (body.cMotivo === 2 || body.cMotivo === 9 ? body.cMotivo : 1) as 1 | 2 | 9
      const r = await adapter.cancelar(c.env, tenant.tenantId, {
        ambiente: tpAmb,
        chaveAcesso: chave,
        cnpjAutor: cnpjEmitenteNota(nota),
        cMotivo,
        xMotivo: motivo,
        cert,
      })
      cancelada = r.cancelada
      jaCancelada = r.jaCancelada
      cStat = r.cStat
      xMotivo = r.xMotivo
      protocolo = r.protocolo
      xmlCancelamento = r.xmlEvento ?? (r.cancelada ? r.xmlPedido : null)
      tecnico = (r.xmlEvento || r.xMotivo).replace(/\s+/g, ' ').slice(0, 3500)
    } else if (nota.tipo === 'nfe') {
      if (!chaveDfeFormatoValido(chave)) return c.json({ error: 'NF-e sem chave de acesso.' }, 400)
      const r = await enviarCancelamentoNfe(c.env, tenant.tenantId, {
        tpAmb,
        ufEmitente: ufEmitenteNota(nota),
        chave,
        cnpj: cnpjEmitenteNota(nota),
        nProt: nota.protocolo_autorizacao,
        xJust: motivo,
        cert,
        servidor: servidorNota(nota),
      })
      cancelada = r.cancelada
      jaCancelada = r.jaCancelada
      cStat = r.cStat
      xMotivo = r.xMotivo
      protocolo = r.nProt
      xmlCancelamento = r.procEventoXml
      tecnico = r.rawSoap.replace(/\s+/g, ' ').slice(0, 3500)
    } else {
      return c.json({ error: 'Tipo de nota sem cancelamento fiscal.' }, 400)
    }

    await appendNotaEventoLog(c.env.DB_SHARED, {
      tenantId: tenant.tenantId,
      notaId: id,
      routePrefix: prefix,
      friendlyMessage: cancelada
        ? `${rotulo} cancelada no Fisco (${cStat}): ${xMotivo}`
        : `Cancelamento ${rotulo} recusado (${cStat}): ${xMotivo}`,
      technical: tecnico,
      context: cancelada ? `Cancelamento ${rotulo} (registrado)` : `Cancelamento ${rotulo} (rejeição)`,
    })

    if (!cancelada) {
      await c.env.DB_SHARED
        .prepare('UPDATE notas_fiscais SET cstat_ultimo = ?, xmotivo_ultimo = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
        .bind(cStat, xMotivo, now, id, tenant.tenantId)
        .run()
      return c.json({ error: `O Fisco não cancelou a ${rotulo}: ${cStat} — ${xMotivo}`, cStat, xMotivo }, 400)
    }

    const estorno = await registrarCancelamentoNota(c.env, {
      tenantId: tenant.tenantId,
      nota,
      motivo,
      protocolo,
      xmlCancelamento,
      cStat,
      xMotivo,
      userId: uid,
    })

    return c.json({
      message: jaCancelada
        ? `${rotulo} já estava cancelada no Fisco; ERP atualizado.`
        : `${rotulo} cancelada no Fisco e faturamento estornado.`,
      fiscal: true,
      jaCancelada,
      cStat,
      xMotivo,
      protocolo,
      estorno,
    })
  } catch (e) {
    if (e instanceof NotaCicloError) return respostaErroCiclo(c, e)
    const msg = e instanceof Error ? e.message : 'Erro ao cancelar a nota.'
    await appendNotaEventoLog(c.env.DB_SHARED, {
      tenantId: tenant.tenantId,
      notaId: id,
      routePrefix: prefix,
      friendlyMessage: msg.slice(0, 500),
      technical: msg,
      context: `Cancelamento ${rotulo} (exceção)`,
    })
    return c.json({ error: msg }, 400)
  }
})

/**
 * Consulta a situação da nota no Fisco e sincroniza o ERP:
 *  - recupera autorização cuja resposta se perdeu (timeout / ponte acordando);
 *  - detecta cancelamento feito fora do sistema.
 */
app.post('/notas/:id/consultar-situacao', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const now = new Date().toISOString()
  const uid = auditUserId(c)

  let nota: NotaFiscalCiclo
  try {
    nota = await carregarNotaCiclo(c.env.DB_SHARED, tenant.tenantId, id)
  } catch (e) {
    return respostaErroCiclo(c, e)
  }
  const prefix = nota.tipo === 'nfse' ? '/faturamento/nfse' : '/faturamento/nf-venda'
  const rotulo = nota.tipo === 'nfse' ? 'NFS-e' : 'NF-e'
  if (!c.env.R2_STORAGE) return c.json({ error: 'R2_STORAGE não configurado.' }, 503)

  try {
    const cert = await carregarCertA1Nota(c.env, tenant.tenantId, nota)
    const tpAmb = tpAmbNota(nota)
    let situacao: 'autorizada' | 'cancelada' | 'denegada' | 'nao_consta' | 'outra' = 'outra'
    let mensagem = ''
    let cStat = ''
    const alteracoes: string[] = []

    if (nota.tipo === 'nfse') {
      const adapter = getNfseAdapter(onlyDigits(nota.filial_cmun || nota.empresa_cmun || ''))
      let chave = normalizarChave(nota.chave_acesso)
      if (!chaveNfseFormatoValido(chave)) {
        if (!nota.xml_path) return c.json({ error: 'Gere a DPS antes de consultar.' }, 400)
        const dpsObj = await c.env.R2_STORAGE.get(nota.xml_path)
        const idDps = dpsObj ? extractDpsId(await dpsObj.text()) : null
        if (!idDps) return c.json({ error: 'Não foi possível ler o Id da DPS armazenada.' }, 400)
        const porDps = await adapter.consultarPorDps(c.env, tenant.tenantId, { idDps, ambiente: tpAmb, cert })
        if (!porDps.encontrada || !porDps.chaveAcesso) {
          situacao = 'nao_consta'
          mensagem = porDps.mensagem
        } else {
          chave = porDps.chaveAcesso
        }
      }
      if (chaveNfseFormatoValido(chave)) {
        const q = await adapter.consultarPorChave(c.env, tenant.tenantId, { chaveAcesso: chave, ambiente: tpAmb, cert })
        const canc = await adapter
          .consultarCancelamento(c.env, tenant.tenantId, { chaveAcesso: chave, ambiente: tpAmb, cert })
          .catch(() => null)
        situacao = canc?.cancelada ? 'cancelada' : q.encontrada ? 'autorizada' : 'nao_consta'
        mensagem = canc?.cancelada ? 'NFS-e cancelada no Sistema Nacional.' : q.mensagem
        cStat = canc?.cancelada ? '101101' : q.encontrada ? situacaoDaNfse(q.xmlNfse).cStat : String(q.httpStatus)

        if (situacao !== 'nao_consta' && !nota.protocolo_autorizacao) {
          await registrarAutorizacaoNota(c.env, {
            tenantId: tenant.tenantId,
            nota,
            protocolo: chave,
            chaveAcesso: chave,
            dhAutorizacao: q.dhProcessamento || now,
            xmlAutorizado: q.xmlNfse,
            cStat: situacaoDaNfse(q.xmlNfse).cStat,
            xMotivo: 'NFS-e localizada no Sistema Nacional (recuperada pela consulta).',
          })
          alteracoes.push('autorização recuperada')
        if (situacao === 'autorizada') {
          const fat = await faturarAposAutorizacao(c.env, { tenantId: tenant.tenantId, notaId: id, userId: uid })
          alteracoes.push(fat.ok ? 'faturada no ERP' : `faturamento no ERP falhou: ${fat.erro}`)
        }
          nota = await carregarNotaCiclo(c.env.DB_SHARED, tenant.tenantId, id)
        }
        if (situacao === 'cancelada' && nota.status !== 'cancelada') {
          await registrarCancelamentoNota(c.env, {
            tenantId: tenant.tenantId,
            nota,
            motivo: 'Cancelamento identificado na consulta ao Sistema Nacional.',
            protocolo: null,
            xmlCancelamento: canc?.xmlEvento ?? null,
            cStat,
            xMotivo: mensagem,
            userId: uid,
          })
          alteracoes.push('cancelamento sincronizado')
        }
      }
    } else if (nota.tipo === 'nfe') {
      const chave = normalizarChave(nota.chave_acesso)
      if (!chaveDfeFormatoValido(chave)) return c.json({ error: 'Gere o XML (chave de acesso) antes de consultar.' }, 400)
      const local = nota.xml_path ? await c.env.R2_STORAGE.get(nota.xml_path) : null
      const r = await consultarSituacaoNfe(c.env, tenant.tenantId, {
        tpAmb,
        ufEmitente: ufEmitenteNota(nota),
        chave,
        xmlAssinadoLocal: local ? await local.text() : null,
        cert,
        servidor: servidorNota(nota),
      })
      situacao = r.situacao
      mensagem = r.xMotivo
      // Resposta definitiva: o envio sem resposta deixou de ser dúvida.
      if (situacao !== 'outra') {
        await c.env.DB_SHARED.prepare('UPDATE notas_fiscais SET transmissao_sem_resposta = 0 WHERE id = ? AND tenant_id = ?').bind(id, tenant.tenantId).run()
      }
      cStat = r.cStat

      if ((situacao === 'autorizada' || situacao === 'cancelada') && !nota.protocolo_autorizacao && r.nProt) {
        await registrarAutorizacaoNota(c.env, {
          tenantId: tenant.tenantId,
          nota,
          protocolo: r.nProt,
          chaveAcesso: chave,
          dhAutorizacao: r.dhRecbto || now,
          xmlAutorizado: r.procNfeXml,
          cStat: '100',
          xMotivo: 'Autorizada (recuperada pela consulta de protocolo).',
        })
        alteracoes.push('autorização recuperada')
        if (situacao === 'autorizada') {
          const fat = await faturarAposAutorizacao(c.env, { tenantId: tenant.tenantId, notaId: id, userId: uid })
          alteracoes.push(fat.ok ? 'faturada no ERP' : `faturamento no ERP falhou: ${fat.erro}`)
        }
        nota = await carregarNotaCiclo(c.env.DB_SHARED, tenant.tenantId, id)
      }
      if (situacao === 'cancelada' && nota.status !== 'cancelada') {
        await registrarCancelamentoNota(c.env, {
          tenantId: tenant.tenantId,
          nota,
          motivo: 'Cancelamento identificado na consulta à SEFAZ.',
          protocolo: r.nProtCancelamento,
          xmlCancelamento: r.procEventoCancelamentoXml,
          cStat: r.cStat,
          xMotivo: r.xMotivo,
          userId: uid,
        })
        alteracoes.push('cancelamento sincronizado')
      }
    } else {
      return c.json({ error: 'Tipo de nota sem consulta fiscal.' }, 400)
    }

    await appendNotaEventoLog(c.env.DB_SHARED, {
      tenantId: tenant.tenantId,
      notaId: id,
      routePrefix: prefix,
      friendlyMessage:
        `Consulta ${rotulo}: ${situacao}${cStat ? ` (${cStat})` : ''}` +
        (alteracoes.length ? ` — ${alteracoes.join(', ')}` : ''),
      technical: mensagem.slice(0, 3500),
      context: `Consulta de situação ${rotulo}`,
    })

    return c.json({ situacao, cStat, mensagem, alteracoes, atualizada: alteracoes.length > 0 })
  } catch (e) {
    if (e instanceof NotaCicloError) return respostaErroCiclo(c, e)
    const msg = e instanceof Error ? e.message : 'Erro ao consultar a situação.'
    return c.json({ error: msg }, 400)
  }
})

/**
 * Envia XML + representação para impressão (DANFE/DANFSe) ao destinatário.
 * Body: { para?: string[] } — padrão: e-mail(s) do cadastro do destinatário.
 */
app.post('/notas/:id/enviar-email', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const body = await c.req.json<{ para?: string[] | string }>().catch(() => ({}) as { para?: string[] | string })
  const now = new Date().toISOString()

  const nota = await c.env.DB_SHARED
    .prepare(
      `SELECT nf.id, nf.tipo, nf.status, nf.numero, nf.serie, nf.chave_acesso, nf.protocolo_autorizacao,
              nf.xml_path, nf.valor_total, nf.data_emissao, nf.data_autorizacao, nf.empresa_id,
              p.nome AS dest_nome, p.email AS dest_email,
              e.razao_social, e.nome_fantasia, e.email AS empresa_email
       FROM notas_fiscais nf
       LEFT JOIN pessoas p ON p.id = nf.destinatario_id
       LEFT JOIN empresas e ON e.id = nf.empresa_id AND e.tenant_id = nf.tenant_id
       WHERE nf.id = ? AND nf.tenant_id = ?`,
    )
    .bind(id, tenant.tenantId)
    .first<{
      id: string
      tipo: string
      status: string
      numero: number | null
      serie: string | null
      chave_acesso: string | null
      protocolo_autorizacao: string | null
      xml_path: string | null
      valor_total: number | null
      data_emissao: string | null
      data_autorizacao: string | null
      empresa_id: string | null
      dest_nome: string | null
      dest_email: string | null
      razao_social: string | null
      nome_fantasia: string | null
      empresa_email: string | null
    }>()
  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)
  if (nota.tipo !== 'nfe' && nota.tipo !== 'nfse') return c.json({ error: 'Envio disponível para NF-e e NFS-e.' }, 400)
  if (!nota.protocolo_autorizacao) return c.json({ error: 'A nota ainda não foi autorizada no Fisco.' }, 400)
  if (nota.status === 'cancelada') return c.json({ error: 'Nota cancelada — não envie o documento ao cliente.' }, 400)
  if (!nota.xml_path || !c.env.R2_STORAGE) return c.json({ error: 'XML autorizado não disponível.' }, 404)

  const pedidos = Array.isArray(body.para) ? body.para.join(';') : body.para
  const para = parseEmailList(pedidos ?? nota.dest_email).slice(0, 5)
  if (para.length === 0) {
    return c.json(
      { error: 'Destinatário sem e-mail válido. Informe o e-mail ou cadastre-o na pessoa.', code: 'EMAIL_DESTINATARIO_AUSENTE' },
      400,
    )
  }

  const xmlObj = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!xmlObj) return c.json({ error: 'Arquivo XML não encontrado.' }, 404)
  const xml = await xmlObj.text()

  const rotulo = nota.tipo === 'nfse' ? 'NFSe' : 'NFe'
  const numero = String(Math.max(0, Number(nota.numero) || 0)).padStart(6, '0')
  const base = nota.chave_acesso ? `${rotulo}-${nota.chave_acesso}` : `${rotulo}-${numero}`
  const attachments: EmailAttachment[] = [
    { content: utf8ToBase64(xml), filename: `${base}.xml`, type: 'application/xml', disposition: 'attachment' },
  ]
  // Documento auxiliar oficial em PDF; a prévia HTML só entra se o PDF não puder ser gerado.
  const pdf = await pdfDoXml(nota, xml)
  if (pdf.ok) {
    attachments.push({ content: bytesParaBase64(pdf.pdf), filename: pdf.filename, type: 'application/pdf', disposition: 'attachment' })
  } else {
    const preview = await renderNotaPreviewHtml(c.env, tenant.tenantId, id)
    if (preview.ok) {
      attachments.push({
        content: utf8ToBase64(preview.html),
        filename: `${nota.tipo === 'nfse' ? 'DANFSe' : 'DANFE'}-${numero}.html`,
        type: 'text/html',
        disposition: 'attachment',
      })
    }
  }

  const emitenteNome = (nota.nome_fantasia || nota.razao_social || 'Emitente').trim()
  try {
    await sendNotaFiscalEmail(c.env, para, {
      tenantId: tenant.tenantId,
      tipo: nota.tipo as 'nfe' | 'nfse',
      numero,
      serie: nota.serie || '1',
      chaveAcesso: nota.chave_acesso,
      valorTotal: Number(nota.valor_total ?? 0),
      dataEmissao: nota.data_autorizacao || nota.data_emissao,
      emitenteNome,
      emitenteEmail: nota.empresa_email,
      destinatarioNome: nota.dest_nome,
      attachments,
    })
  } catch (e) {
    if (e instanceof EmailQuotaExceededError) return c.json({ error: e.message, code: e.code }, 403)
    const msg = e instanceof Error ? e.message : 'Falha ao enviar o e-mail.'
    return c.json({ error: `Falha ao enviar o e-mail: ${msg}` }, 502)
  }

  await c.env.DB_SHARED
    .prepare('UPDATE notas_fiscais SET email_enviado_em = ?, email_enviado_para = ?, updated_at = ? WHERE id = ? AND tenant_id = ?')
    .bind(now, para.join(', '), now, id, tenant.tenantId)
    .run()
  await appendNotaEventoLog(c.env.DB_SHARED, {
    tenantId: tenant.tenantId,
    notaId: id,
    routePrefix: nota.tipo === 'nfse' ? '/faturamento/nfse' : '/faturamento/nf-venda',
    friendlyMessage: `${nota.tipo === 'nfse' ? 'NFS-e' : 'NF-e'} enviada por e-mail para ${para.join(', ')}`,
    technical: attachments.map((a) => a.filename).join(', '),
    context: 'Envio ao destinatário',
  })

  return c.json({ message: `E-mail enviado para ${para.join(', ')}.`, para, enviadoEm: now })
})

// ─── Faturar nota (autorizada → emitida + baixa de estoque + parcelas) ───────
// Normalmente roda sozinho na autorização (transmitir); aqui fica o caminho manual
// para notas autorizadas antes dessa automação ou quando o faturamento automático falhou.
app.post('/notas/:id/faturar', async (c) => {
  const tenant = c.get('tenant')
  const body = await c.req.json<CondicaoPagamento>().catch(() => ({}) as CondicaoPagamento)
  try {
    const r = await faturarNotaNoErp(c.env, {
      tenantId: tenant.tenantId,
      notaId: c.req.param('id'),
      userId: auditUserId(c),
      condicao: body,
    })
    return c.json({
      message: 'Nota faturada com sucesso.',
      itens_baixados: r.itensBaixados,
      conta_receber_criada: r.parcelasCriadas > 0,
      parcelas_criadas: r.parcelasCriadas,
    })
  } catch (e) {
    return respostaErroCiclo(c, e)
  }
})

async function jsonPrepareNfeXml(c: Context<{ Bindings: Env }>) {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  if (!id) return c.json({ error: 'ID da nota inválido.' }, 400)
  const force = c.req.query('force') === '1'
  const devMode = c.env.NFE_DEV_MODE === '1'
  try {
    const r = await prepareNfeEnvio(c.env, tenant.tenantId, id, { devMode, force })
    return c.json({
      chaveAcesso: r.chaveAcesso,
      xmlPath: r.xmlPath,
      devMode: r.devMode,
      signed: r.signed,
      message: r.message,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro ao gerar XML.'
    const extra = e as { code?: string; errors?: unknown; layoutVersion?: string }
    if (extra?.code === 'NFE_XML_INVALID' && Array.isArray(extra.errors)) {
      return c.json(
        {
          error: msg,
          code: 'NFE_XML_INVALID',
          layoutVersion: extra.layoutVersion,
          errors: extra.errors,
        },
        400,
      )
    }
    return c.json({ error: msg }, 400)
  }
}

/**
 * Gera chave de acesso, monta XML NF-e 4.00, assina com A1 (se configurado) e grava no R2.
 * Fora de `NFE_DEV_MODE`, exige certificado A1 da empresa ou da filial da nota.
 *
 * Query: force=1 para regerar quando já existir chave/xml.
 * `NFE_DEV_MODE=1`: permite XML sem A1; com A1, assina normalmente.
 */
app.post('/notas/:id/preparar-xml', jsonPrepareNfeXml)

/**
 * Gera DPS (Sistema Nacional), assina com A1 e grava no R2.
 * Query: force=1 para regerar. `NFE_DEV_MODE=1` permite XML sem A1.
 */
app.post('/notas/:id/preparar-nfse', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  if (!id) return c.json({ error: 'ID da nota inválido.' }, 400)
  const force = c.req.query('force') === '1'
  const devMode = c.env.NFE_DEV_MODE === '1'
  try {
    const r = await prepareNfseEnvio(c.env, tenant.tenantId, id, { devMode, force })
    return c.json({
      xmlPath: r.xmlPath,
      signed: r.signed,
      adapter: r.adapter,
      numero: r.numero,
      serie: r.serie,
      message: r.message,
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro ao gerar NFS-e.'
    return c.json({ error: msg }, 400)
  }
})

/**
 * Transmite NFS-e ao Emissor Nacional via ponte mTLS.
 * Não fatura no ERP — isso continua em POST /faturar.
 */
app.post('/notas/:id/transmitir-nfse', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const now = new Date().toISOString()
  const bodyTx = await c.req.json<{ condicao?: CondicaoPagamento }>().catch(() => ({}) as { condicao?: CondicaoPagamento })

  const nota = await c.env.DB_SHARED
    .prepare(
      `SELECT nf.id, nf.tipo, nf.status, nf.xml_path, nf.ambiente, nf.empresa_id, nf.filial_id,
              nf.transmissao_tentativas, nf.protocolo_autorizacao,
              e.cnpj AS empresa_cnpj, e.codigo_municipio AS empresa_cmun,
              e.a1_r2_object_key AS empresa_a1_key,
              f.codigo_municipio AS filial_cmun, f.a1_r2_object_key AS filial_a1_key
       FROM notas_fiscais nf
       LEFT JOIN empresas e ON e.id = nf.empresa_id AND e.tenant_id = nf.tenant_id
       LEFT JOIN filiais f ON f.id = nf.filial_id AND f.tenant_id = nf.tenant_id
       WHERE nf.id = ? AND nf.tenant_id = ?`,
    )
    .bind(id, tenant.tenantId)
    .first<{
      id: string
      tipo: string
      status: string
      xml_path: string | null
      ambiente: number | null
      empresa_id: string | null
      filial_id: string | null
      transmissao_tentativas: number | null
      protocolo_autorizacao: string | null
      empresa_cnpj: string | null
      empresa_cmun: string | null
      empresa_a1_key: string | null
      filial_cmun: string | null
      filial_a1_key: string | null
    }>()

  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)
  if (nota.tipo !== 'nfse') {
    return c.json({ error: 'Transmissão municipal disponível apenas para NFS-e.' }, 400)
  }
  if (nota.status === 'cancelada') return c.json({ error: 'Nota cancelada.' }, 400)
  if (nota.protocolo_autorizacao) {
    return c.json({ error: 'Nota já possui protocolo/número de autorização municipal.' }, 400)
  }
  if (!nota.xml_path) {
    return c.json({ error: 'Gere o XML/DPS antes de transmitir (Preparar NFS-e).' }, 400)
  }
  if (!c.env.R2_STORAGE) return c.json({ error: 'R2_STORAGE não configurado.' }, 503)
  if (!c.env.CERT_BLOB_SECRET?.trim()) {
    return c.json({ error: 'CERT_BLOB_SECRET não configurado — impossível usar o certificado A1.' }, 503)
  }

  try {
    await assertFiscalDocQuotaAvailable(c.env.DB_SHARED, tenant.tenantId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Cota mensal esgotada.'
    const code = e instanceof FiscalQuotaExceededError ? e.code : 'NFE_QUOTA_EXCEEDED'
    return c.json({ error: msg, code }, 403)
  }

  const cMun = onlyDigits(nota.filial_cmun || nota.empresa_cmun || '')
  let adapter
  try {
    adapter = getNfseAdapter(cMun)
  } catch (e) {
    return c.json({ error: e instanceof Error ? e.message : 'Adapter NFS-e indisponível.' }, 400)
  }

  const obj = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!obj) return c.json({ error: 'Arquivo XML/DPS não encontrado no armazenamento.' }, 404)
  const xmlAssinado = await obj.text()
  if (!/<(?:[\w.-]+:)?Signature\b/i.test(xmlAssinado) && c.env.NFE_DEV_MODE !== '1') {
    return c.json(
      { error: 'XML/DPS sem assinatura digital. Envie o certificado A1 e regenere.' },
      400,
    )
  }

  let a1ObjectKey: string | null = null
  let decryptScope = nota.empresa_id || ''
  if (nota.filial_id && nota.filial_a1_key) {
    a1ObjectKey = nota.filial_a1_key
    decryptScope = `filial:${nota.filial_id}`
  } else if (nota.empresa_a1_key) {
    a1ObjectKey = nota.empresa_a1_key
    decryptScope = nota.empresa_id || ''
  }
  if (!a1ObjectKey || !decryptScope) {
    return c.json(
      { error: 'Certificado A1 não configurado para a empresa/filial. Envie o .pfx em Configurações.' },
      400,
    )
  }

  const tent = Number(nota.transmissao_tentativas ?? 0) + 1
  const tpAmb = (nota.ambiente === 1 ? 1 : 2) as 1 | 2

  try {
    const certObj = await c.env.R2_STORAGE.get(a1ObjectKey)
    if (!certObj) {
      return c.json({ error: 'Arquivo do certificado A1 não encontrado no armazenamento.' }, 404)
    }
    const bundle = await decryptA1Bundle(
      c.env.CERT_BLOB_SECRET,
      tenant.tenantId,
      decryptScope,
      await certObj.arrayBuffer(),
    )

    const transmitInput = {
      xmlAssinado,
      ambiente: tpAmb,
      cnpjPrestador: normalizarCnpj(nota.empresa_cnpj),
      cert: { pfxBytes: bundle.pfxBytes, password: bundle.password },
    }
    const certNfse = { pfxBytes: bundle.pfxBytes, password: bundle.password }
    let r: NfseTransmitResult
    try {
      r = await adapter.transmitir(c.env, tenant.tenantId, transmitInput)
    } catch (err) {
      // Resposta perdida (timeout/ponte): a DPS pode ter sido processada mesmo assim.
      const rec = await recuperarNfsePorDps(c.env, tenant.tenantId, adapter, xmlAssinado, tpAmb, certNfse)
      if (!rec) throw err
      r = rec
    }

    // E0120: o município não tem registro complementar do prestador no CNC, então a IM é proibida.
    if (!r.autorizada && r.cStat === 'E0120' && /<(?:[\w.-]+:)?IM>/.test(xmlAssinado)) {
      const prep = await prepareNfseEnvio(c.env, tenant.tenantId, id, {
        devMode: c.env.NFE_DEV_MODE === '1',
        force: true,
        omitIm: true,
      })
      const semIm = await c.env.R2_STORAGE.get(prep.xmlPath)
      if (semIm) {
        r = await adapter.transmitir(c.env, tenant.tenantId, { ...transmitInput, xmlAssinado: await semIm.text() })
      }
    }

    // Rejeição pode ser "DPS já existe" de um envio anterior cuja resposta se perdeu.
    if (!r.autorizada) {
      const rec = await recuperarNfsePorDps(c.env, tenant.tenantId, adapter, xmlAssinado, tpAmb, certNfse)
      if (rec) r = rec
    }

    let procPath: string | null = null
    if (r.xmlRetorno && r.autorizada) {
      procPath = `tenants/${tenant.tenantId}/nfse/${id}-autorizada.xml`
      await c.env.R2_STORAGE.put(procPath, r.xmlRetorno, {
        httpMetadata: { contentType: 'application/xml' },
      })
    }

    let nextStatus = nota.status
    if (r.autorizada && nota.status !== 'emitida') nextStatus = 'autorizada'

    await c.env.DB_SHARED
      .prepare(
        `UPDATE notas_fiscais SET
          cstat_ultimo = ?,
          xmotivo_ultimo = ?,
          protocolo_autorizacao = COALESCE(?, protocolo_autorizacao),
          data_autorizacao = COALESCE(?, data_autorizacao),
          chave_acesso = COALESCE(?, chave_acesso),
          xml_path = COALESCE(?, xml_path),
          transmissao_tentativas = ?,
          transmissao_erro = ?,
          status = ?,
          updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .bind(
        r.cStat,
        r.xMotivo,
        r.autorizada ? r.protocolo : null,
        r.autorizada ? r.dhRecbto || now : null,
        r.autorizada ? r.chaveAcesso : null,
        procPath,
        tent,
        r.autorizada ? null : `NFS-e ${r.cStat}: ${r.xMotivo}`,
        nextStatus,
        now,
        id,
        tenant.tenantId,
      )
      .run()

    await appendNotaEventoLog(c.env.DB_SHARED, {
      tenantId: tenant.tenantId,
      notaId: id,
      routePrefix: '/faturamento/nfse',
      friendlyMessage: r.autorizada
        ? `NFS-e autorizada (${r.cStat}): ${r.xMotivo || 'OK'}`
        : `NFS-e ${r.cStat}: ${r.xMotivo}`,
      technical: (r.xmlRetorno || '').replace(/\s+/g, ' ').slice(0, 3500),
      context: r.autorizada ? 'Emissor Nacional NFS-e (autorizada)' : 'Emissor Nacional NFS-e (rejeição)',
    })

    if (!r.autorizada) {
      return c.json(
        {
          error: `Emissor Nacional rejeitou: ${r.cStat} — ${r.xMotivo}`,
          cStat: r.cStat,
          xMotivo: r.xMotivo,
          autorizada: false,
          adapter: adapter.kind,
        },
        400,
      )
    }

    await incrementFiscalDocUsoMes(c.env.DB_SHARED, tenant.tenantId)

    // Autorizada → fatura no ERP na mesma operação (nenhuma nota fica sem financeiro).
    const fat = await faturarAposAutorizacao(c.env, {
      tenantId: tenant.tenantId,
      notaId: id,
      userId: auditUserId(c),
      condicao: bodyTx.condicao,
    })
    await logFaturamentoAutomatico(c.env, tenant.tenantId, id, '/faturamento/nfse', 'NFS-e', fat)

    return c.json({
      message: fat.ok
        ? 'NFS-e autorizada no Emissor Nacional e faturada no ERP.'
        : 'NFS-e autorizada no Emissor Nacional, mas o faturamento no ERP falhou — use "Faturar no ERP".',
      autorizada: true,
      cStat: r.cStat,
      xMotivo: r.xMotivo,
      protocolo: r.protocolo,
      chaveAcesso: r.chaveAcesso,
      dataAutorizacao: r.dhRecbto,
      status: fat.ok ? 'emitida' : nextStatus,
      adapter: adapter.kind,
      xmlPath: procPath,
      faturamento: fat.ok
        ? {
            ok: true,
            parcelasCriadas: fat.resultado.parcelasCriadas,
            itensBaixados: fat.resultado.itensBaixados,
            ...(fat.resultado.substituicao ? { substituicao: fat.resultado.substituicao } : {}),
          }
        : { ok: false, erro: fat.erro },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro ao transmitir NFS-e.'
    await c.env.DB_SHARED
      .prepare(
        `UPDATE notas_fiscais SET
          transmissao_tentativas = ?,
          transmissao_erro = ?,
          updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .bind(tent, msg.slice(0, 500), now, id, tenant.tenantId)
      .run()
    await appendNotaEventoLog(c.env.DB_SHARED, {
      tenantId: tenant.tenantId,
      notaId: id,
      routePrefix: '/faturamento/nfse',
      friendlyMessage: msg.slice(0, 500),
      technical: msg,
      context: 'Emissor Nacional NFS-e (exceção)',
    })
    return c.json({ error: msg }, 400)
  }
})

/**
 * Confronta o XML armazenado com regras locais de leiaute (NF-e 4.00 ou NFS-e Nacional),
 * sem transmitir à SEFAZ/Emissor Nacional.
 */
app.post('/notas/:id/validar-xml', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  if (!id) return c.json({ error: 'ID da nota inválido.' }, 400)

  const nota = await c.env.DB_SHARED
    .prepare(
      `SELECT id, tipo, xml_path, chave_acesso FROM notas_fiscais WHERE id = ? AND tenant_id = ?`,
    )
    .bind(id, tenant.tenantId)
    .first<{ id: string; tipo: string; xml_path: string | null; chave_acesso: string | null }>()

  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)
  if (nota.tipo !== 'nfe' && nota.tipo !== 'nfse') {
    return c.json({ error: 'Validação de leiaute disponível para NF-e e NFS-e.' }, 400)
  }
  if (!nota.xml_path) {
    return c.json(
      {
        error: 'Gere o XML antes de validar (Preparar XML/DPS).',
        ok: false,
        errors: [{ path: '/', message: 'XML ainda não gerado.' }],
      },
      400,
    )
  }
  if (!c.env.R2_STORAGE) return c.json({ error: 'R2_STORAGE não configurado.' }, 503)

  const obj = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!obj) return c.json({ error: 'Arquivo XML não encontrado no armazenamento.' }, 404)
  const xml = await obj.text()
  const hasSig = /<(?:[\w.-]+:)?Signature\b/i.test(xml)

  if (nota.tipo === 'nfse') {
    const errors: Array<{ path: string; message: string }> = []
    const hasInfDps = /<(?:[\w.-]+:)?infDPS\b/i.test(xml)
    const hasInfNfse = /<(?:[\w.-]+:)?infNFSe\b/i.test(xml)
    if (!hasInfDps && !hasInfNfse) {
      errors.push({
        path: '/DPS',
        message: 'Estrutura esperada de DPS/NFS-e nacional não encontrada.',
      })
    }
    if (!hasSig) {
      errors.push({
        path: '/DPS/Signature',
        message: 'Assinatura digital XML-DSig ausente — necessária para transmitir ao Emissor Nacional.',
      })
    }
    const ok = errors.length === 0
    return c.json({
      ok,
      layoutVersion: 'nfse-nacional',
      chaveAcesso: nota.chave_acesso,
      signed: hasSig,
      errors,
      message: ok
        ? 'XML com estrutura válida para NFS-e nacional (confrontação local).'
        : `Encontrado(s) ${errors.length} problema(s) na estrutura NFS-e nacional.`,
    })
  }

  const result = validateNfeXmlDocumento(xml)
  if (!hasSig) {
    result.errors.push({
      path: '/NFe/Signature',
      message: 'Assinatura digital ausente — necessário para transmitir à SEFAZ.',
    })
    result.ok = false
  }

  return c.json({
    ok: result.ok,
    layoutVersion: result.layoutVersion,
    chaveAcesso: nota.chave_acesso,
    signed: hasSig,
    errors: result.errors,
    message: result.ok
      ? `XML conforme leiaute ${result.layoutVersion} (confrontação local).`
      : `Encontrado(s) ${result.errors.length} problema(s) no leiaute ${result.layoutVersion}.`,
  })
})

/**
 * Transmite XML assinado à SEFAZ (NFeAutorizacao4) via ponte mTLS `sefaz-dfe`.
 * Não fatura no ERP — isso continua em POST /faturar.
 */
app.post('/notas/:id/transmitir', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')
  const now = new Date().toISOString()
  const bodyTx = await c.req.json<{ condicao?: CondicaoPagamento }>().catch(() => ({}) as { condicao?: CondicaoPagamento })

  let nota = await c.env.DB_SHARED
    .prepare(
      `SELECT nf.id, nf.tipo, nf.status, nf.xml_path, nf.chave_acesso, nf.ambiente, COALESCE(nf.modelo, 55) AS modelo,
              nf.empresa_id, nf.filial_id, nf.transmissao_tentativas, nf.protocolo_autorizacao,
              e.nfe_contingencia_inicio AS empresa_contingencia_inicio,
              e.uf AS empresa_uf, e.a1_r2_object_key AS empresa_a1_key,
              f.uf AS filial_uf, f.a1_r2_object_key AS filial_a1_key
       FROM notas_fiscais nf
       LEFT JOIN empresas e ON e.id = nf.empresa_id AND e.tenant_id = nf.tenant_id
       LEFT JOIN filiais f ON f.id = nf.filial_id AND f.tenant_id = nf.tenant_id
       WHERE nf.id = ? AND nf.tenant_id = ?`,
    )
    .bind(id, tenant.tenantId)
    .first<{
      id: string
      tipo: string
      status: string
      xml_path: string | null
      chave_acesso: string | null
      ambiente: number | null
      modelo: number
      empresa_id: string | null
      filial_id: string | null
      transmissao_tentativas: number | null
      protocolo_autorizacao: string | null
      empresa_contingencia_inicio: string | null
      empresa_uf: string | null
      empresa_a1_key: string | null
      filial_uf: string | null
      filial_a1_key: string | null
    }>()

  if (!nota) return c.json({ error: 'Nota fiscal não encontrada.' }, 404)
  if (nota.tipo !== 'nfe') return c.json({ error: 'Transmissão SEFAZ disponível apenas para NF-e.' }, 400)
  if (nota.status === 'cancelada') return c.json({ error: 'Nota cancelada.' }, 400)
  if (nota.protocolo_autorizacao) {
    return c.json({ error: 'Nota já possui protocolo de autorização SEFAZ.' }, 400)
  }
  if (!nota.xml_path || !nota.chave_acesso) {
    return c.json(
      { error: 'Gere e assine o XML antes de transmitir (Preparar XML).' },
      400,
    )
  }
  if (!c.env.R2_STORAGE) {
    return c.json({ error: 'R2_STORAGE não configurado.' }, 503)
  }

  // A empresa entrou ou saiu da contingência depois de gerar o XML: gera de novo com o tpEmis certo
  // (o prepare cuida do número quando o envio anterior ficou sem resposta).
  const ufNota = (nota.filial_uf || nota.empresa_uf || 'SP').trim().toUpperCase()
  const tpEmisDesejado = nota.empresa_contingencia_inicio && Number(nota.modelo) === 55 ? tpEmisSvc(ufNota) : 1
  if (tpEmisDaChave(nota.chave_acesso) !== tpEmisDesejado) {
    try {
      await prepareNfeEnvio(c.env, tenant.tenantId, id, { devMode: c.env.NFE_DEV_MODE === '1', force: true })
    } catch (e) {
      return c.json({ error: e instanceof Error ? e.message : 'Erro ao gerar o XML para a contingência.' }, 400)
    }
    const nova = await c.env.DB_SHARED
      .prepare('SELECT xml_path, chave_acesso FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
      .bind(id, tenant.tenantId)
      .first<{ xml_path: string | null; chave_acesso: string | null }>()
    nota = { ...nota, xml_path: nova?.xml_path ?? null, chave_acesso: nova?.chave_acesso ?? null }
    if (!nota.xml_path || !nota.chave_acesso) return c.json({ error: 'Não foi possível gerar o XML de novo.' }, 400)
  }

  try {
    await assertFiscalDocQuotaAvailable(c.env.DB_SHARED, tenant.tenantId)
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Cota mensal esgotada.'
    const code = e instanceof FiscalQuotaExceededError ? e.code : 'NFE_QUOTA_EXCEEDED'
    return c.json({ error: msg, code }, 403)
  }

  const obj = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!obj) return c.json({ error: 'Arquivo XML não encontrado no armazenamento.' }, 404)
  const xmlAssinado = await obj.text()
  // Aceita Signature com ou sem prefixo de namespace (ex.: ds:Signature)
  if (!/<(?:[\w.-]+:)?Signature\b/i.test(xmlAssinado)) {
    return c.json(
      { error: 'XML sem assinatura digital. Envie o certificado A1 e regenere o XML.' },
      400,
    )
  }

  const schemaCheck = validateNfeXmlDocumento(xmlAssinado)
  if (!schemaCheck.ok) {
    const first = schemaCheck.errors[0]
    const detail = first ? ` ${first.path}: ${first.message}` : ''
    return c.json(
      {
        error: `XML inválido no leiaute ${schemaCheck.layoutVersion} — clique em Gerar/Regerar XML e valide de novo antes de transmitir.${detail}`,
        code: 'NFE_XML_INVALID',
        layoutVersion: schemaCheck.layoutVersion,
        errors: schemaCheck.errors,
      },
      400,
    )
  }

  const tpAmb = (nota.ambiente === 1 ? 1 : 2) as 1 | 2
  const ufEmitente = (nota.filial_uf || nota.empresa_uf || 'SP').trim().toUpperCase()
  const tent = Number(nota.transmissao_tentativas ?? 0) + 1
  /** true enquanto o lote está na Sefaz: uma exceção aí = envio sem resposta. */
  let enviando = false

  if (!c.env.CERT_BLOB_SECRET?.trim()) {
    return c.json({ error: 'CERT_BLOB_SECRET não configurado — impossível usar o certificado A1.' }, 503)
  }

  let a1ObjectKey: string | null = null
  let decryptScope = nota.empresa_id || ''
  if (nota.filial_id && nota.filial_a1_key) {
    a1ObjectKey = nota.filial_a1_key
    decryptScope = `filial:${nota.filial_id}`
  } else if (nota.empresa_a1_key) {
    a1ObjectKey = nota.empresa_a1_key
    decryptScope = nota.empresa_id || ''
  }
  if (!a1ObjectKey || !decryptScope) {
    return c.json(
      { error: 'Certificado A1 não configurado para a empresa/filial. Envie o .pfx em Configurações.' },
      400,
    )
  }

  try {
    const certObj = await c.env.R2_STORAGE.get(a1ObjectKey)
    if (!certObj) {
      return c.json({ error: 'Arquivo do certificado A1 não encontrado no armazenamento.' }, 404)
    }
    const bundle = await decryptA1Bundle(
      c.env.CERT_BLOB_SECRET,
      tenant.tenantId,
      decryptScope,
      await certObj.arrayBuffer(),
    )

    const certNfe = { pfxBytes: bundle.pfxBytes, password: bundle.password }
    // Nota do SVC com a contingência ainda ativa: a consulta de recuperação vai ao SVC.
    const servidorConsulta = servidorNota({ tp_emis: tpEmisDaChave(nota.chave_acesso), empresa_contingencia_inicio: nota.empresa_contingencia_inicio })
    const chaveTx = nota.chave_acesso
    const recuperar = () =>
      recuperarNfePorConsulta(c.env, tenant.tenantId, {
        tpAmb,
        ufEmitente,
        chave: chaveTx,
        xmlAssinado,
        cert: certNfe,
        servidor: servidorConsulta,
      })
    let r: AutorizacaoNfeResult
    enviando = true
    try {
      r = await enviarNfeAutorizacao(c.env, tenant.tenantId, {
        tpAmb,
        ufEmitente,
        xmlAssinado,
        idLote: String(Date.now()).slice(-15),
        cert: certNfe,
      })
    } catch (err) {
      // Resposta perdida (timeout/ponte): a SEFAZ pode ter autorizado mesmo assim.
      const rec = await recuperar()
      if (!rec) throw err
      r = rec
    }
    enviando = false
    // 204 = duplicidade (já autorizada num envio anterior); 103/105 = lote ainda em processamento.
    if (!r.autorizada && NFE_CSTAT_CONSULTAR.has(r.cStat)) {
      const rec = await recuperar()
      if (rec) r = rec
    }

    let procPath: string | null = null
    if (r.procNfeXml && r.autorizada) {
      procPath = `tenants/${tenant.tenantId}/nfe/${nota.chave_acesso}-procNFe.xml`
      await c.env.R2_STORAGE.put(procPath, r.procNfeXml, {
        httpMetadata: { contentType: 'application/xml' },
      })
    }

    // Status: se já faturada no ERP, mantém emitida; senão → autorizada
    let nextStatus = nota.status
    if (r.autorizada) {
      if (nota.status !== 'emitida') nextStatus = 'autorizada'
      await incrementFiscalDocUsoMes(c.env.DB_SHARED, tenant.tenantId)
    }

    await c.env.DB_SHARED
      .prepare(
        `UPDATE notas_fiscais SET
          cstat_ultimo = ?,
          xmotivo_ultimo = ?,
          protocolo_autorizacao = COALESCE(?, protocolo_autorizacao),
          data_autorizacao = COALESCE(?, data_autorizacao),
          xml_path = COALESCE(?, xml_path),
          transmissao_tentativas = ?,
          transmissao_erro = ?,
          transmissao_sem_resposta = 0,
          status = ?,
          updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .bind(
        r.cStat,
        r.xMotivo,
        r.autorizada ? r.nProt : null,
        r.autorizada ? r.dhRecbto || now : null,
        procPath,
        tent,
        r.autorizada ? null : `SEFAZ ${r.cStat}: ${r.xMotivo}`,
        nextStatus,
        now,
        id,
        tenant.tenantId,
      )
      .run()

    if (!r.autorizada) {
      const dica = tpEmisDesejado !== 1 ? explicarRejeicaoSvc(r.cStat) : null
      return c.json(
        {
          error: `${tpEmisDesejado !== 1 ? nomeServidor(tpEmisDesejado) : 'SEFAZ'} rejeitou ou não autorizou: ${r.cStat} — ${r.xMotivo}${dica ? `. ${dica}` : ''}`,
          cStat: r.cStat,
          xMotivo: r.xMotivo,
          autorizada: false,
        },
        400,
      )
    }

    // Autorizada → fatura no ERP na mesma operação (estoque + financeiro + contábil).
    const fat = await faturarAposAutorizacao(c.env, {
      tenantId: tenant.tenantId,
      notaId: id,
      userId: auditUserId(c),
      condicao: bodyTx.condicao,
    })
    await logFaturamentoAutomatico(c.env, tenant.tenantId, id, '/faturamento/nf-venda', 'NF-e', fat)

    return c.json({
      message: fat.ok
        ? 'NF-e autorizada pela SEFAZ e faturada no ERP.'
        : 'NF-e autorizada pela SEFAZ, mas o faturamento no ERP falhou — use "Faturar no ERP".',
      autorizada: true,
      cStat: r.cStat,
      xMotivo: r.xMotivo,
      protocolo: r.nProt,
      dataAutorizacao: r.dhRecbto,
      status: fat.ok ? 'emitida' : nextStatus,
      procNfePath: procPath,
      faturamento: fat.ok
        ? {
            ok: true,
            parcelasCriadas: fat.resultado.parcelasCriadas,
            itensBaixados: fat.resultado.itensBaixados,
            ...(fat.resultado.devolucao ? { devolucao: fat.resultado.devolucao } : {}),
          }
        : { ok: false, erro: fat.erro },
    })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro ao transmitir à SEFAZ.'
    await c.env.DB_SHARED
      .prepare(
        `UPDATE notas_fiscais SET
          transmissao_tentativas = ?,
          transmissao_erro = ?,
          transmissao_sem_resposta = CASE WHEN ? = 1 THEN 1 ELSE transmissao_sem_resposta END,
          updated_at = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .bind(tent, msg.slice(0, 500), enviando ? 1 : 0, now, id, tenant.tenantId)
      .run()
    // Sem resposta: a Sefaz pode ter autorizado. A nota fica marcada para conferir.
    const dica = enviando
      ? tpEmisDesejado === 1
        ? ' A Sefaz não respondeu. Veja o status do serviço em Contingência NF-e: se ela estiver fora e o SVC estiver ativo, entre em contingência e transmita de novo.'
        : ` O ${nomeServidor(tpEmisDesejado)} não respondeu: tente de novo em instantes.`
      : ''
    return c.json({ error: msg + dica, semResposta: enviando }, 400)
  }
})

// GET XML (NF-e / NFS-e)
app.get('/notas/:id/xml', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')

  const nota = await c.env.DB_SHARED
    .prepare(
      `SELECT xml_path, chave_acesso, tipo, numero, serie, protocolo_autorizacao
       FROM notas_fiscais WHERE id = ? AND tenant_id = ?`,
    )
    .bind(id, tenant.tenantId)
    .first<{
      xml_path: string | null
      chave_acesso: string | null
      tipo: string
      numero: number | null
      serie: string | null
      protocolo_autorizacao: string | null
    }>()

  if (!nota?.xml_path) return c.json({ error: 'XML não disponível. Gere o XML/DPS primeiro.' }, 404)

  if (!c.env.R2_STORAGE) return c.json({ error: 'Armazenamento não configurado.' }, 503)
  const object = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!object) return c.json({ error: 'Arquivo XML não encontrado.' }, 404)

  const xml = await object.text()
  const n = String(Math.max(0, Number(nota.numero) || 0)).padStart(6, '0')
  const serie = (nota.serie || '1').replace(/[^\w.-]/g, '').slice(0, 10) || '1'
  let filename = `nota-${id}.xml`
  if (nota.chave_acesso) {
    filename = `${nota.chave_acesso}.xml`
  } else if (nota.tipo === 'nfse') {
    const proto = (nota.protocolo_autorizacao || '').replace(/[^\w.-]/g, '').slice(0, 24)
    filename = proto ? `NFSe-${n}-${serie}-${proto}.xml` : `NFSe-${n}-${serie}.xml`
  }

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
})

/** JSON: valida digest + RSA da assinatura XML-DSig contra o XML armazenado. */
app.get('/notas/:id/verificacao-assinatura', async (c) => {
  const tenant = c.get('tenant')
  const id = c.req.param('id')

  const nota = await c.env.DB_SHARED
    .prepare('SELECT xml_path, tipo FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(id, tenant.tenantId)
    .first<{ xml_path: string | null; tipo: string }>()

  if (!nota?.xml_path) return c.json({ error: 'XML não disponível. Gere o XML primeiro.' }, 404)
  if (nota.tipo !== 'nfe') return c.json({ error: 'Verificação disponível apenas para NF-e.' }, 400)

  if (!c.env.R2_STORAGE) return c.json({ error: 'Armazenamento não configurado.' }, 503)
  const object = await c.env.R2_STORAGE.get(nota.xml_path)
  if (!object) return c.json({ error: 'Arquivo XML não encontrado.' }, 404)

  const xml = await object.text()
  const r = await verificarAssinaturaNfeXml(xml)
  return c.json(r)
})

/**
 * PDF do documento auxiliar: DANFSe (NFS-e autorizada, NT 008) ou DANFE (NF-e; sem protocolo sai como
 * prévia "SEM VALOR FISCAL"). Nota cancelada leva a marca d'água "CANCELADA".
 */
app.get('/notas/:id/pdf', async (c) => {
  const tenant = c.get('tenant')
  const r = await pdfDaNota(c.env, tenant.tenantId, c.req.param('id'))
  if (!r.ok) return c.json({ error: r.error }, r.status)
  const disposicao = c.req.query('download') === '1' ? 'attachment' : 'inline'
  return new Response(r.pdf as Uint8Array<ArrayBuffer>, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposicao}; filename="${r.filename}"`,
      'Cache-Control': 'private, no-store',
    },
  })
})

/** HTML imprimível — prévia estilo DANFE (NF-e) ou DANFSe (NFS-e). */
app.get('/notas/:id/danfe-preview', async (c) => {
  const tenant = c.get('tenant')
  const r = await renderNotaPreviewHtml(c.env, tenant.tenantId, c.req.param('id'))
  if (!r.ok) return c.json({ error: r.error }, r.status)
  return new Response(r.html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, max-age=60',
    },
  })
})

type NotaPreviewResult = { ok: true; html: string } | { ok: false; error: string; status: 400 | 404 }

/** HTML da prévia DANFE (NF-e) / DANFSe (NFS-e) — usado na tela e como anexo do e-mail. */
async function renderNotaPreviewHtml(env: Env, tenantId: string, id: string): Promise<NotaPreviewResult> {

  const nota = await env.DB_SHARED
    .prepare(
      `SELECT nf.*,
        p.nome as destinatario_nome, p.cpf_cnpj as destinatario_doc,
        p.logradouro as dest_logradouro, p.numero as dest_numero, p.bairro as dest_bairro,
        p.cidade as dest_cidade, p.uf as dest_uf, p.cep as dest_cep
       FROM notas_fiscais nf
       LEFT JOIN pessoas p ON p.id = nf.destinatario_id
       WHERE nf.id = ? AND nf.tenant_id = ?`,
    )
    .bind(id, tenantId)
    .first<Record<string, unknown>>()

  if (!nota) return { ok: false, error: 'Nota não encontrada.', status: 404 }

  const tipo = String(nota.tipo || '')
  if (tipo !== 'nfe' && tipo !== 'nfse') {
    return { ok: false, error: 'Prévia disponível para NF-e e NFS-e.', status: 400 }
  }

  const empresaId = nota.empresa_id == null ? '' : String(nota.empresa_id)
  if (!empresaId) return { ok: false, error: 'Nota sem empresa.', status: 400 }

  const empresa = await env.DB_SHARED
    .prepare('SELECT * FROM empresas WHERE id = ? AND tenant_id = ?')
    .bind(empresaId, tenantId)
    .first<Record<string, unknown>>()

  if (!empresa) return { ok: false, error: 'Empresa não encontrada.', status: 404 }

  const filialId = nota.filial_id == null ? '' : String(nota.filial_id)
  let filial: Record<string, unknown> | null = null
  if (filialId) {
    filial = await env.DB_SHARED
      .prepare('SELECT * FROM filiais WHERE id = ? AND tenant_id = ?')
      .bind(filialId, tenantId)
      .first<Record<string, unknown>>()
  }

  const str = (v: unknown) => (v == null ? '' : String(v))
  const num = (v: unknown, d = 0) => {
    if (v == null) return d
    const n = Number(v)
    return Number.isFinite(n) ? n : d
  }

  const emitenteBase = {
    razaoSocial: str(empresa.razao_social) || 'Emitente',
    cnpj: str(empresa.cnpj),
    logradouro: filial ? str(filial.logradouro) || str(empresa.logradouro) : str(empresa.logradouro),
    numero: filial ? str(filial.numero) || str(empresa.numero) : str(empresa.numero),
    bairro: filial ? str(filial.bairro) || str(empresa.bairro) : str(empresa.bairro),
    cidade: filial ? str(filial.cidade) || str(empresa.cidade) : str(empresa.cidade),
    uf: filial ? str(filial.uf) || str(empresa.uf) : str(empresa.uf),
    cep: filial ? str(filial.cep) || str(empresa.cep) : str(empresa.cep),
  }

  if (tipo === 'nfse') {
    if (!nota.xml_path) {
      return { ok: false, error: 'Gere o XML/DPS primeiro para abrir a prévia.', status: 400 }
    }
    const im =
      (filial ? str(filial.inscricao_municipal) : '') || str(empresa.inscricao_municipal)
    const destNome = str(nota.destinatario_nome)
    const html = buildNfsePreviewHtml({
      numero: String(num(nota.numero, 0)).padStart(6, '0'),
      serie: str(nota.serie) || '1',
      ambiente: String(num(nota.ambiente, 2)),
      protocolo: str(nota.protocolo_autorizacao) || null,
      dataEmissao: str(nota.data_emissao) || null,
      dataAutorizacao: str(nota.data_autorizacao) || null,
      codigoServico: str(nota.codigo_servico) || str(empresa.nfse_codigo_servico_padrao) || null,
      descricaoServico: str(nota.descricao_servico) || 'Prestação de serviços',
      aliquotaIss: nota.aliquota_iss == null ? null : num(nota.aliquota_iss, 0),
      valorIss: nota.valor_iss == null ? null : num(nota.valor_iss, 0),
      valorServicos: num(nota.valor_total, 0),
      emitente: { ...emitenteBase, im: im || null },
      tomador: destNome
        ? {
            nome: destNome,
            doc: str(nota.destinatario_doc),
            logradouro: str(nota.dest_logradouro),
            numero: str(nota.dest_numero),
            bairro: str(nota.dest_bairro),
            cidade: str(nota.dest_cidade),
            uf: str(nota.dest_uf),
            cep: str(nota.dest_cep),
          }
        : null,
    })
    return { ok: true, html }
  }

  const chave = nota.chave_acesso == null ? '' : String(nota.chave_acesso)
  if (!chave) return { ok: false, error: 'Gere o XML primeiro para obter a chave de acesso.', status: 400 }

  const { results: itensRows } = await env.DB_SHARED
    .prepare(
      `SELECT ni.*, pr.codigo as produto_codigo
       FROM nota_fiscal_itens ni
       LEFT JOIN produtos pr ON pr.id = ni.produto_id
       WHERE ni.nota_fiscal_id = ?`,
    )
    .bind(id)
    .all()

  const itensList = (itensRows ?? []) as Record<string, unknown>[]

  const destNome = str(nota.destinatario_nome)
  const dest = destNome
    ? {
        nome: destNome,
        doc: str(nota.destinatario_doc),
        logradouro: str(nota.dest_logradouro),
        numero: str(nota.dest_numero),
        bairro: str(nota.dest_bairro),
        cidade: str(nota.dest_cidade),
        uf: str(nota.dest_uf),
        cep: str(nota.dest_cep),
      }
    : null

  const itens = itensList.map((ni) => ({
    descricao: str(ni.descricao) || 'Item',
    quantidade: num(ni.quantidade, 1),
    unidade: str(ni.unidade) || 'UN',
    valorUnitario: num(ni.valor_unitario, 0),
    valorTotal: num(ni.valor_total, 0),
    ncm: str(ni.ncm),
    cfop: str(ni.cfop),
  }))

  const html = buildDanfePreviewHtml({
    numero: String(num(nota.numero, 0)),
    serie: str(nota.serie) || '1',
    naturezaOperacao: str(nota.natureza_operacao) || '—',
    ambiente: String(num(nota.ambiente, 2)),
    chaveAcesso: chave,
    dataEmissao: str(nota.data_emissao) || null,
    emitente: {
      ...emitenteBase,
      ie: str(empresa.inscricao_estadual),
    },
    destinatario: dest,
    itens,
    valorTotal: num(nota.valor_total, 0),
  })

  return { ok: true, html }
}

// ─── Tabela NCM (catálogo global DB_SHARED; leitura para utilizadores autenticados) ─

app.get('/ncm/items', async (c) => {
  const db = c.env.DB_SHARED
  const qRaw = (c.req.query('q') || '').trim().slice(0, 120)
  const q = qRaw.replace(/[%_]/g, '')
  const full = c.req.query('full') === '1'
  const limitCap = full ? 120_000 : 200
  const pag = parseListPagination(c)
  const limit = full
    ? Math.min(Math.max(Number(c.req.query('limit')) || limitCap, 1), limitCap)
    : Math.min(Math.max(pag.limit, 1), limitCap)
  const offset = full ? 0 : pag.offset
  const page = full ? 0 : pag.page

  const active = await db
    .prepare(`SELECT value FROM ncm_meta WHERE key = 'active_batch_id'`)
    .first<{ value: string }>()
  if (!active?.value) {
    return c.json({ items: [], total: 0, page: 0, limit: pag.limit })
  }
  const batchId = active.value

  /** Exibição dd-MM-yyyy; ordenação continua a usar vigencia_inicio / vigencia_fim (ISO) no ORDER BY. */
  const dateBr = (col: string) =>
    `COALESCE(strftime('%d-%m-%Y', date(${col})), ${col})`

  let countSql = `SELECT COUNT(*) as c FROM ncm_items WHERE batch_id = ?`
  let listSql = `
    SELECT
      codigo_8,
      codigo_raw,
      descricao,
      vigencia_inicio,
      vigencia_fim,
      ${dateBr('vigencia_inicio')} AS vigencia_inicio_br,
      ${dateBr('vigencia_fim')} AS vigencia_fim_br
    FROM ncm_items WHERE batch_id = ?
  `
  const bindCount: unknown[] = [batchId]
  const bindList: unknown[] = [batchId]

  if (q) {
    const clause = ` AND (
      COALESCE(codigo_8, '') LIKE ? OR COALESCE(codigo_raw, '') LIKE ? OR descricao LIKE ?
    )`
    const p = `%${q}%`
    countSql += clause
    listSql += clause
    bindCount.push(p, p, p)
    bindList.push(p, p, p)
  }

  listSql += `
    ORDER BY COALESCE(codigo_8, codigo_raw) COLLATE NOCASE, vigencia_inicio DESC
  `
  if (full) {
    listSql += ` LIMIT ?`
    bindList.push(limit)
  } else {
    listSql += ` LIMIT ? OFFSET ?`
    bindList.push(limit, offset)
  }

  const countRow = await db.prepare(countSql).bind(...bindCount).first<{ c: number }>()
  const total = Number(countRow?.c ?? 0)
  const { results } = await db.prepare(listSql).bind(...bindList).all<{
    codigo_8: string | null
    codigo_raw: string
    descricao: string
    vigencia_inicio: string
    vigencia_fim: string
    vigencia_inicio_br: string | null
    vigencia_fim_br: string | null
  }>()

  return c.json({
    total,
    page,
    limit,
    items: (results ?? []).map((row) => ({
      codigo: row.codigo_8?.trim() || row.codigo_raw,
      descricao: row.descricao,
      vigenciaInicio: row.vigencia_inicio,
      vigenciaFim: row.vigencia_fim,
      vigenciaInicioBr: row.vigencia_inicio_br ?? row.vigencia_inicio,
      vigenciaFimBr: row.vigencia_fim_br ?? row.vigencia_fim,
    })),
  })
})

app.get('/ncm/status', async (c) => {
  const db = c.env.DB_SHARED
  const active = await db
    .prepare(`SELECT value FROM ncm_meta WHERE key = 'active_batch_id'`)
    .first<{ value: string }>()
  let itemCount = 0
  if (active?.value) {
    const r = await db
      .prepare(`SELECT COUNT(*) as c FROM ncm_items WHERE batch_id = ?`)
      .bind(active.value)
      .first<{ c: number }>()
    itemCount = Number(r?.c ?? 0)
  }
  const { results: recentSyncs } = await db
    .prepare(
      `SELECT id, source, status, message, row_count, content_sha256, payload_meta, started_at, finished_at
       FROM ncm_sync_runs ORDER BY started_at DESC LIMIT 8`,
    )
    .all()
  return c.json({
    activeBatchId: active?.value ?? null,
    itemCount,
    recentSyncs: recentSyncs ?? [],
  })
})

app.post('/ncm/sync/classif', async (c) => {
  const user = c.get('user')
  if (user.role !== 'admin') {
    return c.json({ error: 'Apenas administradores podem atualizar a tabela NCM.' }, 403)
  }
  const force = c.req.query('force') === '1'
  const res = await fetchClassifNcmJson()
  if (!res.ok) {
    return c.json(
      {
        error: `Download no Siscomex falhou (HTTP ${res.status}). Tente pela Brasil API ou mais tarde.`,
      },
      502,
    )
  }
  const text = await res.text()
  const out = await runNcmSync(c.env.DB_SHARED, 'classif', text, { force })
  if (!out.ok) return c.json({ error: out.message }, 400)
  return c.json(out)
})

app.post('/ncm/sync/brasilapi', async (c) => {
  const user = c.get('user')
  if (user.role !== 'admin') {
    return c.json({ error: 'Apenas administradores podem atualizar a tabela NCM.' }, 403)
  }
  const force = c.req.query('force') === '1'
  const res = await fetchBrasilApiNcmJson()
  if (!res.ok) {
    return c.json({ error: `Download da Brasil API falhou (HTTP ${res.status}).` }, 502)
  }
  const text = await res.text()
  const out = await runNcmSync(c.env.DB_SHARED, 'brasilapi', text, { force })
  if (!out.ok) return c.json({ error: out.message }, 400)
  return c.json(out)
})

export default app
