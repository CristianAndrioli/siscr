/**
 * Contingência SVC da NF-e no ERP: estado por empresa, status do serviço e a conferência das notas que
 * ficaram sem resposta.
 *
 * Fluxo:
 *  1. Sefaz da UF fora (status 108/109 ou sem resposta) e SVC ativado por ela → ativar a contingência.
 *  2. As NF-e geradas saem com tpEmis 6/7 e vão para o SVC. Nota cujo envio normal ficou sem resposta
 *     sai com número novo; o anterior fica "a conferir".
 *  3. A Sefaz voltou → desativar; conferir cada número anterior (autorizado → cancelar; não consta →
 *     inutilizar) e consultar as notas que ficaram sem resposta.
 */
import type { Env } from '../../index'
import { cnpjDaChaveDfe, normalizarChave } from '../documento'
import {
  consultarStatusServicoNfe,
  errosJustificativaContingencia,
  nomeServidor,
  normalizarJustificativaContingencia,
  tpEmisSvc,
  type StatusServicoNfe,
} from '../nfe/contingencia'
import { consultarSituacaoNfe, enviarCancelamentoNfe } from '../nfe/eventosNfe'
import { formatDhEmiSp } from '../nfe/formatDhEmi'
import { appendNotaEventoLog } from '../notaEventoLog'
import { carregarCertA1Nota, carregarNotaCiclo, NotaCicloError, tpAmbNota, ufEmitenteNota, type NotaFiscalCiclo } from './ciclo'
import { inutilizarFaixa } from './eventosFiscais'

const ROTA_NFE = '/faturamento/nf-venda'

type EmpresaRow = {
  id: string
  uf: string | null
  cnpj: string | null
  nfe_ambiente: number | null
  a1_r2_object_key: string | null
  nfe_contingencia_inicio: string | null
  nfe_contingencia_justificativa: string | null
}

async function carregarEmpresa(db: D1Database, tenantId: string, empresaId?: string | null): Promise<EmpresaRow> {
  const cols = 'id, uf, cnpj, nfe_ambiente, a1_r2_object_key, nfe_contingencia_inicio, nfe_contingencia_justificativa'
  const e = empresaId
    ? await db.prepare(`SELECT ${cols} FROM empresas WHERE id = ? AND tenant_id = ?`).bind(empresaId, tenantId).first<EmpresaRow>()
    : await db.prepare(`SELECT ${cols} FROM empresas WHERE tenant_id = ? ORDER BY created_at LIMIT 1`).bind(tenantId).first<EmpresaRow>()
  if (!e) throw new NotaCicloError('Empresa não encontrada.', 404)
  return e
}

const ufDa = (e: EmpresaRow) => (e.uf || 'SP').trim().toUpperCase()

export type PendenciaContingencia = {
  notaId: string
  numero: number | null
  serie: string | null
  status: string
  tpEmis: number
  destinatario: string | null
  valorTotal: number | null
  /** O último envio ficou sem resposta: consultar a situação na Sefaz. */
  semResposta: boolean
  /** Número anterior (envio normal sem resposta) a conferir: cancelar ou inutilizar. */
  numeroAnterior: number | null
  updatedAt: string | null
}

export type EstadoContingencia = {
  empresaId: string
  uf: string
  ambiente: 1 | 2
  ativa: boolean
  inicio: string | null
  justificativa: string | null
  /** Servidor de contingência da UF. */
  tpEmis: 6 | 7
  servidor: string
  /** NF-e emitidas no SVC desde a entrada na contingência atual. */
  emitidasNaContingencia: number
  pendencias: PendenciaContingencia[]
}

