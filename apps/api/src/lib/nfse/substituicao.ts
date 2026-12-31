/**
 * Substituição de NFS-e no Sistema Nacional (grupo subst da DPS): motivos, campos que não podem mudar
 * e leitura da NFS-e original. Regras do Anexo I (RN DPS_NFS-e 1.02), linhas 180–202:
 *  - Simples (MEI ou ME/EPP) que continua no Simples: competência, tomador e valor do serviço ficam
 *    iguais (E0060, E0061, E0063);
 *  - quem passa a não optante (ou continua): competência, código de tributação e local da prestação
 *    ficam iguais (E0059, E0062, E0064);
 *  - NFS-e cancelada não pode ser substituída (E0046); motivo 99 exige descrição (E0078).
 * Ao autorizar a substituta, a Sefin registra na original o evento de cancelamento por substituição.
 */
import { el, lerXml, tx } from '../xmlLeitura'
import type { OpSimpNac } from './buildDpsXml'

export const MOTIVOS_SUBSTITUICAO: { codigo: string; descricao: string }[] = [
  { codigo: '01', descricao: 'Desenquadramento de NFS-e do Simples Nacional' },
  { codigo: '02', descricao: 'Enquadramento de NFS-e no Simples Nacional' },
  { codigo: '03', descricao: 'Inclusão retroativa de imunidade/isenção' },
  { codigo: '04', descricao: 'Exclusão retroativa de imunidade/isenção' },
  { codigo: '05', descricao: 'Rejeição da NFS-e pelo tomador ou pelo intermediário' },
  { codigo: '99', descricao: 'Outros' },
]

export const XMOTIVO_MIN = 15
export const XMOTIVO_MAX = 255

export function errosMotivoSubstituicao(cMotivo: string, xMotivo?: string | null): string[] {
  if (!MOTIVOS_SUBSTITUICAO.some((m) => m.codigo === cMotivo)) return ['Motivo da substituição inválido.']
  const x = String(xMotivo ?? '').replace(/\s+/g, ' ').trim()
  if (cMotivo === '99' && (x.length < XMOTIVO_MIN || x.length > XMOTIVO_MAX)) {
    return [`No motivo "Outros", descreva o motivo com ${XMOTIVO_MIN} a ${XMOTIVO_MAX} caracteres (E0078).`]
  }
  return []
}

export type CampoTravado = 'competencia' | 'tomador' | 'valor' | 'codigoServico' | 'localPrestacao'

/** Campos que a substituta não pode mudar, pela opção do Simples na original e agora. */
export function camposTravados(_opOriginal: OpSimpNac, opAtual: OpSimpNac): CampoTravado[] {
  // Em todas as combinações a competência fica; o resto depende de para onde a empresa vai.
  return opAtual === 1 ? ['competencia', 'codigoServico', 'localPrestacao'] : ['competencia', 'tomador', 'valor']
}

export type NfseOriginal = {
  chave: string
  nNFSe: string
  dCompet: string
  opSimpNac: OpSimpNac
  vServ: number
  tomadorDoc: string
  cTribNac: string
  cTribMun: string
  nbs: string
  xDescServ: string
  pAliq: number | null
  issRetido: boolean
}

/** Dados da NFS-e autorizada (XML NFSe) que a substituição precisa respeitar. */
export function lerNfseOriginal(xml: string): NfseOriginal {
  const raiz = lerXml(xml).documentElement
  const inf = raiz?.localName === 'NFSe' ? el(raiz, 'infNFSe') : null
  if (!inf) throw new Error('O XML guardado não é de uma NFS-e autorizada.')
  const dps = el(inf, 'DPS/infDPS')
  const op = Number(tx(dps, 'prest/regTrib/opSimpNac'))
  const toma = el(dps, 'toma')
  const pAliq = tx(dps, 'valores/trib/tribMun/pAliq') || tx(inf, 'valores/pAliqAplic')
  return {
    chave: (inf.getAttribute('Id') ?? '').replace(/^NFS/, ''),
    nNFSe: tx(inf, 'nNFSe'),
    dCompet: tx(dps, 'dCompet'),
    opSimpNac: (op === 2 || op === 3 ? op : 1) as OpSimpNac,
    vServ: Number(tx(dps, 'valores/vServPrest/vServ')) || 0,
    tomadorDoc: tx(toma, 'CNPJ') || tx(toma, 'CPF') || tx(toma, 'NIF'),
    cTribNac: tx(dps, 'serv/cServ/cTribNac'),
    cTribMun: tx(dps, 'serv/cServ/cTribMun'),
    nbs: tx(dps, 'serv/cServ/cNBS'),
    xDescServ: tx(dps, 'serv/cServ/xDescServ'),
    pAliq: pAliq ? Number(pAliq) : null,
    issRetido: tx(dps, 'valores/trib/tribMun/tpRetISSQN') === '2',
  }
}
