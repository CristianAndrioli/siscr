/**
 * Manifestação do destinatário da NF-e (NT 2020.001 v1.60, Ajustes SINIEF 43/23 e 14/26).
 *
 * Eventos enviados pelo destinatário ao Ambiente Nacional (cOrgao 91) pelo NFeRecepcaoEvento4:
 *  - 210210 Ciência da Operação: não é conclusiva; libera o XML completo. Até 10 dias da autorização.
 *  - 210200 Confirmação da Operação, 210220 Desconhecimento da Operação, 210240 Operação não
 *    Realizada: conclusivas, até 90 dias da autorização. Cada uma pode ser registrada até 2 vezes
 *    (nSeqEvento 1 e 2); vale a última. A ciência não cabe depois de uma conclusiva.
 */

import type { Env } from '../../index'
import { hojeBrasilia } from '../dataLocal'
import { chaveDfeFormatoValido, normalizarChave, normalizarCnpj } from '../documento'
import { signXmlEnvelopedWithA1 } from '../nfse/signNfseXml'
import { postSoapViaSefazBridge, type SefazBridgeCert } from '../nfe/sefazBridgeTransport'
import { xmlEscape } from '../nfe/xmlEscape'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

/** Recepção de eventos do Ambiente Nacional (Portal da NF-e → Relação de Serviços Web). */
export const URL_EVENTO_AN = {
  prod: 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
  hom: 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
} as const

export type TipoManifestacao = '210200' | '210210' | '210220' | '210240'

export const MANIFESTACOES: Record<
  TipoManifestacao,
  { codigo: 'confirmacao' | 'ciencia' | 'desconhecimento' | 'nao_realizada'; descEvento: string; rotulo: string; conclusiva: boolean; prazoDias: number }
> = {
  '210210': { codigo: 'ciencia', descEvento: 'Ciencia da Operacao', rotulo: 'Ciência da operação', conclusiva: false, prazoDias: 10 },
  '210200': { codigo: 'confirmacao', descEvento: 'Confirmacao da Operacao', rotulo: 'Confirmação da operação', conclusiva: true, prazoDias: 90 },
  '210220': { codigo: 'desconhecimento', descEvento: 'Desconhecimento da Operacao', rotulo: 'Desconhecimento da operação', conclusiva: true, prazoDias: 90 },
  '210240': { codigo: 'nao_realizada', descEvento: 'Operacao nao Realizada', rotulo: 'Operação não realizada', conclusiva: true, prazoDias: 90 },
}

export const TIPO_POR_CODIGO: Record<string, TipoManifestacao> = {
  ciencia: '210210',
  confirmacao: '210200',
  desconhecimento: '210220',
  nao_realizada: '210240',
}

export function ehTipoManifestacao(v: string | null | undefined): v is TipoManifestacao {
  return v === '210200' || v === '210210' || v === '210220' || v === '210240'
}

/** Cada conclusiva pode ser registrada até 2 vezes por NF-e (Ajuste SINIEF 43/23). */
export const MAX_SEQ_CONCLUSIVA = 2
export const JUSTIFICATIVA_MIN = 15
export const JUSTIFICATIVA_MAX = 255
/** Um envEvento leva até 20 eventos. */
export const EVENTOS_POR_LOTE = 20

const DIA_MS = 86_400_000

export function normalizarJustificativa(v: string | null | undefined): string {
  return String(v ?? '').replace(/\s+/g, ' ').trim()
}

/** Último dia para registrar o evento (prazo contado da autorização da NF-e). */
export function prazoManifestacao(dhAutorizacao: string | null | undefined, tipo: TipoManifestacao): Date | null {
  const base = dhAutorizacao ? Date.parse(dhAutorizacao) : NaN
  if (!Number.isFinite(base)) return null
  return new Date(base + MANIFESTACOES[tipo].prazoDias * DIA_MS)
}

export type HistoricoManifestacao = { tipo_evento: string; sequencia: number; registrada: boolean }

/**
 * Confere o pedido com as regras da NT (as mesmas que a Sefaz aplica) antes de assinar e enviar.
 * Devolve os erros e a sequência do evento.
 */