export async function estadoContingencia(db: D1Database, tenantId: string, empresaId?: string | null): Promise<EstadoContingencia> {
  const e = await carregarEmpresa(db, tenantId, empresaId)
  const uf = ufDa(e)
  const tpEmis = tpEmisSvc(uf)
  const { results } = await db
    .prepare(
      `SELECT nf.id, nf.numero, nf.serie, nf.status, nf.tp_emis, nf.valor_total, nf.updated_at,
              nf.transmissao_sem_resposta, nf.contingencia_anterior_numero, nf.contingencia_anterior_situacao,
              p.nome AS destinatario
       FROM notas_fiscais nf
       LEFT JOIN pessoas p ON p.id = nf.destinatario_id AND p.tenant_id = nf.tenant_id
       WHERE nf.tenant_id = ? AND nf.empresa_id = ? AND nf.tipo = 'nfe'
         AND ((nf.transmissao_sem_resposta = 1 AND nf.protocolo_autorizacao IS NULL) OR nf.contingencia_anterior_situacao = 'pendente')
       ORDER BY nf.updated_at DESC LIMIT 100`,
    )
    .bind(tenantId, e.id)
    .all<{
      id: string
      numero: number | null
      serie: string | null
      status: string
      tp_emis: number | null
      valor_total: number | null
      updated_at: string | null
      transmissao_sem_resposta: number | null
      contingencia_anterior_numero: number | null
      contingencia_anterior_situacao: string | null
      destinatario: string | null
    }>()
  const emitidas = e.nfe_contingencia_inicio
    ? await db
        .prepare(
          `SELECT COUNT(*) AS n FROM notas_fiscais
           WHERE tenant_id = ? AND empresa_id = ? AND tipo = 'nfe' AND tp_emis IN (6, 7) AND contingencia_inicio = ?
             AND protocolo_autorizacao IS NOT NULL`,
        )
        .bind(tenantId, e.id, e.nfe_contingencia_inicio)
        .first<{ n: number }>()
    : null
  return {
    empresaId: e.id,
    uf,
    ambiente: e.nfe_ambiente === 1 ? 1 : 2,
    ativa: Boolean(e.nfe_contingencia_inicio),
    inicio: e.nfe_contingencia_inicio,
    justificativa: e.nfe_contingencia_justificativa,
    tpEmis,
    servidor: nomeServidor(tpEmis),
    emitidasNaContingencia: Number(emitidas?.n ?? 0),
    pendencias: (results ?? []).map((r) => ({
      notaId: r.id,
      numero: r.numero,
      serie: r.serie,
      status: r.status,
      tpEmis: Number(r.tp_emis ?? 1),
      destinatario: r.destinatario,
      valorTotal: r.valor_total,
      semResposta: Number(r.transmissao_sem_resposta ?? 0) === 1,
      numeroAnterior: r.contingencia_anterior_situacao === 'pendente' ? r.contingencia_anterior_numero : null,
      updatedAt: r.updated_at,
    })),
  }
}

export async function ativarContingencia(
  db: D1Database,
  tenantId: string,
  userId: string | null,
  p: { empresaId?: string | null; justificativa: string },
): Promise<EstadoContingencia> {
  const e = await carregarEmpresa(db, tenantId, p.empresaId)
  const erros = errosJustificativaContingencia(p.justificativa)
  if (erros.length) throw new NotaCicloError(erros.join(' '))
  const just = normalizarJustificativaContingencia(p.justificativa)
  // Já em contingência: só troca o motivo; a data de entrada (dhCont) continua a mesma.
  const inicio = e.nfe_contingencia_inicio || formatDhEmiSp()
  await db
    .prepare('UPDATE empresas SET nfe_contingencia_inicio = ?, nfe_contingencia_justificativa = ?, updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?')
    .bind(inicio, just, new Date().toISOString(), userId, e.id, tenantId)
    .run()
  return estadoContingencia(db, tenantId, e.id)
}

