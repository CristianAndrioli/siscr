/**
 * Ciclo de vida da nota fiscal (NF-e / NFS-e) após a autorização:
 * carregamento com certificado A1, checagens de cancelamento e estorno do faturamento.
 */

import type { Env } from '../../index'
import { decryptA1Bundle } from '../certBlob'
import { estornarLancamentoContabil } from '../contabilidade/lancamentosAutomaticos'
import { incrementFiscalDocUsoMes } from '../fiscalDocQuota'
import { cnpjDaChaveDfe, inscricaoDaChaveNfse, normalizarCnpj } from '../documento'
import { estornarDevolucao } from './devolucao'
import { marcarOriginalSubstituida } from './substituicaoNfse'

export class NotaCicloError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 404 | 409 | 503 = 400,
    readonly code?: string,
  ) {
    super(message)
    this.name = 'NotaCicloError'
  }
}

export type NotaFiscalCiclo = {
  id: string
  tipo: 'nfe' | 'nfse' | string
  status: string
  numero: number | null
  serie: string | null
  xml_path: string | null
  chave_acesso: string | null
  ambiente: number | null
  empresa_id: string | null
  filial_id: string | null
  destinatario_id: string | null
  valor_total: number | null
  protocolo_autorizacao: string | null
  data_autorizacao: string | null
  transmissao_tentativas: number | null
  empresa_cnpj: string | null
  empresa_uf: string | null
  empresa_cmun: string | null
  empresa_a1_key: string | null
  filial_cnpj: string | null
  filial_uf: string | null
  filial_cmun: string | null
  filial_a1_key: string | null
  /** 1 normal · 6 SVC-AN · 7 SVC-RS. */
  tp_emis: number | null
  /** dhCont da empresa: não nulo = empresa em contingência agora. */
  empresa_contingencia_inicio: string | null
}

export async function carregarNotaCiclo(db: D1Database, tenantId: string, id: string): Promise<NotaFiscalCiclo> {
  const nota = await db
    .prepare(
      `SELECT nf.id, nf.tipo, nf.status, nf.numero, nf.serie, nf.xml_path, nf.chave_acesso, nf.ambiente,
              nf.empresa_id, nf.filial_id, nf.destinatario_id, nf.valor_total,
              nf.protocolo_autorizacao, nf.data_autorizacao, nf.transmissao_tentativas, nf.tp_emis,
              e.nfe_contingencia_inicio AS empresa_contingencia_inicio,
              e.cnpj AS empresa_cnpj, e.uf AS empresa_uf, e.codigo_municipio AS empresa_cmun,
              e.a1_r2_object_key AS empresa_a1_key,
              f.cnpj AS filial_cnpj, f.uf AS filial_uf, f.codigo_municipio AS filial_cmun,
              f.a1_r2_object_key AS filial_a1_key
       FROM notas_fiscais nf
       LEFT JOIN empresas e ON e.id = nf.empresa_id AND e.tenant_id = nf.tenant_id
       LEFT JOIN filiais f ON f.id = nf.filial_id AND f.tenant_id = nf.tenant_id
       WHERE nf.id = ? AND nf.tenant_id = ?`,
    )
    .bind(id, tenantId)
    .first<NotaFiscalCiclo>()
  if (!nota) throw new NotaCicloError('Nota fiscal não encontrada.', 404)
  return nota
}

export function tpAmbNota(nota: Pick<NotaFiscalCiclo, 'ambiente'>): 1 | 2 {
  return nota.ambiente === 1 ? 1 : 2
}

export function ufEmitenteNota(nota: NotaFiscalCiclo): string {
  return (nota.filial_uf || nota.empresa_uf || 'SP').trim().toUpperCase()
}

/**
 * Onde consultar e cancelar a NF-e: no SVC (6/7) se ela saiu em contingência e a empresa continua em
 * contingência; senão na Sefaz da UF, que recebe do SVC as notas autorizadas lá.
 */
