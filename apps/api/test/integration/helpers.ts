/**
 * Helpers de integração: semeiam um tenant completo no D1 local e chamam o Worker
 * real (src/index.ts) com sessão, header de tenant e bindings falsos (e-mail).
 */
import { createExecutionContext, env, waitOnExecutionContext } from 'cloudflare:test'
import worker from '../../src/index'
import type { Env } from '../../src/index'
import { encryptA1Bundle } from '../../src/lib/certBlob'
import { buildSessionUserPayload } from '../../src/lib/modulePermissions'
import { fakeEmail, type FakeEmail } from '../helpers/fakeEmail'
import { makeTestPfx } from '../helpers/pfx'

export const BRIDGE_URL = 'https://ponte.test'

type SeedOpts = {
  slug?: string
  role?: 'admin' | 'manager' | 'user' | 'viewer'
  /** Cria a empresa matriz (sem ela, /api/tenant/* devolve ONBOARDING_EMPRESA_REQUIRED). */
  comEmpresa?: boolean
  /** CNPJ da empresa matriz (padrão: numérico de teste). Aceita alfanumérico. */
  cnpj?: string
  /** Grava um A1 de teste cifrado no R2 para a empresa. */
  comA1?: boolean
  status?: 'active' | 'suspended'
}

export type TenantTest = Awaited<ReturnType<typeof seedTenant>>

let seq = 0
const uid = () => crypto.randomUUID()

/** Plano com limites folgados para os testes não esbarrarem em cotas sem querer. */
async function ensurePlanoTeste(): Promise<void> {
  await env.DB_SHARED.prepare(
    `INSERT OR IGNORE INTO plans (id, nome, preco_mensal, max_empresas, max_filiais, max_usuarios,
       max_docs_fiscais_mes, max_emails_mes, ativo, created_at)
     VALUES ('teste', 'Plano de teste', 0, 10, 10, 10, 1000, 1000, 1, datetime('now'))`,
  ).run()
}

export async function seedTenant(opts: SeedOpts = {}) {
  seq += 1
  const now = new Date().toISOString()
  const tenantId = uid()
  const slug = opts.slug ?? `tenant-${seq}-${tenantId.slice(0, 6)}`
  const userId = uid()
  const email = `admin-${seq}@teste.com`
  const role = opts.role ?? 'admin'
  const db = env.DB_SHARED

  await ensurePlanoTeste()
  await db
    .prepare(`INSERT INTO tenants (id, slug, nome, plan_id, status, created_at) VALUES (?, ?, ?, 'teste', ?, ?)`)
    .bind(tenantId, slug, `Tenant ${seq}`, opts.status ?? 'active', now)
    .run()
  await db
    .prepare(
      `INSERT INTO users (id, tenant_id, email, password_hash, nome, role, ativo, created_at)
       VALUES (?, ?, ?, 'x', ?, ?, 1, ?)`,
    )
    .bind(userId, tenantId, email, `Usuário ${seq}`, role, now)
    .run()

  let empresaId: string | null = null
  if (opts.comEmpresa !== false) {
    empresaId = uid()
    await db
      .prepare(
        `INSERT INTO empresas (id, tenant_id, razao_social, nome_fantasia, cnpj, email, telefone, logradouro, numero, bairro,
           cep, uf, cidade, codigo_municipio, crt, regime_tributario, simples_aliquota_efetiva, nfe_serie, nfe_ambiente, nfse_serie, nfse_ambiente,
           nfse_proximo_numero, nfse_codigo_servico_padrao, ativo, created_at)
         VALUES (?, ?, 'Empresa Teste LTDA', 'Empresa Teste', ?, 'financeiro@empresa.test', '(11) 3333-4444',
           'Rua das Flores', '100', 'Centro', '01310100',
           'SP', 'São Paulo', '3550308', '1', 'simples_nacional', 6, '1', 2, '1', 2, 1, '010101', 1, ?)`,
      )
      .bind(empresaId, tenantId, opts.cnpj ?? '14605209000193', now)
      .run()

    if (opts.comA1) {
      const pfx = makeTestPfx()
      const blob = await encryptA1Bundle(env.CERT_BLOB_SECRET!, tenantId, empresaId, pfx.pfxBytes, pfx.password)
      const key = `tenants/${tenantId}/a1/${empresaId}.bin`
      await env.R2_STORAGE!.put(key, blob)
      await db.prepare('UPDATE empresas SET a1_r2_object_key = ? WHERE id = ?').bind(key, empresaId).run()
    }
  }

  const token = `tok-${uid()}`
  const session = await buildSessionUserPayload(db, {
    userId,
    email,
    nome: `Usuário ${seq}`,
    role,
    tenantId,
    tenantSlug: slug,
    customRoleId: null,
  })
  await env.KV_SESSIONS.put(`session:${token}`, JSON.stringify(session))

  const email$ = fakeEmail()
  const testEnv = { ...env, EMAIL: email$.binding } as unknown as Env

  /** Chama a API como o usuário deste tenant. */
  async function api<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path: string,
    body?: unknown,
    extra?: { headers?: Record<string, string>; token?: string | null },
  ): Promise<{ status: number; body: T }> {
    const headers: Record<string, string> = { 'X-Tenant-Slug': slug, ...(extra?.headers ?? {}) }
    const tok = extra?.token === undefined ? token : extra.token
    if (tok) headers.Authorization = `Bearer ${tok}`
    const multipart = body instanceof FormData
    if (body !== undefined && !multipart) headers['Content-Type'] = 'application/json'
    const req = new Request(`http://api.test${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : multipart ? (body as FormData) : JSON.stringify(body),
    })
    const ctx = createExecutionContext()
    const res = await worker.fetch(req, testEnv, ctx)
    await waitOnExecutionContext(ctx)
    const text = await res.text()
    let parsed: unknown = text
    try {
      parsed = text ? JSON.parse(text) : null
    } catch {
      /* corpo não-JSON (XML, HTML) */
    }
    return { status: res.status, body: parsed as T }
  }

  /** Pessoa (tomador/cliente) com e-mail, para notas e títulos. */
  async function criarPessoa(
    p: { nome?: string; email?: string | null; cpfCnpj?: string; uf?: string; codigoMunicipio?: string } = {},
  ): Promise<string> {
    const id = uid()
    await db
      .prepare(
        `INSERT INTO pessoas (id, tenant_id, empresa_id, tipo, tipo_cadastro, nome, cpf_cnpj, email,
           logradouro, numero, bairro, cidade, uf, cep, codigo_municipio, ind_ie_dest, ativo, created_at)
         VALUES (?, ?, ?, 'PJ', 'cliente', ?, ?, ?, 'Av. Paulista', '1000', 'Bela Vista', 'São Paulo', ?, '01310200', ?, '9', 1, ?)`,
      )
      .bind(id, tenantId, empresaId, p.nome ?? 'Cliente Teste SA', p.cpfCnpj ?? '11222333000181',
        p.email === undefined ? 'cliente@cliente.test' : p.email, p.uf ?? 'SP', p.codigoMunicipio ?? '3550308', now)
      .run()
    return id
  }

  return { tenantId, slug, userId, empresaId, token, env: testEnv, email: email$ as FakeEmail, api, criarPessoa }
}
