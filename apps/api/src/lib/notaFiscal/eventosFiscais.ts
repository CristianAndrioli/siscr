/**
 * Carta de correção (CC-e) e inutilização de numeração da NF-e no ERP: valida, envia à Sefaz,
 * guarda o XML no R2 e registra em nota_fiscal_eventos / nfe_inutilizacoes.
 */
import type { Env } from '../../index'
import { normalizarChave, normalizarCnpj } from '../documento'
import { CCE_MAX_SEQUENCIA, CCE_TEXTO_MAX, CCE_TEXTO_MIN, enviarCartaCorrecaoNfe, normalizarTextoCce } from '../nfe/eventosNfe'
import { formatDhEmiSp } from '../nfe/formatDhEmi'
import { enviarInutilizacaoNfe, errosPedidoInutilizacao, faixasLivres, normalizarJustificativa, type Faixa } from '../nfe/inutilizacaoNfe'
import { appendNotaEventoLog } from '../notaEventoLog'
import {
  carregarCertA1Nota,
  carregarNotaCiclo,
  cnpjEmitenteNota,
  NotaCicloError,
  tpAmbNota,
  ufEmitenteNota,
  type NotaFiscalCiclo,
} from './ciclo'

const ROTA_NFE = '/faturamento/nf-venda'

// ─── Carta de correção ────────────────────────────────────────────────────────

export type CartaCorrecao = {
  id: string
  sequencia: number
  texto: string
  protocolo: string | null
  data_registro: string | null
  cstat: string | null
  xmotivo: string | null
  created_at: string
}

export async function listarCartasCorrecao(db: D1Database, tenantId: string, notaId: string): Promise<CartaCorrecao[]> {
  const { results } = await db
    .prepare(
      `SELECT id, sequencia, texto, protocolo, data_registro, cstat, xmotivo, created_at FROM nota_fiscal_eventos
       WHERE tenant_id = ? AND nota_fiscal_id = ? AND tipo_evento = '110110' ORDER BY sequencia`,
    )
    .bind(tenantId, notaId)
    .all<CartaCorrecao>()
  return results ?? []
}

/**
 * Registra uma CC-e na NF-e autorizada. A sequência é a próxima (máx. 20); o texto substitui o das
 * cartas anteriores, então deve trazer todas as correções válidas.
 */
