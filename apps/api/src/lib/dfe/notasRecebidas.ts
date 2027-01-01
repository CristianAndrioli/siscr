/**
 * Notas recebidas (NF-e emitidas contra o CNPJ da empresa): sincronização pela Distribuição DF-e,
 * consolidação por chave de acesso e manifestação do destinatário.
 *
 * - dfe_documentos: registro bruto de cada documento (um por NSU), com o XML no R2.
 * - dfe_notas: uma linha por chave, juntando resumo, XML completo, cancelamento pelo emitente e a
 *   manifestação vigente. É o que a tela mostra.
 */

import type { Env } from '../../index'
import { normalizarChave, normalizarCnpj, tipoDocumento } from '../documento'
import { formatDhEmiSp } from '../nfe/formatDhEmi'
import { cUfFromSigla } from '../nfe/ufIbge'
import type { SefazBridgeCert } from '../nfe/sefazBridgeTransport'
import { certificadoDaEmpresa, consultarDistribuicaoDfe, extractDocMeta, type DfeDocMeta, type DfeDocZip } from './distribuicaoDfe'
import {
  avaliarManifestacao,
  buildEventoManifestacao,
  EVENTOS_POR_LOTE,
  enviarManifestacoes,
  ehTipoManifestacao,
  MANIFESTACOES,
  normalizarJustificativa,
  prazoManifestacao,
  type TipoManifestacao,
} from './manifestacao'

export class DfeError extends Error {
  constructor(
    message: string,
    public status: 400 | 404 | 409 | 429 | 502 | 503 = 400,
  ) {
    super(message)
  }
}

/** Espera depois de "137 - nenhum documento", de chegar ao maxNSU ou de um 656 (NT 2014.002 §3.11.4). */
const ESPERA_MS = 61 * 60_000
/** Lotes de até 50 documentos por chamada de sincronização. */
const MAX_LOTES = 10
/** Depois de uma manifestação, quantas NF-e completas buscar pela chave (a Sefaz limita a 20 por hora). */
const MAX_CONSULTAS_CHAVE = 5

type EmpresaDfe = { id: string; cnpj: string; uf: string | null; tpAmb: 1 | 2; a1Key: string }

export type DfeNota = {
  id: string
  empresa_id: string
  chave_acesso: string
  emitente_cnpj: string | null
  emitente_nome: string | null
  emitente_ie: string | null
  valor_total: number | null
  dh_emissao: string | null
  dh_autorizacao: string | null
  protocolo: string | null
  tipo_nf: string | null
  situacao: 'autorizada' | 'denegada' | 'cancelada'
  xml_completo_path: string | null
  manifestacao: string | null
  manifestacao_em: string | null
  manifestacao_protocolo: string | null
  status: 'nova' | 'importada' | 'ignorada'
  nf_entrada_id: string | null
  created_at: string
}

export async function carregarEmpresaDfe(env: Env, tenantId: string, empresaId: string): Promise<EmpresaDfe> {
  const e = await env.DB_SHARED.prepare('SELECT id, cnpj, uf, nfe_ambiente, a1_r2_object_key FROM empresas WHERE id = ? AND tenant_id = ?')
    .bind(empresaId, tenantId)
    .first<{ id: string; cnpj: string | null; uf: string | null; nfe_ambiente: number | null; a1_r2_object_key: string | null }>()
  if (!e) throw new DfeError('Empresa não encontrada.', 404)
  const cnpj = normalizarCnpj(e.cnpj)
  if (tipoDocumento(cnpj) !== 'CNPJ') throw new DfeError('Empresa sem CNPJ válido cadastrado.')
  if (!e.a1_r2_object_key) throw new DfeError('Envie o certificado A1 da empresa antes de consultar a Distribuição DFe.')
  return { id: e.id, cnpj, uf: e.uf, tpAmb: e.nfe_ambiente === 1 ? 1 : 2, a1Key: e.a1_r2_object_key }
}

type Sync = { id: string; ult_nsu: string; proxima_consulta_em: string | null; consulta_chave_bloqueada_ate: string | null }

