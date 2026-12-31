/**
 * Responsável técnico da NF-e (grupo infRespTec, NT 2018.005): a empresa que desenvolve o sistema
 * emissor — o SISCR —, não o cliente que emite a nota. Configurado por variáveis do Worker:
 *   RESP_TEC_CNPJ, RESP_TEC_CONTATO, RESP_TEC_EMAIL, RESP_TEC_FONE
 * Sem configuração, usa o CNPJ e o telefone do próprio emitente (e-mail do cadastro ou o de suporte do
 * SISCR). O grupo é exigido por várias UFs; sem telefone válido, a geração para com mensagem clara
 * em vez de sair com número inventado.
 */
import type { Env } from '../../index'
import { normalizarCnpj, tipoDocumento } from '../documento'

export type RespTec = { cnpj: string; contato: string; email: string; fone: string }

const fone = (s: string | null | undefined) => String(s ?? '').replace(/\D/g, '').slice(0, 14)
const EMAIL_SUPORTE = 'suporte@siscr.com.br'
const emailOk = (s: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)

export function responsavelTecnico(
  env: Pick<Env, 'RESP_TEC_CNPJ' | 'RESP_TEC_CONTATO' | 'RESP_TEC_EMAIL' | 'RESP_TEC_FONE'>,
  emitente: { cnpj: string; email?: string | null; fone?: string | null },
): RespTec {
  const cfg = {
    cnpj: normalizarCnpj(env.RESP_TEC_CNPJ ?? ''),
    contato: String(env.RESP_TEC_CONTATO ?? '').trim(),
    email: String(env.RESP_TEC_EMAIL ?? '').trim(),
    fone: fone(env.RESP_TEC_FONE),
  }
  if (tipoDocumento(cfg.cnpj) === 'CNPJ' && emailOk(cfg.email) && cfg.fone.length >= 6) {
    return { ...cfg, contato: cfg.contato || 'Suporte' }
  }
  const emailEmit = String(emitente.email ?? '').trim()
  const e = {
    cnpj: normalizarCnpj(emitente.cnpj),
    contato: 'Suporte SISCR',
    email: emailOk(emailEmit) ? emailEmit : EMAIL_SUPORTE,
    fone: fone(emitente.fone),
  }
  if (e.fone.length < 6) {
    throw new Error(
      'Informe o telefone da empresa (Configurações → Empresa): ele vai no responsável técnico da NF-e (infRespTec).',
    )
  }
  return e
}
