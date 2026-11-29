/**
 * Adapter de NFS-e (Emissor Nacional) separado do pipeline SEFAZ da NF-e.
 */

export type NfseAdapterKind = 'nacional' | 'unsupported'

export function resolveNfseAdapterKind(codigoMunicipio: string | null | undefined): NfseAdapterKind {
  const c = String(codigoMunicipio ?? '').replace(/\D/g, '')
  if (c.length === 7) return 'nacional'
  return 'unsupported'
}

export function nfseAdapterLabel(kind: NfseAdapterKind): string {
  switch (kind) {
    case 'nacional':
      return 'Sistema Nacional NFS-e'
    default:
      return 'Código de município inválido para emissão'
  }
}

export type NfseTransmitInput = {
  xmlAssinado: string
  ambiente: 1 | 2
  /** CNPJ do prestador (apenas dígitos). */
  cnpjPrestador: string
  cert: { pfxBytes: ArrayBuffer; password: string }
}

export type NfseTransmitResult = {
  autorizada: boolean
  /** Número da NFS-e municipal / protocolo / chave. */
  protocolo: string | null
  chaveAcesso: string | null
  /** Código de retorno bruto (cStat, Código, HTTP…). */
  cStat: string
  xMotivo: string
  /** XML NFS-e autorizada (nacional). */
  xmlRetorno: string | null
  dhRecbto: string | null
}

export type NfseCert = { pfxBytes: ArrayBuffer; password: string }

/** Resultado de consulta (por Id da DPS ou por chave de acesso). */
export type NfseConsultaResult = {
  /** true quando a NFS-e existe no Sistema Nacional. */
  encontrada: boolean
  chaveAcesso: string | null
  /** XML da NFS-e (descompactado), quando a consulta o devolve. */
  xmlNfse: string | null
  dhProcessamento: string | null
  httpStatus: number
  mensagem: string
}

export type NfseCancelInput = {
  ambiente: 1 | 2
  chaveAcesso: string
  /** CNPJ (ou CPF) do autor do evento — o prestador. */
  cnpjAutor: string
  cMotivo: 1 | 2 | 9
  xMotivo: string
  cert: NfseCert
}

export type NfseCancelResult = {
  /** Evento de cancelamento registrado (agora ou anteriormente). */
  cancelada: boolean
  /** O evento já estava vinculado à NFS-e antes deste pedido. */
  jaCancelada: boolean
  cStat: string
  xMotivo: string
  /** XML do evento devolvido pela Sefin (descompactado), se houver. */
  xmlEvento: string | null
  /** pedRegEvento assinado enviado. */
  xmlPedido: string
  /** Identificador do evento (Id do infEvento) quando disponível. */
  protocolo: string | null
  dhProcessamento: string | null
}

export interface NfseMunicipalAdapter {
  readonly kind: NfseAdapterKind
  transmitir(
    env: import('../../index').Env,
    tenantId: string,
    input: NfseTransmitInput,
  ): Promise<NfseTransmitResult>
  /** Recupera a chave de uma DPS já processada (ex.: resposta perdida por timeout). */
  consultarPorDps(
    env: import('../../index').Env,
    tenantId: string,
    input: { idDps: string; ambiente: 1 | 2; cert: NfseCert },
  ): Promise<NfseConsultaResult>
  consultarPorChave(
    env: import('../../index').Env,
    tenantId: string,
    input: { chaveAcesso: string; ambiente: 1 | 2; cert: NfseCert },
  ): Promise<NfseConsultaResult>
  /** Evento de cancelamento (e101101). */
  cancelar(
    env: import('../../index').Env,
    tenantId: string,
    input: NfseCancelInput,
  ): Promise<NfseCancelResult>
  /** true quando o evento de cancelamento consta vinculado à NFS-e. */
  consultarCancelamento(
    env: import('../../index').Env,
    tenantId: string,
    input: { chaveAcesso: string; ambiente: 1 | 2; cert: NfseCert },
  ): Promise<{ cancelada: boolean; xmlEvento: string | null; httpStatus: number }>
}
