/**
 * Cadastro das regras de ICMS-ST (por empresa, UF de destino e NCM) e das inscrições estaduais de
 * substituto tributário (IE-ST) por UF. O cálculo fica em ./motor/icmsSt.
 */
import type { RegraIcmsSt } from './motor/icmsSt'

export class IcmsStError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message)
  }
}

export const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR',
  'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
] as const

export type RegraIcmsStInput = {
  empresaId: string
  ufDestino: string
  ncm: string
  cest?: string | null
  descricao?: string | null
  mva: number
  aliquotaInterna: number
  reducaoBase?: number | null
  fcp?: number | null
  aliquotaPropria?: number | null
  ativo?: boolean
}

type RegraRow = {
  id: string
  empresa_id: string
  uf_destino: string
  ncm: string
  cest: string | null
  descricao: string | null
  mva: number
  aliquota_interna: number
  reducao_base: number | null
  fcp: number | null
  aliquota_propria: number | null
  ativo: number
  updated_at: string
}

export type RegraIcmsStView = RegraIcmsSt & { empresaId: string; ativo: boolean; updatedAt: string }

const digitos = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '')

function paraRegra(r: RegraRow): RegraIcmsStView {
  return {
    id: r.id,
    empresaId: r.empresa_id,
    ufDestino: r.uf_destino,
    ncm: r.ncm,
    cest: r.cest,
    descricao: r.descricao,
    mva: Number(r.mva) || 0,
    aliquotaInterna: Number(r.aliquota_interna) || 0,
    reducaoBase: r.reducao_base == null ? null : Number(r.reducao_base),
    fcp: r.fcp == null ? null : Number(r.fcp),
    aliquotaPropria: r.aliquota_propria == null ? null : Number(r.aliquota_propria),
    ativo: r.ativo === 1,
    updatedAt: r.updated_at,
  }
}

async function garantirEmpresa(db: D1Database, tenantId: string, empresaId: string): Promise<void> {
  const e = await db.prepare('SELECT id FROM empresas WHERE id = ? AND tenant_id = ?').bind(empresaId, tenantId).first()
  if (!e) throw new IcmsStError('Empresa não encontrada.', 404)
}

/** Regras ativas da empresa para a UF de destino (usadas na geração do XML). */
export async function regrasAtivasDaUf(db: D1Database, tenantId: string, empresaId: string, uf: string): Promise<RegraIcmsSt[]> {
  const { results } = await db
    .prepare('SELECT * FROM icms_st_regras WHERE tenant_id = ? AND empresa_id = ? AND uf_destino = ? AND ativo = 1')
    .bind(tenantId, empresaId, uf.trim().toUpperCase())
    .all<RegraRow>()
  return (results ?? []).map(paraRegra)
}

export async function listarRegrasSt(db: D1Database, tenantId: string, empresaId: string): Promise<RegraIcmsStView[]> {
  const { results } = await db
    .prepare('SELECT * FROM icms_st_regras WHERE tenant_id = ? AND empresa_id = ? ORDER BY uf_destino, ncm, cest')
    .bind(tenantId, empresaId)
    .all<RegraRow>()
  return (results ?? []).map(paraRegra)
}

function normalizar(input: RegraIcmsStInput) {
  const uf = input.ufDestino.trim().toUpperCase()
  if (!(UFS as readonly string[]).includes(uf)) throw new IcmsStError('UF de destino inválida.')
  const ncm = digitos(input.ncm)
  if (ncm.length < 2 || ncm.length > 8) throw new IcmsStError('Informe o NCM (ou o início dele) com 2 a 8 dígitos.')
  const cest = digitos(input.cest)
  if (cest && cest.length !== 7) throw new IcmsStError('O CEST tem 7 dígitos.')
  const pct = (v: number | null | undefined, nome: string, max = 100) => {
    if (v == null) return null
    if (!Number.isFinite(v) || v < 0 || v > max) throw new IcmsStError(`${nome} deve estar entre 0 e ${max}%.`)
    return Math.round(v * 10000) / 10000
  }
  const aliquotaInterna = pct(input.aliquotaInterna, 'A alíquota interna do destino')
  if (!aliquotaInterna) throw new IcmsStError('Informe a alíquota interna do ICMS na UF de destino.')
  return {
    uf,
    ncm,
    cest: cest || null,
    descricao: (input.descricao ?? '').trim().slice(0, 200) || null,
    mva: pct(input.mva, 'A MVA', 1000) ?? 0,
    aliquotaInterna,
    reducaoBase: pct(input.reducaoBase, 'A redução da base'),
    fcp: pct(input.fcp, 'O FCP', 10),
    aliquotaPropria: pct(input.aliquotaPropria, 'A alíquota do ICMS próprio'),
    ativo: input.ativo === false ? 0 : 1,
  }
}

