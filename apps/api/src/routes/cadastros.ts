import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import { z } from 'zod'
import type { Env } from '../index'
import { auditUserId } from '../lib/audit'
import { parseListPagination } from '../lib/listPagination'
import {
  createPessoaService,
  createProdutoService,
  createServicoService,
} from '../services/cadastros/factory'
import type {
  PessoaCreateInput,
} from '../services/cadastros/PessoaService'
import type { PessoaUpdateFields } from '../repositories/PessoaRepository'
import type {
  ProdutoCreateInput,
  ProdutoUpdateInput,
} from '../services/cadastros/ProdutoService'
import type {
  ServicoCreateInput,
  ServicoUpdateInput,
} from '../services/cadastros/ServicoService'
import { gtinValido, normalizarDocumento, normalizarGtin, tipoDocumento } from '../lib/documento'
import { classTrib, cstIbsCbs } from '../lib/fiscal/sugestoes'
import { nbsValido, normalizarCTribNac, normalizarNbs, servicoNacional } from '../lib/fiscal/servicos'

/**
 * Rotas de cadastros básicos — Pessoas, Produtos e Serviços.
 *
 * Papel da rota
 * -----------------------------------------------------------------
 * - Validar entrada com Zod.
 * - Extrair `tenantId`/`auditUserId` do contexto.
 * - Chamar o service correspondente e traduzir exceções em status
 *   HTTP (ex.: UNIQUE de SKU → 409).
 *
 * Toda regra de negócio e SQL fica no service/repository. Evite
 * reintroduzir `await c.env.DB_SHARED.prepare(...)` aqui.
 */

const app = new Hono<{ Bindings: Env }>()

// Converte string vazia para undefined para que campos opcionais passem na validação.
const emptyToUndef = (schema: z.ZodTypeAny) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema)

// ─── Pessoas (Clientes / Fornecedores / Funcionários / Transportadoras) ──

const pessoaSchema = z.object({
  tipo: z.enum(['PF', 'PJ']),
  tipoCadastro: z.enum(['cliente', 'fornecedor', 'funcionario', 'transportadora', 'vendedor']),
  nome: z.string().min(2),
  // CPF ou CNPJ (inclusive alfanumérico): gravado sem máscara e em maiúsculas.
  cpfCnpj: z.preprocess(
    (v) => (v === '' || v == null ? undefined : typeof v === 'string' ? normalizarDocumento(v) : v),
    z.string().refine((d) => tipoDocumento(d) !== null, { message: 'CPF (11 dígitos) ou CNPJ (14 posições) inválido.' }).optional(),
  ),
  email: emptyToUndef(z.string().email().optional()),
  telefone: emptyToUndef(z.string().optional()),
  cep: emptyToUndef(z.string().optional()),
  logradouro: emptyToUndef(z.string().optional()),
  numero: emptyToUndef(z.string().optional()),
  complemento: emptyToUndef(z.string().optional()),
  bairro: emptyToUndef(z.string().optional()),
  cidade: emptyToUndef(z.string().optional()),
  uf: emptyToUndef(z.string().length(2).optional()),
  inscricaoEstadual: emptyToUndef(z.string().optional()),
  indIeDest: emptyToUndef(z.enum(['1', '2', '9']).optional()),
  codigoMunicipio: emptyToUndef(z.string().max(7).optional()),
  codigoPais: emptyToUndef(z.string().max(4).optional()),
  empresaId: emptyToUndef(z.string().uuid().optional()),
  filialId: emptyToUndef(z.string().uuid().optional()),
  // Papel "vendedor"
  comissaoPercentual: emptyToUndef(z.coerce.number().min(0).max(100).optional()),
  metaMensal: emptyToUndef(z.coerce.number().min(0).optional()),
  // Papel "funcionário/operador"
  matricula: emptyToUndef(z.string().max(30).optional()),
  tipoOperador: emptyToUndef(z.enum(['motorista', 'operador_maquina', 'tecnico', 'administrativo', 'outro']).optional()),
  cnhNumero: emptyToUndef(z.string().max(20).optional()),
  cnhCategoria: emptyToUndef(z.string().max(5).optional()),
  cnhValidade: emptyToUndef(z.string().optional()),
})

app.get('/pessoas', async (c) => {
  const tenant = c.get('tenant')
  const { empresaId, filialId, tipo, tipoCadastro, busca } = c.req.query()
  const { limit, offset, page } = parseListPagination(c)

  const svc = createPessoaService(c.env.DB_SHARED, tenant.tenantId)
  const { rows, total } = await svc.list({ empresaId, filialId, tipo, tipoCadastro, busca }, limit, offset)
  return c.json({ pessoas: rows, total, page, limit })
})