export function avaliarManifestacao(input: {
  tipo: TipoManifestacao
  situacao: string | null | undefined
  dhAutorizacao: string | null | undefined
  historico: HistoricoManifestacao[]
  justificativa?: string | null
  agora?: Date
}): { erros: string[]; sequencia: number } {
  const erros: string[] = []
  const def = MANIFESTACOES[input.tipo]
  const feitos = input.historico.filter((h) => h.registrada)
  const conclusivas = feitos.filter((h) => ehTipoManifestacao(h.tipo_evento) && MANIFESTACOES[h.tipo_evento].conclusiva)
  const mesmoTipo = feitos.filter((h) => h.tipo_evento === input.tipo)
  const sequencia = Math.max(0, ...mesmoTipo.map((h) => h.sequencia)) + 1

  if (input.tipo === '210210') {
    if (conclusivas.length) erros.push('A ciência não cabe depois da manifestação conclusiva.')
    else if (mesmoTipo.length) erros.push('A ciência da operação já foi registrada para esta nota.')
  } else {
    // O histórico vem em ordem cronológica: a última conclusiva é a que vale.
    const vigente = conclusivas.at(-1)
    if (vigente?.tipo_evento === input.tipo) erros.push(`A nota já está com "${def.rotulo}".`)
    else if (mesmoTipo.length >= MAX_SEQ_CONCLUSIVA) {
      erros.push(`"${def.rotulo}" já foi registrada ${MAX_SEQ_CONCLUSIVA} vezes nesta nota, o máximo permitido.`)
    }
  }

  if (input.situacao === 'cancelada' || input.situacao === 'denegada') {
    const s = input.situacao === 'cancelada' ? 'cancelada' : 'denegada'
    if (input.tipo === '210210') erros.push(`A Sefaz não aceita ciência de NF-e ${s}.`)
    if (input.tipo === '210220') erros.push(`A Sefaz não aceita desconhecimento de NF-e ${s}.`)
  }

  const limite = prazoManifestacao(input.dhAutorizacao, input.tipo)
  if (limite && (input.agora ?? new Date()).getTime() > limite.getTime()) {
    const d = hojeBrasilia(limite).split('-').reverse().join('/')
    erros.push(
      input.tipo === '210210'
        ? `O prazo da ciência (${def.prazoDias} dias da autorização) terminou em ${d}. Registre direto a manifestação conclusiva.`
        : `O prazo da manifestação (${def.prazoDias} dias da autorização) terminou em ${d}.`,
    )
  }

  const j = normalizarJustificativa(input.justificativa)
  if (input.tipo === '210240' && !j) erros.push('Informe a justificativa da operação não realizada.')
  if (j && (input.tipo === '210240' || input.tipo === '210220') && (j.length < JUSTIFICATIVA_MIN || j.length > JUSTIFICATIVA_MAX)) {
    erros.push(`A justificativa deve ter de ${JUSTIFICATIVA_MIN} a ${JUSTIFICATIVA_MAX} caracteres.`)
  }
  return { erros, sequencia }
}

export function buildEventoManifestacao(input: {
  chave: string
  cnpj: string
  tpAmb: 1 | 2
  tipo: TipoManifestacao
  nSeqEvento: number
  dhEvento: string
  justificativa?: string | null
}): { xml: string; id: string } {
  const chave = normalizarChave(input.chave)
  if (!chaveDfeFormatoValido(chave)) throw new Error('Chave de acesso NF-e inválida (44 posições).')
  const seq = Math.floor(input.nSeqEvento)
  const max = MANIFESTACOES[input.tipo].conclusiva ? MAX_SEQ_CONCLUSIVA : 1
  if (!(seq >= 1 && seq <= max)) throw new Error('Sequência do evento de manifestação fora do permitido.')
  const id = `ID${input.tipo}${chave}${String(seq).padStart(2, '0')}`
  const j = normalizarJustificativa(input.justificativa)
  const xJust = j && (input.tipo === '210240' || input.tipo === '210220') ? `<xJust>${xmlEscape(j)}</xJust>` : ''
  const xml =
    `<evento xmlns="${NFE_NS}" versao="1.00">` +
    `<infEvento Id="${id}">` +
    `<cOrgao>91</cOrgao>` +
    `<tpAmb>${input.tpAmb}</tpAmb>` +
    `<CNPJ>${normalizarCnpj(input.cnpj)}</CNPJ>` +
    `<chNFe>${chave}</chNFe>` +
    `<dhEvento>${xmlEscape(input.dhEvento)}</dhEvento>` +
    `<tpEvento>${input.tipo}</tpEvento>` +
    `<nSeqEvento>${seq}</nSeqEvento>` +
    `<verEvento>1.00</verEvento>` +
    `<detEvento versao="1.00">` +
    `<descEvento>${MANIFESTACOES[input.tipo].descEvento}</descEvento>` +
    xJust +
    `</detEvento>` +
    `</infEvento>` +
    `</evento>`
  return { xml, id }
}