export function servidorNota(nota: Pick<NotaFiscalCiclo, 'tp_emis' | 'empresa_contingencia_inicio'>): 1 | 6 | 7 {
  const t = Number(nota.tp_emis ?? 1)
  return (t === 6 || t === 7) && nota.empresa_contingencia_inicio ? t : 1
}

/** CNPJ do emitente/prestador: da chave quando possível (garante o mesmo autor do documento). */
export function cnpjEmitenteNota(nota: NotaFiscalCiclo): string {
  if (nota.tipo === 'nfe') {
    const c = cnpjDaChaveDfe(nota.chave_acesso)
    if (c) return c
  }
  if (nota.tipo === 'nfse') {
    const ins = inscricaoDaChaveNfse(nota.chave_acesso)
    if (ins) return ins.numero
  }
  return normalizarCnpj(nota.empresa_cnpj || nota.filial_cnpj || '')
}

/** Certificado A1 da filial (se houver) ou da empresa, decriptado. */
export async function carregarCertA1Nota(
  env: Env,
  tenantId: string,
  nota: NotaFiscalCiclo,
): Promise<{ pfxBytes: ArrayBuffer; password: string }> {
  if (!env.R2_STORAGE) throw new NotaCicloError('R2_STORAGE não configurado.', 503)
  if (!env.CERT_BLOB_SECRET?.trim()) {
    throw new NotaCicloError('CERT_BLOB_SECRET não configurado — impossível usar o certificado A1.', 503)
  }
  let key: string | null = null
  let scope = nota.empresa_id || ''
  if (nota.filial_id && nota.filial_a1_key) {
    key = nota.filial_a1_key
    scope = `filial:${nota.filial_id}`
  } else if (nota.empresa_a1_key) {
    key = nota.empresa_a1_key
    scope = nota.empresa_id || ''
  }
  if (!key || !scope) {
    throw new NotaCicloError('Certificado A1 não configurado para a empresa/filial. Envie o .pfx em Configurações.')
  }
  const obj = await env.R2_STORAGE.get(key)
  if (!obj) throw new NotaCicloError('Arquivo do certificado A1 não encontrado no armazenamento.', 404)
  const bundle = await decryptA1Bundle(env.CERT_BLOB_SECRET, tenantId, scope, await obj.arrayBuffer())
  return { pfxBytes: bundle.pfxBytes, password: bundle.password }
}

/** Títulos da nota com recebimento registrado — impedem o estorno automático. */
export async function titulosComBaixa(
  db: D1Database,
  tenantId: string,
  notaId: string,
): Promise<Array<{ id: string; codigo: number | null; descricao: string; valor_pago: number | null; status: string }>> {
  const { results } = await db
    .prepare(
      `SELECT id, codigo, descricao, valor_pago, status FROM contas_receber
       WHERE tenant_id = ? AND nota_fiscal_id = ?
         AND (status IN ('pago', 'parcialmente_pago') OR COALESCE(valor_pago, 0) > 0)`,
    )
    .bind(tenantId, notaId)
    .all<{ id: string; codigo: number | null; descricao: string; valor_pago: number | null; status: string }>()
  return results ?? []
}

export type EstornoFaturamento = {
  contasCanceladas: number
  movimentosEstornados: number
  lancamentosEstornados: number
}

/**
 * Desfaz o faturamento no ERP de uma nota cancelada no Fisco:
 *  - títulos em aberto → `cancelado`;
 *  - movimentações de saída do faturamento → movimentação inversa (`entrada`);
 *  - lançamento contábil `nfe_saida` → estorno (partidas invertidas).
 * Idempotente: pode ser chamado de novo sem duplicar estornos.
 */