async function carregarSync(db: D1Database, tenantId: string, empresaId: string, agora: string): Promise<Sync> {
  const s = await db.prepare('SELECT id, ult_nsu, proxima_consulta_em, consulta_chave_bloqueada_ate FROM dfe_sync WHERE tenant_id = ? AND empresa_id = ?')
    .bind(tenantId, empresaId)
    .first<Sync>()
  if (s) return s
  const id = crypto.randomUUID()
  await db.prepare('INSERT INTO dfe_sync (id, tenant_id, empresa_id, ult_nsu, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, tenantId, empresaId, '0', agora)
    .run()
  return { id, ult_nsu: '0', proxima_consulta_em: null, consulta_chave_bloqueada_ate: null }
}

function horaBr(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
}

const maiorNsu = (a: string, b: string) => (BigInt(a || '0') >= BigInt(b || '0') ? a : b)

// ─── Consolidação por chave ──────────────────────────────────────────────────

const PESO_SITUACAO: Record<string, number> = { autorizada: 0, denegada: 1, cancelada: 2 }
const pior = (a: string | null | undefined, b: string | null | undefined) =>
  (PESO_SITUACAO[b ?? ''] ?? -1) > (PESO_SITUACAO[a ?? ''] ?? -1) ? (b as string) : (a ?? 'autorizada')

async function notaPorChave(db: D1Database, tenantId: string, empresaId: string, chave: string) {
  return db.prepare('SELECT * FROM dfe_notas WHERE tenant_id = ? AND empresa_id = ? AND chave_acesso = ?')
    .bind(tenantId, empresaId, chave)
    .first<DfeNota & { resumo_nsu: string | null; completo_nsu: string | null }>()
}

async function consolidar(
  db: D1Database,
  tenantId: string,
  empresa: EmpresaDfe,
  doc: DfeDocZip,
  meta: DfeDocMeta,
  xmlPath: string,
  agora: string,
): Promise<'nova' | 'atualizada' | null> {
  const chave = normalizarChave(meta.chaveAcesso)
  if (chave.length !== 44) return null
  const atual = await notaPorChave(db, tenantId, empresa.id, chave)

  if (meta.tipo === 'evento') {
    const tp = meta.tpEvento ?? ''
    const cancelamento = tp === '110111' || tp === '110112'
    // Manifestação registrada por outro sistema (ou pelo portal) com o CNPJ-base da empresa.
    const manifestacao = ehTipoManifestacao(tp) && normalizarCnpj(meta.autorCnpj).slice(0, 8) === empresa.cnpj.slice(0, 8)
    if (!cancelamento && !manifestacao) return null
    if (!atual) {
      await db.prepare(
        `INSERT INTO dfe_notas (id, tenant_id, empresa_id, chave_acesso, situacao, manifestacao, manifestacao_em, manifestacao_protocolo, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(), tenantId, empresa.id, chave, cancelamento ? 'cancelada' : 'autorizada',
        manifestacao ? tp : null, manifestacao ? meta.dhEmissao : null, manifestacao ? meta.protocolo ?? null : null, agora,
      ).run()
      return 'nova'
    }
    if (cancelamento) {
      await db.prepare(`UPDATE dfe_notas SET situacao = 'cancelada', updated_at = ? WHERE id = ?`).bind(agora, atual.id).run()
    } else if (!atual.manifestacao_em || String(meta.dhEmissao ?? '') > atual.manifestacao_em) {
      await db.prepare('UPDATE dfe_notas SET manifestacao = ?, manifestacao_em = ?, manifestacao_protocolo = ?, updated_at = ? WHERE id = ?')
        .bind(tp, meta.dhEmissao, meta.protocolo ?? null, agora, atual.id)
        .run()
    }
    return 'atualizada'
  }

  const completo = meta.tipo === 'nfe_completa'
  if (!atual) {
    await db.prepare(
      `INSERT INTO dfe_notas (id, tenant_id, empresa_id, chave_acesso, emitente_cnpj, emitente_nome, emitente_ie, valor_total,
         dh_emissao, dh_autorizacao, protocolo, tipo_nf, situacao, xml_completo_path, resumo_nsu, completo_nsu, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      crypto.randomUUID(), tenantId, empresa.id, chave, meta.emitenteCnpj, meta.emitenteNome, meta.emitenteIe ?? null, meta.valorTotal,
      meta.dhEmissao, meta.dhAutorizacao ?? null, meta.protocolo ?? null, meta.tipoNf ?? null, meta.situacao ?? 'autorizada',
      completo ? xmlPath : null, completo ? null : doc.nsu, completo ? doc.nsu : null, agora,
    ).run()
    return 'nova'
  }
  // O XML completo manda nos dados; o resumo só preenche o que falta. A situação só piora.
  const v = <T,>(novo: T | null | undefined, velho: T | null) => (completo ? novo ?? velho : velho ?? novo ?? null)
  await db.prepare(
    `UPDATE dfe_notas SET emitente_cnpj = ?, emitente_nome = ?, emitente_ie = ?, valor_total = ?, dh_emissao = ?, dh_autorizacao = ?,
       protocolo = ?, tipo_nf = ?, situacao = ?, xml_completo_path = ?, resumo_nsu = ?, completo_nsu = ?, updated_at = ?
     WHERE id = ?`,
  ).bind(
    v(meta.emitenteCnpj, atual.emitente_cnpj), v(meta.emitenteNome, atual.emitente_nome), v(meta.emitenteIe, atual.emitente_ie),
    v(meta.valorTotal, atual.valor_total), v(meta.dhEmissao, atual.dh_emissao), v(meta.dhAutorizacao, atual.dh_autorizacao),
    v(meta.protocolo, atual.protocolo), v(meta.tipoNf, atual.tipo_nf), pior(atual.situacao, meta.situacao),
    completo ? xmlPath : atual.xml_completo_path, completo ? atual.resumo_nsu : atual.resumo_nsu ?? doc.nsu,
    completo ? doc.nsu : atual.completo_nsu, agora, atual.id,
  ).run()
  return 'atualizada'
}

/** Grava um documento distribuído (uma vez por NSU) e o consolida na nota da chave. */
export async function registrarDocumento(env: Env, tenantId: string, empresa: EmpresaDfe, doc: DfeDocZip, agora: string): Promise<'nova' | 'atualizada' | null | 'repetido'> {
  const db = env.DB_SHARED
  const existe = await db.prepare('SELECT id FROM dfe_documentos WHERE tenant_id = ? AND empresa_id = ? AND nsu = ?')
    .bind(tenantId, empresa.id, doc.nsu)
    .first()
  if (existe) return 'repetido'
  const meta = extractDocMeta(doc.schema, doc.xml)
  const xmlPath = `tenants/${tenantId}/dfe/${empresa.id}/${doc.nsu}.xml`
  await env.R2_STORAGE!.put(xmlPath, doc.xml)
  await db.prepare(
    `INSERT INTO dfe_documentos (id, tenant_id, empresa_id, nsu, schema_doc, tipo, chave_acesso, emitente_cnpj, emitente_nome,
       valor_total, dh_emissao, xml_path, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'novo', ?)`,
  ).bind(
    crypto.randomUUID(), tenantId, empresa.id, doc.nsu, doc.schema, meta.tipo, meta.chaveAcesso, meta.emitenteCnpj, meta.emitenteNome,
    meta.valorTotal, meta.dhEmissao, xmlPath, agora,
  ).run()
  return consolidar(db, tenantId, empresa, doc, meta, xmlPath, agora)
}

// ─── Sincronização (distNSU) ─────────────────────────────────────────────────

export type ResultadoSincronizacao = {
  cStat: string
  xMotivo: string
  documentos_novos: number
  notas_novas: number
  ult_nsu: string
  max_nsu: string
  ha_mais: boolean
  proxima_consulta_em: string | null
  message: string
}

/**
 * Busca os lotes pendentes a partir do último NSU, até alcançar o maxNSU (ou MAX_LOTES). Depois de
 * 137, do maxNSU ou de 656, marca 1 hora de espera e recusa nova consulta antes disso.
 */
export async function sincronizarDfe(env: Env, tenantId: string, empresaId: string, agoraDate = new Date()): Promise<ResultadoSincronizacao> {
  if (!env.R2_STORAGE) throw new DfeError('Armazenamento R2 não configurado.', 503)
  const db = env.DB_SHARED
  const empresa = await carregarEmpresaDfe(env, tenantId, empresaId)
  const agora = agoraDate.toISOString()
  const sync = await carregarSync(db, tenantId, empresaId, agora)
  if (sync.proxima_consulta_em && sync.proxima_consulta_em > agora) {
    throw new DfeError(
      `A Sefaz pede 1 hora entre consultas quando não há documentos novos. Próxima consulta liberada às ${horaBr(sync.proxima_consulta_em)}.`,
      429,
    )
  }

  const cert = await certificadoDaEmpresa(env, tenantId, empresa.id, empresa.a1Key)
  let ultNsu = sync.ult_nsu
  let maxNsu = ultNsu
  let cStat = ''
  let xMotivo = ''
  let novos = 0
  let notasNovas = 0
  let proxima: string | null = null
  try {
    for (let lote = 0; lote < MAX_LOTES; lote++) {
      const r = await consultarDistribuicaoDfe(env, tenantId, {
        tpAmb: empresa.tpAmb,
        cUfAutor: Number(cUfFromSigla(empresa.uf)) || 91,
        cnpj: empresa.cnpj,
        ultNsu,
        cert,
      })
      cStat = r.cStat
      xMotivo = r.xMotivo
      if (cStat === '656') {
        // Consumo indevido: a Sefaz devolve o último NSU que ela conhece para este CNPJ.
        if (r.ultNsu && /^\d+$/.test(r.ultNsu)) ultNsu = maiorNsu(ultNsu, r.ultNsu)
        proxima = new Date(agoraDate.getTime() + ESPERA_MS).toISOString()
        break
      }
      if (cStat !== '137' && cStat !== '138') throw new Error(`SEFAZ rejeitou a consulta: cStat=${cStat} — ${xMotivo}`)
      for (const doc of r.documentos) {
        const res = await registrarDocumento(env, tenantId, empresa, doc, agora)
        if (res !== 'repetido') novos++
        if (res === 'nova') notasNovas++
      }
      const avancou = BigInt(r.ultNsu || '0') > BigInt(ultNsu || '0')
      ultNsu = maiorNsu(ultNsu, r.ultNsu)
      maxNsu = maiorNsu(ultNsu, r.maxNsu)
      if (cStat === '137' || BigInt(ultNsu) >= BigInt(maxNsu)) {
        proxima = new Date(agoraDate.getTime() + ESPERA_MS).toISOString()
        break
      }
      if (!avancou) break
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Erro na consulta DFe.'
    await db.prepare(`UPDATE dfe_sync SET ult_nsu = ?, ultima_consulta_em = ?, ultimo_status = 'erro', ultimo_erro = ?, updated_at = ? WHERE id = ?`)
      .bind(ultNsu, agora, msg.slice(0, 500), agora, sync.id)
      .run()
    throw new DfeError(msg, 502)
  }

  const erro656 = cStat === '656'
  await db.prepare(
    `UPDATE dfe_sync SET ult_nsu = ?, max_nsu = ?, ultima_consulta_em = ?, ultimo_status = ?, ultimo_erro = ?,
       proxima_consulta_em = ?, updated_at = ? WHERE id = ?`,
  ).bind(ultNsu, maxNsu, agora, erro656 ? 'erro' : 'ok', erro656 ? xMotivo.slice(0, 500) : null, proxima, agora, sync.id).run()

  const haMais = BigInt(maxNsu || '0') > BigInt(ultNsu || '0')
  let message: string
  if (erro656) message = `A Sefaz bloqueou novas consultas por 1 hora (consumo indevido). Tente de novo às ${horaBr(proxima!)}.`
  else if (novos === 0) message = 'Nenhum documento novo na Sefaz.'
  else message = `${novos} documento(s) recebido(s)${notasNovas ? `, ${notasNovas} nota(s) nova(s)` : ''}.${haMais ? ' Ainda há documentos: consulte de novo.' : ''}`
  return {
    cStat,
    xMotivo,
    documentos_novos: novos,
    notas_novas: notasNovas,
    ult_nsu: ultNsu,
    max_nsu: maxNsu,
    ha_mais: haMais,
    proxima_consulta_em: proxima,
    message,
  }
}

// ─── XML completo pela chave (consChNFe) ─────────────────────────────────────

/** Busca o procNFe de uma chave. Devolve se veio; 656 bloqueia as consultas por chave por 1 hora. */
async function buscarXmlPelaChave(
  env: Env,
  tenantId: string,
  empresa: EmpresaDfe,
  cert: SefazBridgeCert,
  chave: string,
  agoraDate: Date,
): Promise<{ ok: boolean; cStat: string; xMotivo: string }> {
  const db = env.DB_SHARED
  const agora = agoraDate.toISOString()
  const r = await consultarDistribuicaoDfe(env, tenantId, {
    tpAmb: empresa.tpAmb,
    cUfAutor: Number(cUfFromSigla(empresa.uf)) || 91,
    cnpj: empresa.cnpj,
    chave,
    cert,
  })
  if (r.cStat === '656') {
    await db.prepare('UPDATE dfe_sync SET consulta_chave_bloqueada_ate = ?, updated_at = ? WHERE tenant_id = ? AND empresa_id = ?')
      .bind(new Date(agoraDate.getTime() + ESPERA_MS).toISOString(), agora, tenantId, empresa.id)
      .run()
    return { ok: false, cStat: r.cStat, xMotivo: r.xMotivo }
  }
  let ok = false
  for (const doc of r.documentos) {
    if (!/^procNFe/i.test(doc.schema)) continue
    await registrarDocumento(env, tenantId, empresa, doc, agora)
    ok = true
  }
  return { ok, cStat: r.cStat, xMotivo: r.xMotivo }
}

export async function baixarXmlCompleto(env: Env, tenantId: string, notaId: string, agoraDate = new Date()): Promise<{ baixado: boolean; message: string }> {
  if (!env.R2_STORAGE) throw new DfeError('Armazenamento R2 não configurado.', 503)
  const nota = await carregarNota(env.DB_SHARED, tenantId, notaId)
  if (nota.xml_completo_path) return { baixado: true, message: 'O XML completo já está disponível.' }
  const empresa = await carregarEmpresaDfe(env, tenantId, nota.empresa_id)
  const sync = await carregarSync(env.DB_SHARED, tenantId, empresa.id, agoraDate.toISOString())
  if (sync.consulta_chave_bloqueada_ate && sync.consulta_chave_bloqueada_ate > agoraDate.toISOString()) {
    throw new DfeError(`A Sefaz limita as consultas por chave (20 por hora). Tente de novo às ${horaBr(sync.consulta_chave_bloqueada_ate)}.`, 429)
  }
  const cert = await certificadoDaEmpresa(env, tenantId, empresa.id, empresa.a1Key)
  const r = await buscarXmlPelaChave(env, tenantId, empresa, cert, nota.chave_acesso, agoraDate)
  if (r.ok) return { baixado: true, message: 'XML completo baixado.' }
  if (r.cStat === '656') throw new DfeError('A Sefaz bloqueou as consultas por chave por 1 hora (limite de 20 por hora).', 429)
  return {
    baixado: false,
    message: nota.manifestacao
      ? `A Sefaz ainda não liberou o XML completo (${r.cStat} — ${r.xMotivo}). Ele também chega na próxima busca de notas.`
      : 'A Sefaz só libera o XML completo depois da manifestação. Registre a ciência ou a confirmação da operação.',
  }
}

// ─── Manifestação ────────────────────────────────────────────────────────────

async function carregarNota(db: D1Database, tenantId: string, notaId: string): Promise<DfeNota> {
  const n = await db.prepare('SELECT * FROM dfe_notas WHERE id = ? AND tenant_id = ?').bind(notaId, tenantId).first<DfeNota>()
  if (!n) throw new DfeError('Nota recebida não encontrada.', 404)
  return n
}

export type Manifestacao = {
  id: string
  tipo_evento: string
  sequencia: number
  justificativa: string | null
  cstat: string | null
  xmotivo: string | null
  protocolo: string | null
  data_registro: string | null
  registrada: number
  created_at: string
}

export async function listarManifestacoes(db: D1Database, tenantId: string, notaId: string): Promise<Manifestacao[]> {
  const { results } = await db.prepare(
    `SELECT id, tipo_evento, sequencia, justificativa, cstat, xmotivo, protocolo, data_registro,
            CASE WHEN cstat IN ('135', '136', '573') THEN 1 ELSE 0 END AS registrada, created_at
     FROM dfe_manifestacoes WHERE tenant_id = ? AND dfe_nota_id = ? ORDER BY created_at, sequencia`,
  ).bind(tenantId, notaId).all<Manifestacao>()
  return results ?? []
}

export type ResultadoManifestacaoNota = {
  id: string
  chave: string
  ok: boolean
  message: string
  cStat?: string
  xml_completo?: boolean
}

/**
 * Registra a mesma manifestação em uma ou mais notas da empresa (em lotes de 20). Notas que não
 * passam nas regras voltam com o motivo, sem ir à Sefaz.
 */
export async function manifestarNotas(
  env: Env,
  tenantId: string,
  userId: string | null,
  params: { ids: string[]; tipo: TipoManifestacao; justificativa?: string | null },
  agoraDate = new Date(),
): Promise<{ resultados: ResultadoManifestacaoNota[]; message: string }> {
  if (!env.R2_STORAGE) throw new DfeError('Armazenamento R2 não configurado.', 503)
  const db = env.DB_SHARED
  const ids = [...new Set(params.ids)]
  if (!ids.length) throw new DfeError('Selecione ao menos uma nota.')
  const notas = await Promise.all(ids.map((id) => carregarNota(db, tenantId, id)))
  const empresaId = notas[0]!.empresa_id
  if (notas.some((n) => n.empresa_id !== empresaId)) throw new DfeError('As notas selecionadas são de empresas diferentes.')
  const empresa = await carregarEmpresaDfe(env, tenantId, empresaId)
  const def = MANIFESTACOES[params.tipo]
  const justificativa = normalizarJustificativa(params.justificativa) || null

  const resultados: ResultadoManifestacaoNota[] = []
  const aEnviar: Array<{ nota: DfeNota; sequencia: number; xml: string; id: string }> = []
  const dhEvento = formatDhEmiSp(agoraDate)
  for (const nota of notas) {
    const historico = (await listarManifestacoes(db, tenantId, nota.id)).map((m) => ({ ...m, registrada: m.registrada === 1 }))
    // Manifestação feita fora do SISCR (vista na distribuição) também conta.
    if (nota.manifestacao && !historico.some((h) => h.registrada && h.tipo_evento === nota.manifestacao)) {
      historico.push({ tipo_evento: nota.manifestacao, sequencia: 1, registrada: true } as (typeof historico)[number])
    }
    const { erros, sequencia } = avaliarManifestacao({
      tipo: params.tipo,
      situacao: nota.situacao,
      dhAutorizacao: nota.dh_autorizacao ?? nota.dh_emissao,
      historico,
      justificativa,
      agora: agoraDate,
    })
    if (erros.length) {
      resultados.push({ id: nota.id, chave: nota.chave_acesso, ok: false, message: erros.join(' ') })
      continue
    }
    const ev = buildEventoManifestacao({
      chave: nota.chave_acesso, cnpj: empresa.cnpj, tpAmb: empresa.tpAmb, tipo: params.tipo, nSeqEvento: sequencia, dhEvento, justificativa,
    })
    aEnviar.push({ nota, sequencia, ...ev })
  }

  if (aEnviar.length) {
    const cert = await certificadoDaEmpresa(env, tenantId, empresa.id, empresa.a1Key)
    const agora = agoraDate.toISOString()
    const semXml: DfeNota[] = []
    for (let i = 0; i < aEnviar.length; i += EVENTOS_POR_LOTE) {
      const lote = aEnviar.slice(i, i + EVENTOS_POR_LOTE)
      let rets
      try {
        rets = await enviarManifestacoes(env, tenantId, { tpAmb: empresa.tpAmb, cert, eventos: lote.map((e) => ({ chave: e.nota.chave_acesso, xml: e.xml, id: e.id })) })
      } catch (e) {
        throw new DfeError(e instanceof Error ? e.message : 'Falha no envio da manifestação.', 502)
      }
      for (const e of lote) {
        const r = rets.find((x) => x.chave === e.nota.chave_acesso)!
        let xmlPath: string | null = null
        if (r.procEventoXml) {
          xmlPath = `tenants/${tenantId}/dfe/${empresa.id}/eventos/${e.nota.chave_acesso}-${params.tipo}-${e.sequencia}.xml`
          await env.R2_STORAGE.put(xmlPath, r.procEventoXml)
        }
        await db.prepare(
          `INSERT INTO dfe_manifestacoes (id, tenant_id, empresa_id, dfe_nota_id, chave_acesso, tipo_evento, sequencia, justificativa,
             cstat, xmotivo, protocolo, data_registro, xml_path, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          crypto.randomUUID(), tenantId, empresa.id, e.nota.id, e.nota.chave_acesso, params.tipo, e.sequencia,
          params.tipo === '210240' || params.tipo === '210220' ? justificativa : null,
          r.cStat, r.xMotivo.slice(0, 500), r.nProt, r.dhRegEvento, xmlPath, userId, agora,
        ).run()
        if (r.registrada) {
          await db.prepare('UPDATE dfe_notas SET manifestacao = ?, manifestacao_em = ?, manifestacao_protocolo = ?, updated_at = ? WHERE id = ?')
            .bind(params.tipo, r.dhRegEvento ?? agora, r.nProt, agora, e.nota.id)
            .run()
          if (!e.nota.xml_completo_path && params.tipo !== '210220') semXml.push(e.nota)
        }
        resultados.push({
          id: e.nota.id,
          chave: e.nota.chave_acesso,
          ok: r.registrada,
          cStat: r.cStat,
          message: r.registrada
            ? r.duplicada ? `${def.rotulo} já constava na Sefaz.` : `${def.rotulo} registrada.`
            : `Sefaz recusou: ${r.cStat} — ${r.xMotivo}`,
        })
      }
    }

    // A manifestação libera o XML completo: busca já os primeiros pela chave (limite de 20/hora).
    const sync = await carregarSync(db, tenantId, empresa.id, agora)
    if (!(sync.consulta_chave_bloqueada_ate && sync.consulta_chave_bloqueada_ate > agora)) {
      for (const nota of semXml.slice(0, MAX_CONSULTAS_CHAVE)) {
        try {
          const r = await buscarXmlPelaChave(env, tenantId, empresa, cert, nota.chave_acesso, agoraDate)
          const res = resultados.find((x) => x.id === nota.id)
          if (res) res.xml_completo = r.ok
          if (r.cStat === '656') break
        } catch {
          break // a busca é um extra: a nota chega completa na próxima sincronização
        }
      }
    }
  }

  // Na ordem em que as notas foram pedidas.
  resultados.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
  const ok = resultados.filter((r) => r.ok).length
  const message =
    resultados.length === 1
      ? resultados[0]!.message
      : `${def.rotulo}: ${ok} de ${resultados.length} nota(s) registrada(s).${ok < resultados.length ? ' Veja o motivo das demais.' : ''}`
  return { resultados, message }
}

// ─── Listagem e vínculo com a entrada ────────────────────────────────────────

export type DfeNotaLista = DfeNota & {
  prazo_ciencia: string | null
  prazo_conclusiva: string | null
  tem_xml_completo: boolean
}

export async function listarNotasRecebidas(db: D1Database, tenantId: string, empresaId: string, status?: string | null): Promise<DfeNotaLista[]> {
  const { results } = await db.prepare(
    `SELECT id, empresa_id, chave_acesso, emitente_cnpj, emitente_nome, emitente_ie, valor_total, dh_emissao, dh_autorizacao, protocolo,
            tipo_nf, situacao, xml_completo_path, manifestacao, manifestacao_em, manifestacao_protocolo, status, nf_entrada_id, created_at
     FROM dfe_notas WHERE tenant_id = ? AND empresa_id = ? ${status ? 'AND status = ?' : ''}
     ORDER BY COALESCE(dh_emissao, created_at) DESC LIMIT 300`,
  ).bind(tenantId, empresaId, ...(status ? [status] : [])).all<DfeNota>()
  return (results ?? []).map((n) => {
    const base = n.dh_autorizacao ?? n.dh_emissao
    return {
      ...n,
      prazo_ciencia: prazoManifestacao(base, '210210')?.toISOString() ?? null,
      prazo_conclusiva: prazoManifestacao(base, '210200')?.toISOString() ?? null,
      tem_xml_completo: Boolean(n.xml_completo_path),
    }
  })
}

export async function obterNotaRecebida(db: D1Database, tenantId: string, notaId: string) {
  const nota = await carregarNota(db, tenantId, notaId)
  return { nota, manifestacoes: await listarManifestacoes(db, tenantId, notaId) }
}

/** XML da nota recebida: o completo quando já liberado, senão o resumo. */
export async function xmlNotaRecebida(env: Env, tenantId: string, notaId: string): Promise<{ xml: string; completo: boolean; chave: string }> {
  if (!env.R2_STORAGE) throw new DfeError('Armazenamento R2 não configurado.', 503)
  const nota = await carregarNota(env.DB_SHARED, tenantId, notaId)
  let path = nota.xml_completo_path
  if (!path) {
    const doc = await env.DB_SHARED.prepare(
      `SELECT xml_path FROM dfe_documentos WHERE tenant_id = ? AND empresa_id = ? AND chave_acesso = ? AND tipo = 'resumo' ORDER BY CAST(nsu AS INTEGER) DESC LIMIT 1`,
    ).bind(tenantId, nota.empresa_id, nota.chave_acesso).first<{ xml_path: string }>()
    path = doc?.xml_path ?? null
  }
  if (!path) throw new DfeError('XML não encontrado para esta nota.', 404)
  const obj = await env.R2_STORAGE.get(path)
  if (!obj) throw new DfeError('XML não encontrado no armazenamento.', 404)
  return { xml: await obj.text(), completo: Boolean(nota.xml_completo_path), chave: nota.chave_acesso }
}

export async function marcarStatusNota(db: D1Database, tenantId: string, notaId: string, status: 'nova' | 'ignorada'): Promise<void> {
  const nota = await carregarNota(db, tenantId, notaId)
  if (nota.status === 'importada') throw new DfeError('A nota já foi importada no ERP.', 409)
  await db.prepare('UPDATE dfe_notas SET status = ?, updated_at = ? WHERE id = ?').bind(status, new Date().toISOString(), notaId).run()
}

/** Chamado quando uma NF-e de entrada é importada: liga a nota recebida (mesma chave) à entrada. */
export async function vincularEntradaDfe(db: D1Database, tenantId: string, chave: string | null | undefined, nfEntradaId: string): Promise<void> {
  const c = normalizarChave(chave)
  if (c.length !== 44) return
  const agora = new Date().toISOString()
  await db.batch([
    db.prepare(`UPDATE dfe_notas SET status = 'importada', nf_entrada_id = ?, updated_at = ? WHERE tenant_id = ? AND chave_acesso = ?`)
      .bind(nfEntradaId, agora, tenantId, c),
    db.prepare(`UPDATE dfe_documentos SET status = 'importada', updated_at = ? WHERE tenant_id = ? AND chave_acesso = ? AND tipo = 'nfe_completa'`)
      .bind(agora, tenantId, c),
  ])
}