function tag(xml: string, name: string): string | null {
  const m = xml.match(new RegExp(`<(?:[\\w.-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}>`))
  return m ? m[1]!.trim() : null
}

function stripXmlDecl(xml: string): string {
  return xml.replace(/^﻿?<\?xml[^?]*\?>\s*/i, '').trim()
}

export type ResultadoManifestacao = {
  chave: string
  /** 135/136 (registrado agora) ou 573 (já existia na Sefaz). */
  registrada: boolean
  duplicada: boolean
  cStat: string
  xMotivo: string
  nProt: string | null
  dhRegEvento: string | null
  /** procEventoNFe (evento assinado + retEvento) quando registrado agora. */
  procEventoXml: string | null
}

/** Lê o retEnvEvento de um lote: um resultado por evento, casado pela chave. */
export function parseRetLoteManifestacao(soapXml: string, eventosAssinados: Map<string, string>): ResultadoManifestacao[] {
  const cStatLote = tag(soapXml, 'cStat')
  if (!cStatLote) throw new Error('Resposta da Sefaz ao evento sem cStat — envelope inesperado.')
  const rets = soapXml.match(/<(?:[\w.-]+:)?retEvento\b[\s\S]*?<\/(?:[\w.-]+:)?retEvento>/g) ?? []
  const porChave = new Map<string, string>()
  for (const r of rets) {
    const ch = tag(r, 'chNFe')
    if (ch) porChave.set(ch, r)
  }
  return [...eventosAssinados.entries()].map(([chave, assinado]) => {
    const ret = porChave.get(chave) ?? (rets.length === 1 && eventosAssinados.size === 1 ? rets[0]! : null)
    if (!ret) {
      // Lote rejeitado inteiro (ex.: 215 schema, 280 certificado): o motivo vem no cabeçalho.
      return {
        chave, registrada: false, duplicada: false, cStat: cStatLote, xMotivo: tag(soapXml, 'xMotivo') ?? '',
        nProt: null, dhRegEvento: null, procEventoXml: null,
      }
    }
    const cStat = tag(ret, 'cStat') ?? ''
    const registrada = cStat === '135' || cStat === '136'
    const duplicada = cStat === '573'
    return {
      chave,
      registrada: registrada || duplicada,
      duplicada,
      cStat,
      xMotivo: tag(ret, 'xMotivo') ?? '',
      nProt: tag(ret, 'nProt'),
      dhRegEvento: tag(ret, 'dhRegEvento'),
      procEventoXml: registrada
        ? `<?xml version="1.0" encoding="UTF-8"?><procEventoNFe xmlns="${NFE_NS}" versao="1.00">${stripXmlDecl(assinado)}${ret}</procEventoNFe>`
        : null,
    }
  })
}

/** Assina cada evento e envia até 20 num envEvento ao Ambiente Nacional. */
export async function enviarManifestacoes(
  env: Env,
  tenantId: string,
  params: { tpAmb: 1 | 2; cert: SefazBridgeCert; eventos: Array<{ chave: string; xml: string; id: string }> },
): Promise<ResultadoManifestacao[]> {
  if (!params.eventos.length) return []
  if (params.eventos.length > EVENTOS_POR_LOTE) throw new Error(`Um lote leva no máximo ${EVENTOS_POR_LOTE} eventos.`)
  const assinados = new Map<string, string>()
  for (const e of params.eventos) {
    assinados.set(normalizarChave(e.chave), stripXmlDecl(await signXmlEnvelopedWithA1(e.xml, e.id, params.cert.pfxBytes, params.cert.password)))
  }
  const idLote = String(Date.now()).slice(-15)
  const envEvento = `<envEvento xmlns="${NFE_NS}" versao="1.00"><idLote>${idLote}</idLote>${[...assinados.values()].join('')}</envEvento>`
  const soap =
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body>` +
    `<nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4">${envEvento}</nfeDadosMsg>` +
    `</soap12:Body></soap12:Envelope>`
  const res = await postSoapViaSefazBridge(env, tenantId, {
    sefazUrl: params.tpAmb === 1 ? URL_EVENTO_AN.prod : URL_EVENTO_AN.hom,
    soapBody: soap,
    cert: params.cert,
    contentType:
      'application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4/nfeRecepcaoEvento"',
  })
  if (!res.ok && !/<(?:[\w.-]+:)?cStat\b/.test(res.text)) {
    throw new Error(`Falha no envio da manifestação: HTTP ${res.status}. ${res.text.slice(0, 240)}`)
  }
  return parseRetLoteManifestacao(res.text, assinados)
}