export async function desativarContingencia(
  db: D1Database,
  tenantId: string,
  userId: string | null,
  empresaId?: string | null,
): Promise<EstadoContingencia> {
  const e = await carregarEmpresa(db, tenantId, empresaId)
  await db
    .prepare('UPDATE empresas SET nfe_contingencia_inicio = NULL, nfe_contingencia_justificativa = NULL, updated_at = ?, updated_by = ? WHERE id = ? AND tenant_id = ?')
    .bind(new Date().toISOString(), userId, e.id, tenantId)
    .run()
  return estadoContingencia(db, tenantId, e.id)
}

/** Status do serviço de autorização: Sefaz da UF (`uf`) ou SVC da UF (`svc`). */
export async function statusServicoEmpresa(
  env: Env,
  tenantId: string,
  p: { empresaId?: string | null; alvo: 'uf' | 'svc' },
): Promise<StatusServicoNfe & { uf: string; ambiente: 1 | 2 }> {
  const e = await carregarEmpresa(env.DB_SHARED, tenantId, p.empresaId)
  const uf = ufDa(e)
  const ambiente: 1 | 2 = e.nfe_ambiente === 1 ? 1 : 2
  const cert = await carregarCertA1Nota(env, tenantId, {
    empresa_id: e.id,
    filial_id: null,
    filial_a1_key: null,
    empresa_a1_key: e.a1_r2_object_key,
  } as unknown as NotaFiscalCiclo)
  const r = await consultarStatusServicoNfe(env, tenantId, {
    tpAmb: ambiente,
    uf,
    tpEmis: p.alvo === 'svc' ? tpEmisSvc(uf) : 1,
    cert,
  })
  return { ...r, uf, ambiente }
}

export type RegularizacaoNumeroAnterior = {
  numeroAnterior: number
  situacao: 'cancelada' | 'inutilizada' | 'denegada'
  protocolo: string | null
  mensagem: string
}

/**
 * Confere na Sefaz da UF o número anterior de uma nota reemitida em contingência:
 * autorizado → cancela; não consta → inutiliza; já cancelado ou denegado → só registra.
 */