export async function estornarFaturamentoNota(
  db: D1Database,
  params: { tenantId: string; notaId: string; tipo: string; userId: string | null; motivo: string },
): Promise<EstornoFaturamento> {
  const { tenantId, notaId, userId } = params
  const now = new Date().toISOString()
  const rotulo = params.tipo === 'nfse' ? 'NFS-e' : 'NF-e'

  const cr = await db
    .prepare(
      `UPDATE contas_receber
       SET status = 'cancelado',
           observacoes = TRIM(COALESCE(observacoes, '') || ' ' || ?),
           updated_at = ?, updated_by = ?
       WHERE tenant_id = ? AND nota_fiscal_id = ? AND status = 'pendente' AND COALESCE(valor_pago, 0) = 0`,
    )
    .bind(`[Cancelado com a ${rotulo}: ${params.motivo.slice(0, 200)}]`, now, userId, tenantId, notaId)
    .run()
  const contasCanceladas = Number(cr.meta?.changes ?? 0)

  // Devolução: desfaz o estoque nos dois sentidos e os abatimentos nos títulos da nota de origem.
  const fin = await db.prepare('SELECT finalidade FROM notas_fiscais WHERE id = ? AND tenant_id = ?').bind(notaId, tenantId).first<{ finalidade: number | null }>()
  if (Number(fin?.finalidade ?? 1) === 4) {
    const r = await estornarDevolucao(db, { tenantId, notaId, userId })
    return { contasCanceladas, movimentosEstornados: r.movimentos, lancamentosEstornados: 0 }
  }

  // Espelha as saídas gravadas no faturamento (mesma referência), uma única vez.
  const jaEstornado = await db
    .prepare(
      `SELECT 1 AS x FROM movimentacoes_estoque
       WHERE tenant_id = ? AND referencia_id = ? AND tipo = 'entrada' AND motivo LIKE 'Estorno cancelamento %' LIMIT 1`,
    )
    .bind(tenantId, notaId)
    .first<{ x: number }>()
  let movimentosEstornados = 0
  if (!jaEstornado) {
    const { results: saidas } = await db
      .prepare(
        `SELECT produto_id, quantidade, empresa_id, location FROM movimentacoes_estoque
         WHERE tenant_id = ? AND referencia_id = ? AND tipo = 'saida'`,
      )
      .bind(tenantId, notaId)
      .all<{ produto_id: string; quantidade: number; empresa_id: string | null; location: string | null }>()
    const stmts = (saidas ?? []).map((m) =>
      db
        .prepare(
          `INSERT INTO movimentacoes_estoque
             (id, tenant_id, empresa_id, tipo, produto_id, quantidade, location, motivo, referencia_id,
              usuario_id, created_at, updated_at, created_by, updated_by)
           VALUES (?, ?, ?, 'entrada', ?, ?, COALESCE(?, 'GERAL'), ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(), tenantId, m.empresa_id, m.produto_id, m.quantidade, m.location,
          `Estorno cancelamento ${rotulo}`, notaId, userId, now, now, userId, userId,
        ),
    )
    if (stmts.length) await db.batch(stmts)
    movimentosEstornados = stmts.length
  }

  let lancamentosEstornados = 0
  const { results: lcs } = await db
    .prepare(
      `SELECT id FROM lancamentos_contabeis
       WHERE tenant_id = ? AND origem_id = ? AND origem_tipo = 'nfe_saida' AND status = 'ativo'`,
    )
    .bind(tenantId, notaId)
    .all<{ id: string }>()
  for (const lc of lcs ?? []) {
    const r = await estornarLancamentoContabil(db, {
      tenantId,
      lancamentoId: lc.id,
      userId,
      historicoPrefixo: `ESTORNO (cancelamento ${rotulo})`,
    })
    if (r) lancamentosEstornados++
  }

  return { contasCanceladas, movimentosEstornados, lancamentosEstornados }
}

/**
 * Grava no ERP uma autorização confirmada pelo Fisco (transmissão recuperada ou consulta).
 * Não rebaixa notas já faturadas/canceladas e conta 1 documento na cota do mês.
 */
export async function registrarAutorizacaoNota(
  env: Env,
  p: {
    tenantId: string
    nota: NotaFiscalCiclo
    protocolo: string
    chaveAcesso: string
    dhAutorizacao: string
    xmlAutorizado: string | null
    cStat: string
    xMotivo: string
  },
): Promise<void> {
  const now = new Date().toISOString()
  let xmlPath: string | null = null
  if (p.xmlAutorizado && env.R2_STORAGE) {
    xmlPath =
      p.nota.tipo === 'nfse'
        ? `tenants/${p.tenantId}/nfse/${p.nota.id}-autorizada.xml`
        : `tenants/${p.tenantId}/nfe/${p.chaveAcesso}-procNFe.xml`
    await env.R2_STORAGE.put(xmlPath, p.xmlAutorizado, { httpMetadata: { contentType: 'application/xml' } })
  }
  const r = await env.DB_SHARED
    .prepare(
      `UPDATE notas_fiscais SET
         cstat_ultimo = ?, xmotivo_ultimo = ?,
         protocolo_autorizacao = COALESCE(protocolo_autorizacao, ?),
         data_autorizacao = COALESCE(data_autorizacao, ?),
         chave_acesso = COALESCE(chave_acesso, ?),
         xml_path = COALESCE(?, xml_path),
         transmissao_erro = NULL,
         status = CASE WHEN status IN ('emitida', 'cancelada') THEN status ELSE 'autorizada' END,
         updated_at = ?
       WHERE id = ? AND tenant_id = ? AND protocolo_autorizacao IS NULL`,
    )
    .bind(p.cStat, p.xMotivo, p.protocolo, p.dhAutorizacao, p.chaveAcesso, xmlPath, now, p.nota.id, p.tenantId)
    .run()
  if (Number(r.meta?.changes ?? 0) > 0) {
    await incrementFiscalDocUsoMes(env.DB_SHARED, p.tenantId)
  }
  // NFS-e substituta autorizada (também quando recuperada pela consulta): a original vira substituída.
  if (p.nota.tipo === 'nfse') await marcarOriginalSubstituida(env.DB_SHARED, p.tenantId, p.nota.id)
}

/** Marca a nota como cancelada (evento já registrado no Fisco) e estorna o faturamento. */
export async function registrarCancelamentoNota(
  env: Env,
  p: {
    tenantId: string
    nota: NotaFiscalCiclo
    motivo: string
    protocolo: string | null
    xmlCancelamento: string | null
    cStat: string
    xMotivo: string
    userId: string | null
  },
): Promise<EstornoFaturamento> {
  const now = new Date().toISOString()
  let xmlPath: string | null = null
  if (p.xmlCancelamento && env.R2_STORAGE) {
    xmlPath = `tenants/${p.tenantId}/${p.nota.tipo}/${p.nota.id}-cancelamento.xml`
    await env.R2_STORAGE.put(xmlPath, p.xmlCancelamento, { httpMetadata: { contentType: 'application/xml' } })
  }
  await env.DB_SHARED
    .prepare(
      `UPDATE notas_fiscais SET
         status = 'cancelada',
         motivo_cancelamento = COALESCE(motivo_cancelamento, ?),
         protocolo_cancelamento = COALESCE(?, protocolo_cancelamento),
         xml_cancelamento_path = COALESCE(?, xml_cancelamento_path),
         data_cancelamento = COALESCE(data_cancelamento, ?),
         cstat_ultimo = ?, xmotivo_ultimo = ?,
         updated_at = ?, updated_by = ?
       WHERE id = ? AND tenant_id = ?`,
    )
    .bind(p.motivo, p.protocolo, xmlPath, now, p.cStat, p.xMotivo, now, p.userId, p.nota.id, p.tenantId)
    .run()

  return estornarFaturamentoNota(env.DB_SHARED, {
    tenantId: p.tenantId,
    notaId: p.nota.id,
    tipo: p.nota.tipo,
    userId: p.userId,
    motivo: p.motivo,
  })
}
