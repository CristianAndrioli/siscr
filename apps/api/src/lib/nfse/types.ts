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

export interface NfseMunicipalAdapter {
  readonly kind: NfseAdapterKind
  transmitir(
    env: import('../../index').Env,
    tenantId: string,
    input: NfseTransmitInput,
  ): Promise<NfseTransmitResult>
}