export async function salvarRegraSt(
  db: D1Database,
  tenantId: string,
  userId: string | null,
  input: RegraIcmsStInput,
  id?: string,
): Promise<RegraIcmsStView> {
  await garantirEmpresa(db, tenantId, input.empresaId)
  const r = normalizar(input)
  const dup = await db
    .prepare(
      `SELECT id FROM icms_st_regras WHERE tenant_id = ? AND empresa_id = ? AND uf_destino = ? AND ncm = ?
       AND COALESCE(cest, '') = ? AND id <> ? LIMIT 1`,
    )
    .bind(tenantId, input.empresaId, r.uf, r.ncm, r.cest ?? '', id ?? '')
    .first()
  if (dup) throw new IcmsStError(`Já existe regra de ST para o NCM ${r.ncm}${r.cest ? ` e CEST ${r.cest}` : ''} em ${r.uf}.`, 409)
  const agora = new Date().toISOString()
  if (id) {
    const res = await db
      .prepare(
        `UPDATE icms_st_regras SET empresa_id = ?, uf_destino = ?, ncm = ?, cest = ?, descricao = ?, mva = ?, aliquota_interna = ?,
           reducao_base = ?, fcp = ?, aliquota_propria = ?, ativo = ?, updated_at = ?, updated_by = ?
         WHERE id = ? AND tenant_id = ?`,
      )
      .bind(input.empresaId, r.uf, r.ncm, r.cest, r.descricao, r.mva, r.aliquotaInterna, r.reducaoBase, r.fcp, r.aliquotaPropria, r.ativo, agora, userId, id, tenantId)
      .run()
    if (!res.meta.changes) throw new IcmsStError('Regra não encontrada.', 404)
  } else {
    id = crypto.randomUUID()
    await db
      .prepare(
        `INSERT INTO icms_st_regras (id, tenant_id, empresa_id, uf_destino, ncm, cest, descricao, mva, aliquota_interna, reducao_base,
           fcp, aliquota_propria, ativo, created_at, updated_at, created_by, updated_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, tenantId, input.empresaId, r.uf, r.ncm, r.cest, r.descricao, r.mva, r.aliquotaInterna, r.reducaoBase, r.fcp, r.aliquotaPropria, r.ativo, agora, agora, userId, userId)
      .run()
  }
  const row = await db.prepare('SELECT * FROM icms_st_regras WHERE id = ? AND tenant_id = ?').bind(id, tenantId).first<RegraRow>()
  return paraRegra(row!)
}

export async function excluirRegraSt(db: D1Database, tenantId: string, id: string): Promise<void> {
  const res = await db.prepare('DELETE FROM icms_st_regras WHERE id = ? AND tenant_id = ?').bind(id, tenantId).run()
  if (!res.meta.changes) throw new IcmsStError('Regra não encontrada.', 404)
}

export type IeSt = { uf: string; inscricaoEstadual: string }

export async function listarIeSt(db: D1Database, tenantId: string, empresaId: string): Promise<IeSt[]> {
  const { results } = await db
    .prepare('SELECT uf, inscricao_estadual FROM empresa_ie_st WHERE tenant_id = ? AND empresa_id = ? ORDER BY uf')
    .bind(tenantId, empresaId)
    .all<{ uf: string; inscricao_estadual: string }>()
  return (results ?? []).map((r) => ({ uf: r.uf, inscricaoEstadual: r.inscricao_estadual }))
}

export async function ieStDaUf(db: D1Database, tenantId: string, empresaId: string, uf: string): Promise<string | null> {
  const r = await db
    .prepare('SELECT inscricao_estadual FROM empresa_ie_st WHERE tenant_id = ? AND empresa_id = ? AND uf = ?')
    .bind(tenantId, empresaId, uf.trim().toUpperCase())
    .first<{ inscricao_estadual: string }>()
  return r?.inscricao_estadual ?? null
}

/** Grava (ou, com IE vazia, remove) a IE de substituto da empresa na UF. */
export async function salvarIeSt(db: D1Database, tenantId: string, empresaId: string, ufRaw: string, ieRaw: string | null): Promise<IeSt[]> {
  await garantirEmpresa(db, tenantId, empresaId)
  const uf = ufRaw.trim().toUpperCase()
  if (!(UFS as readonly string[]).includes(uf)) throw new IcmsStError('UF inválida.')
  const emp = await db.prepare('SELECT uf FROM empresas WHERE id = ? AND tenant_id = ?').bind(empresaId, tenantId).first<{ uf: string | null }>()
  if ((emp?.uf ?? '').toUpperCase() === uf) throw new IcmsStError('A IE de substituto é da UF de destino; na UF da empresa vale a IE normal.')
  const ie = digitos(ieRaw)
  if (!ie) {
    await db.prepare('DELETE FROM empresa_ie_st WHERE tenant_id = ? AND empresa_id = ? AND uf = ?').bind(tenantId, empresaId, uf).run()
  } else {
    if (ie.length < 2 || ie.length > 14) throw new IcmsStError('A inscrição estadual tem de 2 a 14 dígitos.')
    const agora = new Date().toISOString()
    await db
      .prepare(
        `INSERT INTO empresa_ie_st (id, tenant_id, empresa_id, uf, inscricao_estadual, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, empresa_id, uf) DO UPDATE SET inscricao_estadual = excluded.inscricao_estadual, updated_at = excluded.updated_at`,
      )
      .bind(crypto.randomUUID(), tenantId, empresaId, uf, ie, agora, agora)
      .run()
  }
  return listarIeSt(db, tenantId, empresaId)
}