export async function registrarCartaCorrecao(env: Env, tenantId: string, userId: string | null, notaId: string, texto: string): Promise<CartaCorrecao> {
  const db = env.DB_SHARED
  const nota = await carregarNotaCiclo(db, tenantId, notaId)
  if (nota.tipo !== 'nfe') throw new NotaCicloError('Carta de correção só existe para NF-e.')
  if (nota.status === 'cancelada') throw new NotaCicloError('NF-e cancelada não aceita carta de correção.')
  if (!nota.protocolo_autorizacao || !['autorizada', 'emitida'].includes(nota.status)) {
    throw new NotaCicloError('A NF-e precisa estar autorizada para receber carta de correção.')
  }
  const t = normalizarTextoCce(texto)
  if (t.length < CCE_TEXTO_MIN || t.length > CCE_TEXTO_MAX) {
    throw new NotaCicloError(`O texto da correção deve ter de ${CCE_TEXTO_MIN} a ${CCE_TEXTO_MAX} caracteres.`)
  }
  const ultima = await db
    .prepare(`SELECT MAX(sequencia) AS seq FROM nota_fiscal_eventos WHERE tenant_id = ? AND nota_fiscal_id = ? AND tipo_evento = '110110'`)
    .bind(tenantId, notaId)
    .first<{ seq: number | null }>()
  const seq = Number(ultima?.seq ?? 0) + 1
  if (seq > CCE_MAX_SEQUENCIA) throw new NotaCicloError(`A NF-e já tem ${CCE_MAX_SEQUENCIA} cartas de correção, o máximo permitido.`)

  const cert = await carregarCertA1Nota(env, tenantId, nota)
  const chave = normalizarChave(nota.chave_acesso)
  const r = await enviarCartaCorrecaoNfe(env, tenantId, {
    tpAmb: tpAmbNota(nota),
    ufEmitente: ufEmitenteNota(nota),
    chave,
    cnpj: cnpjEmitenteNota(nota),
    xCorrecao: t,
    nSeqEvento: seq,
    cert,
  })
  await appendNotaEventoLog(db, {
    tenantId,
    notaId,
    routePrefix: ROTA_NFE,
    friendlyMessage: r.registrada
      ? `Carta de correção nº ${seq} registrada na Sefaz (${r.cStat}).`
      : `Carta de correção recusada pela Sefaz (${r.cStat}): ${r.xMotivo}`,
    technical: r.rawSoap.replace(/\s+/g, ' ').slice(0, 3500),
    context: 'Carta de correção (CC-e)',
  }).catch(() => {})
  if (!r.registrada) {
    const dica = r.cStat === '573' ? ' Já existe uma CC-e com essa sequência na Sefaz: consulte a nota.' : ''
    throw new NotaCicloError(`A Sefaz não registrou a carta de correção: ${r.cStat} — ${r.xMotivo}.${dica}`)
  }

  let xmlPath: string | null = null
  if (r.procEventoXml && env.R2_STORAGE) {
    xmlPath = `tenants/${tenantId}/nfe/${chave}-cce-${String(seq).padStart(2, '0')}.xml`
    await env.R2_STORAGE.put(xmlPath, r.procEventoXml, { httpMetadata: { contentType: 'application/xml' } })
  }
  const row: CartaCorrecao = {
    id: crypto.randomUUID(),
    sequencia: seq,
    texto: t,
    protocolo: r.nProt,
    data_registro: r.dhRegEvento,
    cstat: r.cStat,
    xmotivo: r.xMotivo,
    created_at: new Date().toISOString(),
  }
  await db
    .prepare(
      `INSERT INTO nota_fiscal_eventos (id, tenant_id, nota_fiscal_id, tipo_evento, sequencia, texto, protocolo, data_registro, cstat, xmotivo, xml_path, created_at, created_by)
       VALUES (?, ?, ?, '110110', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(row.id, tenantId, notaId, seq, t, row.protocolo, row.data_registro, row.cstat, row.xmotivo, xmlPath, row.created_at, userId)
    .run()
  return row
}

export async function xmlCartaCorrecao(env: Env, tenantId: string, notaId: string, sequencia: number): Promise<{ xml: string; nome: string } | null> {
  const r = await env.DB_SHARED
    .prepare(
      `SELECT e.xml_path, n.chave_acesso FROM nota_fiscal_eventos e JOIN notas_fiscais n ON n.id = e.nota_fiscal_id
       WHERE e.tenant_id = ? AND e.nota_fiscal_id = ? AND e.tipo_evento = '110110' AND e.sequencia = ?`,
    )
    .bind(tenantId, notaId, sequencia)
    .first<{ xml_path: string | null; chave_acesso: string | null }>()
  if (!r?.xml_path || !env.R2_STORAGE) return null
  const obj = await env.R2_STORAGE.get(r.xml_path)
  if (!obj) return null
  return { xml: await obj.text(), nome: `CCe-${r.chave_acesso ?? notaId}-${String(sequencia).padStart(2, '0')}.xml` }
}

// ─── Inutilização ─────────────────────────────────────────────────────────────

type EmpresaNumeracao = {
  id: string
  cnpj: string
  uf: string | null
  nfe_serie: string | null
  nfe_ambiente: number | null
  nfe_proximo_numero: number | null
  a1_r2_object_key: string | null
}

async function empresaNumeracao(db: D1Database, tenantId: string, empresaId?: string | null): Promise<EmpresaNumeracao> {
  const e = empresaId
    ? await db
        .prepare('SELECT id, cnpj, uf, nfe_serie, nfe_ambiente, nfe_proximo_numero, a1_r2_object_key FROM empresas WHERE id = ? AND tenant_id = ?')
        .bind(empresaId, tenantId)
        .first<EmpresaNumeracao>()
    : await db
        .prepare('SELECT id, cnpj, uf, nfe_serie, nfe_ambiente, nfe_proximo_numero, a1_r2_object_key FROM empresas WHERE tenant_id = ? ORDER BY created_at LIMIT 1')
        .bind(tenantId)
        .first<EmpresaNumeracao>()
  if (!e) throw new NotaCicloError('Empresa não encontrada.', 404)
  return e
}

export type Inutilizacao = {
  id: string
  ambiente: number
  serie: string
  numero_inicial: number
  numero_final: number
  justificativa: string
  protocolo: string | null
  data_registro: string | null
  nota_fiscal_id: string | null
  created_at: string
}

async function inutilizacoesDa(db: D1Database, tenantId: string, empresaId: string, ambiente: number, serie: string): Promise<Inutilizacao[]> {
  const { results } = await db
    .prepare(
      `SELECT id, ambiente, serie, numero_inicial, numero_final, justificativa, protocolo, data_registro, nota_fiscal_id, created_at
       FROM nfe_inutilizacoes WHERE tenant_id = ? AND empresa_id = ? AND ambiente = ? AND serie = ? AND modelo = 55
       ORDER BY numero_inicial`,
    )
    .bind(tenantId, empresaId, ambiente, serie)
    .all<Inutilizacao>()
  return results ?? []
}

/** Números ocupados por notas do sistema (qualquer situação) na série e no ambiente. */
async function numerosOcupados(db: D1Database, tenantId: string, empresaId: string, ambiente: number, serie: string, ignorarNotaId?: string) {
  const { results } = await db
    .prepare(
      `SELECT id, numero, status FROM notas_fiscais
       WHERE tenant_id = ? AND empresa_id = ? AND tipo = 'nfe' AND COALESCE(modelo, 55) = 55
         AND COALESCE(ambiente, 2) = ? AND COALESCE(serie, '1') = ? AND numero IS NOT NULL AND id != ?`,
    )
    .bind(tenantId, empresaId, ambiente, serie, ignorarNotaId ?? '')
    .all<{ id: string; numero: number; status: string }>()
  return results ?? []
}

export type SituacaoNumeracao = {
  empresaId: string
  serie: string
  ambiente: number
  /** Último número já reservado pelo sistema (o próximo da empresa − 1). */
  ultimoNumero: number
  faixas: Faixa[]
  inutilizacoes: Inutilizacao[]
}

/** Faixas da série atual (no ambiente atual da empresa) que precisam ser inutilizadas. */
export async function situacaoNumeracao(env: Env, tenantId: string, empresaId?: string | null): Promise<SituacaoNumeracao> {
  const db = env.DB_SHARED
  const e = await empresaNumeracao(db, tenantId, empresaId)
  const serie = String(e.nfe_serie || '1')
  const ambiente = e.nfe_ambiente === 1 ? 1 : 2
  const ultimo = Math.max(0, Number(e.nfe_proximo_numero || 1) - 1)
  const ocupados = await numerosOcupados(db, tenantId, e.id, ambiente, serie)
  const inutilizacoes = await inutilizacoesDa(db, tenantId, e.id, ambiente, serie)
  const faixas = faixasLivres(
    ultimo,
    ocupados.map((o) => Number(o.numero)),
    inutilizacoes.map((i) => ({ inicio: i.numero_inicial, fim: i.numero_final })),
  )
  return { empresaId: e.id, serie, ambiente, ultimoNumero: ultimo, faixas, inutilizacoes }
}

export type PedidoInutilizarFaixa = {
  empresaId?: string | null
  serie: string
  ambiente?: 1 | 2
  inicio: number
  fim: number
  justificativa: string
  /** Inutilizar o número desta nota do sistema (que nunca foi autorizada). */
  notaId?: string | null
  /**
   * O número é o anterior da nota (reemitida em contingência com outro número): só vincula e registra
   * o evento na nota, sem marcá-la como inutilizada.
   */
  numeroAnterior?: boolean
}

/** Inutiliza a faixa na Sefaz e registra. Recusa números que estejam em notas do sistema. */
export async function inutilizarFaixa(env: Env, tenantId: string, userId: string | null, p: PedidoInutilizarFaixa): Promise<Inutilizacao> {
  const db = env.DB_SHARED
  const e = await empresaNumeracao(db, tenantId, p.empresaId)
  const ambiente: 1 | 2 = p.ambiente ?? (e.nfe_ambiente === 1 ? 1 : 2)
  const serie = String(p.serie || e.nfe_serie || '1').replace(/\D/g, '') || '1'
  const ano = formatDhEmiSp().slice(2, 4)
  const erros = errosPedidoInutilizacao({ serie: Number(serie), nIni: p.inicio, nFin: p.fim, xJust: p.justificativa, ano })
  if (erros.length) throw new NotaCicloError(erros.join(' '))

  const ocupados = (await numerosOcupados(db, tenantId, e.id, ambiente, serie, p.notaId ?? undefined)).filter((o) => o.numero >= p.inicio && o.numero <= p.fim)
  if (ocupados.length) {
    const lista = ocupados.slice(0, 8).map((o) => o.numero).join(', ')
    throw new NotaCicloError(`A faixa inclui números de notas do sistema (${lista}${ocupados.length > 8 ? '…' : ''}). Use "Inutilizar este número" na própria nota, se ela não for mais ser emitida.`)
  }
  const ja = (await inutilizacoesDa(db, tenantId, e.id, ambiente, serie)).filter((i) => i.numero_inicial <= p.fim && i.numero_final >= p.inicio)
  if (ja.length) throw new NotaCicloError(`Parte da faixa já foi inutilizada (${ja.map((i) => `${i.numero_inicial}–${i.numero_final}`).join(', ')}).`)

  const cert = await carregarCertA1Nota(env, tenantId, {
    empresa_id: e.id,
    filial_id: null,
    filial_a1_key: null,
    empresa_a1_key: e.a1_r2_object_key,
  } as unknown as NotaFiscalCiclo)
  const r = await enviarInutilizacaoNfe(env, tenantId, {
    tpAmb: ambiente,
    ufEmitente: e.uf || 'SP',
    cnpj: normalizarCnpj(e.cnpj),
    ano,
    mod: 55,
    serie: Number(serie),
    nIni: p.inicio,
    nFin: p.fim,
    xJust: p.justificativa,
    cert,
  })
  if (p.notaId) {
    await appendNotaEventoLog(db, {
      tenantId,
      notaId: p.notaId,
      routePrefix: ROTA_NFE,
      friendlyMessage: r.homologada || r.jaInutilizada ? `Número inutilizado na Sefaz (${r.cStat}).` : `Inutilização recusada pela Sefaz (${r.cStat}): ${r.xMotivo}`,
      technical: r.rawSoap.replace(/\s+/g, ' ').slice(0, 3500),
      context: 'Inutilização de numeração',
    }).catch(() => {})
  }
  if (!r.homologada && !r.jaInutilizada) {
    throw new NotaCicloError(`A Sefaz não inutilizou a numeração: ${r.cStat} — ${r.xMotivo}`)
  }

  const id = crypto.randomUUID()
  const now = new Date().toISOString()
  let xmlPath: string | null = null
  if (r.procInutXml && env.R2_STORAGE) {
    xmlPath = `tenants/${tenantId}/nfe/inutilizacao-${serie}-${p.inicio}-${p.fim}-${id.slice(0, 8)}.xml`
    await env.R2_STORAGE.put(xmlPath, r.procInutXml, { httpMetadata: { contentType: 'application/xml' } })
  }
  const just = normalizarJustificativa(p.justificativa)
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO nfe_inutilizacoes
          (id, tenant_id, empresa_id, ambiente, modelo, serie, numero_inicial, numero_final, ano, justificativa, nota_fiscal_id,
           protocolo, data_registro, cstat, xmotivo, xml_path, created_at, created_by)
         VALUES (?, ?, ?, ?, 55, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(id, tenantId, e.id, ambiente, serie, p.inicio, p.fim, ano, just, p.notaId ?? null, r.nProt, r.dhRecbto, r.cStat, r.xMotivo, xmlPath, now, userId),
  ]
  // Faixa além do último número reservado: o próximo número da empresa pula a faixa.
  if (String(e.nfe_serie || '1') === serie && p.fim >= Number(e.nfe_proximo_numero || 1)) {
    stmts.push(db.prepare('UPDATE empresas SET nfe_proximo_numero = ? WHERE id = ? AND tenant_id = ?').bind(p.fim + 1, e.id, tenantId))
  }
  if (p.notaId && !p.numeroAnterior) {
    stmts.push(
      db
        .prepare("UPDATE notas_fiscais SET status = 'inutilizada', cstat_ultimo = ?, xmotivo_ultimo = ?, transmissao_erro = NULL, updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?")
        .bind(r.cStat, r.xMotivo, now, userId, p.notaId, tenantId),
    )
  }
  await db.batch(stmts)
  return {
    id, ambiente, serie, numero_inicial: p.inicio, numero_final: p.fim, justificativa: just,
    protocolo: r.nProt, data_registro: r.dhRecbto, nota_fiscal_id: p.notaId ?? null, created_at: now,
  }
}

/** Inutiliza o número de uma NF-e do sistema que nunca foi autorizada (e que não vai mais ser emitida). */
export async function inutilizarNumeroDaNota(env: Env, tenantId: string, userId: string | null, notaId: string, justificativa: string): Promise<Inutilizacao> {
  const nota = await carregarNotaCiclo(env.DB_SHARED, tenantId, notaId)
  if (nota.tipo !== 'nfe') throw new NotaCicloError('Inutilização de número é só para NF-e.')
  if (nota.protocolo_autorizacao || ['autorizada', 'emitida', 'cancelada'].includes(nota.status)) {
    throw new NotaCicloError('NF-e autorizada não pode ter o número inutilizado: use o cancelamento.')
  }
  if (nota.status === 'inutilizada') throw new NotaCicloError('O número desta nota já foi inutilizado.')
  if (!nota.numero) throw new NotaCicloError('A nota não tem número.')
  return inutilizarFaixa(env, tenantId, userId, {
    empresaId: nota.empresa_id,
    serie: String(nota.serie || '1'),
    ambiente: tpAmbNota(nota),
    inicio: Number(nota.numero),
    fim: Number(nota.numero),
    justificativa,
    notaId,
  })
}

export async function xmlInutilizacao(env: Env, tenantId: string, id: string): Promise<{ xml: string; nome: string } | null> {
  const r = await env.DB_SHARED
    .prepare('SELECT xml_path, serie, numero_inicial, numero_final FROM nfe_inutilizacoes WHERE id = ? AND tenant_id = ?')
    .bind(id, tenantId)
    .first<{ xml_path: string | null; serie: string; numero_inicial: number; numero_final: number }>()
  if (!r?.xml_path || !env.R2_STORAGE) return null
  const obj = await env.R2_STORAGE.get(r.xml_path)
  if (!obj) return null
  return { xml: await obj.text(), nome: `Inutilizacao-serie${r.serie}-${r.numero_inicial}-${r.numero_final}.xml` }
}