app.post('/pessoas', zValidator('json', pessoaSchema), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as PessoaCreateInput
  const svc = createPessoaService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const id = await svc.create(data, auditUserId(c))
    return c.json({ id, message: 'Pessoa cadastrada com sucesso.' }, 201)
  } catch (err) {
    const msg = String((err as Error)?.message ?? '')
    if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('cpf_cnpj')) {
      return c.json({ error: 'CPF/CNPJ já cadastrado para outro registro.' }, 409)
    }
    return c.json({ error: 'Erro ao cadastrar pessoa. Verifique os dados e tente novamente.' }, 500)
  }
})

app.get('/pessoas/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createPessoaService(c.env.DB_SHARED, tenant.tenantId)
  const row = await svc.findById(c.req.param('id'))
  if (!row) return c.json({ error: 'Registro não encontrado.' }, 404)
  return c.json(row)
})

app.put('/pessoas/:id', zValidator('json', pessoaSchema.partial()), async (c) => {
  const tenant = c.get('tenant')
  const patch = c.req.valid('json') as PessoaUpdateFields
  const svc = createPessoaService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const ok = await svc.update(c.req.param('id'), patch, auditUserId(c))
    if (!ok) return c.json({ error: 'Nenhum campo válido foi informado para atualização.' }, 400)
    return c.json({ message: 'Atualizado com sucesso.' })
  } catch (err) {
    const msg = String((err as Error)?.message ?? '')
    if (msg.toLowerCase().includes('unique') || msg.toLowerCase().includes('cpf_cnpj')) {
      return c.json({ error: 'CPF/CNPJ já cadastrado para outro registro.' }, 409)
    }
    return c.json({ error: 'Erro ao atualizar pessoa. Verifique os dados e tente novamente.' }, 500)
  }
})

app.delete('/pessoas/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createPessoaService(c.env.DB_SHARED, tenant.tenantId)
  await svc.delete(c.req.param('id'))
  return c.json({ message: 'Removido com sucesso.' })
})

// ─── Produtos ───────────────────────────────────────────────────────

const gtinSchema = z.preprocess(
  (v) => (v === '' || v == null ? null : normalizarGtin(String(v))),
  z.string().refine(gtinValido, { message: 'GTIN inválido (confira o código de barras: 8, 12, 13 ou 14 dígitos).' }).nullable().optional(),
)
const textoOpcional = (max: number) =>
  z.preprocess((v) => (v === '' || v == null ? null : String(v).trim().toUpperCase()), z.string().max(max).nullable().optional())
const numeroOpcional = (s: z.ZodNumber) => z.preprocess((v) => (v === '' || v == null ? null : v), s.nullable().optional())
const aliquotaPct = z.number().min(0).max(100)

const produtoBase = z.object({
  sku: z.string().optional(),
  descricao: z.string().min(2),
  unidade: z.string().default('UN'),
  precoVenda: z.number().nonnegative(),
  precoCusto: z.number().nonnegative().optional(),
  ncm: z.string().optional(),
  origem: z.coerce.number().int().min(0).max(8).optional(),
  cest: z.string().optional(),
  icmsCst: z.string().optional(),
  icmsCsosn: z.string().optional(),
  pisCst: z.string().optional(),
  cofinsCst: z.string().optional(),
  // Campos fiscais da NF-e (vazio/null = não informado).
  gtin: gtinSchema,
  gtinTributavel: gtinSchema,
  unidadeTributavel: textoOpcional(6),
  fatorTributavel: numeroOpcional(z.number().positive()),
  pesoLiquido: numeroOpcional(z.number().nonnegative()),
  pesoBruto: numeroOpcional(z.number().nonnegative()),
  cBenef: z.preprocess(
    (v) => (v === '' || v == null ? null : String(v).trim().toUpperCase()),
    z.string().regex(/^([A-Z0-9]{8}|[A-Z0-9]{10}|SEM CBENEF)$/, 'cBenef deve ter 8 ou 10 posições (ou "SEM CBENEF").').nullable().optional(),
  ),
  icmsAliquota: numeroOpcional(aliquotaPct),
  pisAliquota: numeroOpcional(aliquotaPct),
  cofinsAliquota: numeroOpcional(aliquotaPct),
  // IBS/CBS (LC 214/2025): códigos da tabela oficial; o cClassTrib precisa pertencer ao CST.
  ibsCbsCst: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '').padStart(3, '0')), z.string().regex(/^\d{3}$/).nullable().optional()),
  cClassTrib: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '').padStart(6, '0')), z.string().regex(/^\d{6}$/).nullable().optional()),
  ativo: z.boolean().default(true),
  empresaId: z.string().uuid().optional(),
})