export async function regularizarNumeroAnterior(
  env: Env,
  tenantId: string,
  userId: string | null,
  notaId: string,
): Promise<RegularizacaoNumeroAnterior> {
  const db = env.DB_SHARED
  const nota = await carregarNotaCiclo(db, tenantId, notaId)
  const ant = await db
    .prepare('SELECT contingencia_anterior_chave AS chave, contingencia_anterior_numero AS numero, contingencia_anterior_situacao AS situacao FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(notaId, tenantId)
    .first<{ chave: string | null; numero: number | null; situacao: string | null }>()
  if (!ant?.chave || !ant.numero || ant.situacao !== 'pendente') {
    throw new NotaCicloError('Esta nota não tem número anterior a conferir.')
  }
  const chave = normalizarChave(ant.chave)
  const cert = await carregarCertA1Nota(env, tenantId, nota)
  const tpAmb = tpAmbNota(nota)
  const uf = ufEmitenteNota(nota)

  let cons
  try {
    cons = await consultarSituacaoNfe(env, tenantId, { tpAmb, ufEmitente: uf, chave, xmlAssinadoLocal: null, cert })
  } catch (e) {
    throw new NotaCicloError(`A Sefaz ${uf} ainda não respondeu à consulta do nº ${ant.numero}: tente de novo quando ela voltar. (${e instanceof Error ? e.message : e})`, 503)
  }

  let situacao: RegularizacaoNumeroAnterior['situacao']
  let protocolo: string | null = null
  let xmlPath: string | null = null
  let mensagem: string
  if (cons.situacao === 'autorizada') {
    if (!cons.nProt) throw new NotaCicloError(`A Sefaz diz que o nº ${ant.numero} foi autorizado, mas não devolveu o protocolo: tente de novo.`, 503)
    const canc = await enviarCancelamentoNfe(env, tenantId, {
      tpAmb,
      ufEmitente: uf,
      chave,
      cnpj: cnpjDaChaveDfe(chave) ?? '',
      nProt: cons.nProt,
      xJust: `NF-e reemitida em contingencia (SVC) com o numero ${nota.numero}: o envio original ficou sem resposta da Sefaz.`,
      cert,
    })
    if (!canc.cancelada && !canc.jaCancelada) {
      await logNota(db, tenantId, notaId, `Cancelamento do nº ${ant.numero} recusado pela Sefaz (${canc.cStat}): ${canc.xMotivo}`, canc.rawSoap)
      throw new NotaCicloError(
        `O nº ${ant.numero} foi autorizado na Sefaz, mas o cancelamento foi recusado: ${canc.cStat} — ${canc.xMotivo}. ` +
          'Fora do prazo de cancelamento, fale com a contabilidade sobre o cancelamento extemporâneo.',
      )
    }
    situacao = 'cancelada'
    protocolo = canc.nProt
    if (canc.procEventoXml && env.R2_STORAGE) {
      xmlPath = `tenants/${tenantId}/nfe/${chave}-procEventoNFe-cancelamento.xml`
      await env.R2_STORAGE.put(xmlPath, canc.procEventoXml, { httpMetadata: { contentType: 'application/xml' } })
    }
    mensagem = `O nº ${ant.numero} tinha sido autorizado na Sefaz e foi cancelado (protocolo ${protocolo ?? '—'}).`
  } else if (cons.situacao === 'cancelada') {
    situacao = 'cancelada'
    protocolo = cons.nProtCancelamento
    if (cons.procEventoCancelamentoXml && env.R2_STORAGE) {
      xmlPath = `tenants/${tenantId}/nfe/${chave}-procEventoNFe-cancelamento.xml`
      await env.R2_STORAGE.put(xmlPath, cons.procEventoCancelamentoXml, { httpMetadata: { contentType: 'application/xml' } })
    }
    mensagem = `O nº ${ant.numero} já estava cancelado na Sefaz.`
  } else if (cons.situacao === 'nao_consta') {
    const inut = await inutilizarFaixa(env, tenantId, userId, {
      empresaId: nota.empresa_id,
      serie: String(nota.serie || '1'),
      ambiente: tpAmb,
      inicio: ant.numero,
      fim: ant.numero,
      justificativa: `Numero nao utilizado: a NF-e saiu em contingencia (SVC) com o numero ${nota.numero}.`,
      notaId,
      numeroAnterior: true,
    })
    situacao = 'inutilizada'
    protocolo = inut.protocolo
    mensagem = `O nº ${ant.numero} não chegou à Sefaz e foi inutilizado (protocolo ${protocolo ?? '—'}).`
  } else if (cons.situacao === 'denegada') {
    situacao = 'denegada'
    mensagem = `O nº ${ant.numero} consta como denegado na Sefaz: o número fica usado e não há o que fazer.`
  } else {
    throw new NotaCicloError(`A Sefaz respondeu ${cons.cStat} — ${cons.xMotivo} para o nº ${ant.numero}: tente de novo mais tarde.`, 503)
  }

  await db
    .prepare(
      `UPDATE notas_fiscais SET contingencia_anterior_situacao = ?, contingencia_anterior_protocolo = ?,
         contingencia_anterior_xml_path = COALESCE(?, contingencia_anterior_xml_path), updated_at = ?
       WHERE id = ? AND tenant_id = ?`,
    )
    .bind(situacao, protocolo, xmlPath, new Date().toISOString(), notaId, tenantId)
    .run()
  await logNota(db, tenantId, notaId, mensagem, cons.rawSoap)
  return { numeroAnterior: ant.numero, situacao, protocolo, mensagem }
}

async function logNota(db: D1Database, tenantId: string, notaId: string, msg: string, tecnico: string) {
  await appendNotaEventoLog(db, {
    tenantId,
    notaId,
    routePrefix: ROTA_NFE,
    friendlyMessage: msg,
    technical: tecnico.replace(/\s+/g, ' ').slice(0, 3500),
    context: 'Contingência (número anterior)',
  }).catch(() => {})
}
