import { resolveNfseAdapterKind, type NfseMunicipalAdapter } from './types'
import { nacionalAdapter } from './adapters/nacional'

export function getNfseAdapter(codigoMunicipio: string | null | undefined): NfseMunicipalAdapter {
  const kind = resolveNfseAdapterKind(codigoMunicipio)
  if (kind === 'nacional') return nacionalAdapter
  throw new Error(
    `Município IBGE "${codigoMunicipio || '—'}" sem adapter NFS-e. ` +
      'Nesta versão o fluxo é exclusivo do Emissor Nacional. Configure o código do município em Empresas/Filiais.',
  )
}

export {
  resolveNfseAdapterKind,
  nfseAdapterLabel,
} from './types'
export type { NfseAdapterKind, NfseTransmitResult } from './types'