function validarClassificacao(p: { ncm?: string; cest?: string; ibsCbsCst?: string | null; cClassTrib?: string | null }, ctx: z.RefinementCtx) {
  if (p.ibsCbsCst && !cstIbsCbs(p.ibsCbsCst)) ctx.addIssue({ code: 'custom', path: ['ibsCbsCst'], message: `CST do IBS/CBS ${p.ibsCbsCst} não existe na tabela oficial.` })
  if (p.cClassTrib) {
    const c = classTrib(p.cClassTrib)
    if (!c) ctx.addIssue({ code: 'custom', path: ['cClassTrib'], message: `cClassTrib ${p.cClassTrib} não existe na tabela oficial.` })
    else if (p.ibsCbsCst && c.cst !== p.ibsCbsCst) ctx.addIssue({ code: 'custom', path: ['cClassTrib'], message: `cClassTrib ${p.cClassTrib} é do CST ${c.cst}, não do ${p.ibsCbsCst}.` })
  }
  const ncm = (p.ncm ?? '').replace(/\D/g, '')
  if (p.ncm && ncm.length !== 8) ctx.addIssue({ code: 'custom', path: ['ncm'], message: 'NCM deve ter 8 dígitos.' })
  const cest = (p.cest ?? '').replace(/\D/g, '')
  if (p.cest && cest.length !== 7) ctx.addIssue({ code: 'custom', path: ['cest'], message: 'CEST deve ter 7 dígitos.' })
}
const produtoSchema = produtoBase.superRefine(validarClassificacao)

app.get('/produtos', async (c) => {
  const tenant = c.get('tenant')
  const { empresaId, busca } = c.req.query()
  const { limit, offset, page } = parseListPagination(c)

  const svc = createProdutoService(c.env.DB_SHARED, tenant.tenantId)
  const { rows, total } = await svc.list({ empresaId, busca }, limit, offset)
  return c.json({ produtos: rows, total, page, limit })
})

app.post('/produtos', zValidator('json', produtoSchema), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as ProdutoCreateInput
  const svc = createProdutoService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const { id, codigo } = await svc.create(data, auditUserId(c))
    return c.json({ id, codigo, message: 'Produto cadastrado com sucesso.' }, 201)
  } catch {
    if (data.sku) return c.json({ error: `SKU "${data.sku}" já está em uso por outro produto.` }, 409)
    return c.json({ error: 'Erro ao cadastrar produto.' }, 500)
  }
})

app.get('/produtos/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createProdutoService(c.env.DB_SHARED, tenant.tenantId)
  const row = await svc.findById(c.req.param('id'))
  if (!row) return c.json({ error: 'Produto não encontrado.' }, 404)
  return c.json(row)
})

app.put('/produtos/:id', zValidator('json', produtoBase.partial().superRefine(validarClassificacao)), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as ProdutoUpdateInput
  const svc = createProdutoService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const ok = await svc.update(c.req.param('id'), data, auditUserId(c))
    if (!ok) return c.json({ error: 'Nenhum campo válido foi informado para atualização.' }, 400)
    return c.json({ message: 'Atualizado com sucesso.' })
  } catch {
    if (data.sku) return c.json({ error: `SKU "${data.sku}" já está em uso por outro produto.` }, 409)
    return c.json({ error: 'Erro ao atualizar produto.' }, 500)
  }
})

app.delete('/produtos/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createProdutoService(c.env.DB_SHARED, tenant.tenantId)
  await svc.delete(c.req.param('id'))
  return c.json({ message: 'Removido com sucesso.' })
})

// ─── Serviços ───────────────────────────────────────────────────────

const servicoBase = z.object({
  sku: z.string().optional(),
  descricao: z.string().min(2),
  unidade: z.string().default('UN'),
  preco: z.number().nonnegative(),
  // Fiscal (NFS-e): códigos das tabelas oficiais do Sistema Nacional NFS-e.
  cTribNac: z.preprocess((v) => (v === '' || v == null ? null : normalizarCTribNac(String(v))), z.string().regex(/^\d{6}$/, 'Código de tributação nacional com 6 dígitos.').nullable().optional()),
  cTribMun: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '')), z.string().regex(/^\d{3}$/, 'Código de tributação municipal com 3 dígitos.').nullable().optional()),
  nbs: z.preprocess((v) => (v === '' || v == null ? null : normalizarNbs(String(v))), z.string().regex(/^\d{9}$/, 'NBS com 9 dígitos.').nullable().optional()),
  aliquotaIss: numeroOpcional(z.number().min(0).max(5)),
  issRetido: z.preprocess((v) => (v === '' || v == null ? null : v === true || v === 1 || v === '1' ? 1 : 0), z.number().int().min(0).max(1).nullable().optional()),
  ibsCbsCst: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '').padStart(3, '0')), z.string().regex(/^\d{3}$/).nullable().optional()),
  cClassTrib: z.preprocess((v) => (v === '' || v == null ? null : String(v).replace(/\D/g, '').padStart(6, '0')), z.string().regex(/^\d{6}$/).nullable().optional()),
  ativo: z.boolean().default(true),
  empresaId: z.string().uuid().optional(),
})

function validarServicoFiscal(p: { cTribNac?: string | null; nbs?: string | null; ibsCbsCst?: string | null; cClassTrib?: string | null }, ctx: z.RefinementCtx) {
  if (p.cTribNac && !servicoNacional(p.cTribNac)) ctx.addIssue({ code: 'custom', path: ['cTribNac'], message: `Código ${p.cTribNac} não está na lista de serviços nacional.` })
  if (p.nbs && !nbsValido(p.nbs)) ctx.addIssue({ code: 'custom', path: ['nbs'], message: `NBS ${p.nbs} não existe na tabela NBS 2.0.` })
  if (p.ibsCbsCst && !cstIbsCbs(p.ibsCbsCst)) ctx.addIssue({ code: 'custom', path: ['ibsCbsCst'], message: `CST do IBS/CBS ${p.ibsCbsCst} não existe na tabela oficial.` })
  if (p.cClassTrib) {
    const c = classTrib(p.cClassTrib)
    if (!c) ctx.addIssue({ code: 'custom', path: ['cClassTrib'], message: `cClassTrib ${p.cClassTrib} não existe na tabela oficial.` })
    else if (p.ibsCbsCst && c.cst !== p.ibsCbsCst) ctx.addIssue({ code: 'custom', path: ['cClassTrib'], message: `cClassTrib ${p.cClassTrib} é do CST ${c.cst}, não do ${p.ibsCbsCst}.` })
    else if (!c.nfse) ctx.addIssue({ code: 'custom', path: ['cClassTrib'], message: `cClassTrib ${p.cClassTrib} não é aceito na NFS-e.` })
  }
}
const servicoSchema = servicoBase.superRefine(validarServicoFiscal)

app.get('/servicos', async (c) => {
  const tenant = c.get('tenant')
  const { empresaId, busca } = c.req.query()
  const { limit, offset, page } = parseListPagination(c)

  const svc = createServicoService(c.env.DB_SHARED, tenant.tenantId)
  const { rows, total } = await svc.list({ empresaId, busca }, limit, offset)
  return c.json({ servicos: rows, total, page, limit })
})

app.post('/servicos', zValidator('json', servicoSchema), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as ServicoCreateInput
  const svc = createServicoService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const { id, codigo } = await svc.create(data, auditUserId(c))
    return c.json({ id, codigo, message: 'Serviço cadastrado com sucesso.' }, 201)
  } catch {
    if (data.sku) return c.json({ error: `SKU "${data.sku}" já está em uso por outro serviço.` }, 409)
    return c.json({ error: 'Erro ao cadastrar serviço.' }, 500)
  }
})

app.get('/servicos/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createServicoService(c.env.DB_SHARED, tenant.tenantId)
  const row = await svc.findById(c.req.param('id'))
  if (!row) return c.json({ error: 'Serviço não encontrado.' }, 404)
  return c.json(row)
})

app.put('/servicos/:id', zValidator('json', servicoBase.partial().superRefine(validarServicoFiscal)), async (c) => {
  const tenant = c.get('tenant')
  const data = c.req.valid('json') as ServicoUpdateInput
  const svc = createServicoService(c.env.DB_SHARED, tenant.tenantId)
  try {
    const ok = await svc.update(c.req.param('id'), data, auditUserId(c))
    if (!ok) return c.json({ error: 'Nenhum campo válido foi informado para atualização.' }, 400)
    return c.json({ message: 'Atualizado com sucesso.' })
  } catch {
    if (data.sku) return c.json({ error: `SKU "${data.sku}" já está em uso por outro serviço.` }, 409)
    return c.json({ error: 'Erro ao atualizar serviço.' }, 500)
  }
})

app.delete('/servicos/:id', async (c) => {
  const tenant = c.get('tenant')
  const svc = createServicoService(c.env.DB_SHARED, tenant.tenantId)
  await svc.delete(c.req.param('id'))
  return c.json({ message: 'Removido com sucesso.' })
})

export default app
