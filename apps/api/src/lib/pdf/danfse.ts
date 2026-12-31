/**
 * DANFSe v2.1 em PDF a partir do XML da NFS-e autorizada (NT 008 SE/CGNFSe, Anexo I — modelo padrão).
 * A API de DANFSe do ADN foi suspensa em 03/08/2026: cada emissor gera o seu.
 * Só imprime o que está no XML; campo sem informação sai com traço (nota 14).
 */
import { degrees, rgb } from 'pdf-lib'
import { municipioIbge, UF_POR_CODIGO } from '../fiscal/municipios'
import { CINZA, CM, Folha, novoDocumento, winAnsi } from './base'
import { LOGO_NFSE_PNG_BASE64 } from './dados/logoNfse'
import * as F from './formato'
import { el, lerXml, tx, type No } from '../xmlLeitura'

export type OpcoesDanfse = {
  /** Marca d'água "CANCELADA" (item 2.5.1). */
  cancelada?: boolean
  /** Marca d'água "SUBSTITUÍDA" (item 2.5.2). */
  substituida?: boolean
}

// ─── Descrições oficiais (documentação do XSD 1.02) ───────────────────────────

const OP_SIMP_NAC: Record<string, string> = {
  '1': 'Não Optante',
  '2': 'Optante - Microempreendedor Individual (MEI)',
  '3': 'Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)',
}
const REG_AP_TRIB_SN: Record<string, string> = {
  '1': 'Regime de apuração dos tributos federais e municipal pelo SN',
  '2': 'Regime de apuração dos tributos federais pelo SN e ISSQN por fora do SN conforme respectiva legislação municipal do tributo',
  '3': 'Regime de apuração dos tributos federais e municipal por fora do SN conforme respectivas legislações federal e municipal de cada tributo',
}
const REG_ESP_TRIB: Record<string, string> = {
  '0': 'Nenhum',
  '1': 'Ato Cooperado (Cooperativa)',
  '2': 'Estimativa',
  '3': 'Microempresa Municipal',
  '4': 'Notário ou Registrador',
  '5': 'Profissional Autônomo',
  '6': 'Sociedade de Profissionais',
  '9': 'Outros',
}
const TRIB_ISSQN: Record<string, string> = {
  '1': 'Operação Tributável',
  '2': 'Imunidade',
  '3': 'Exportação de Serviço',
  '4': 'Não Incidência',
}
const TP_RET_ISSQN: Record<string, string> = {
  '1': 'Não Retido',
  '2': 'Retido pelo Tomador',
  '3': 'Retido pelo Intermediário',
}
const TP_IMUNIDADE: Record<string, string> = {
  '0': 'Imunidade (tipo não informado na nota de origem)',
  '1': 'Patrimônio, renda ou serviços, uns dos outros (CF88, Art 150, VI, a)',
  '2': 'Templos de qualquer culto (CF88, Art 150, VI, b)',
  '3': 'Patrimônio, renda ou serviços dos partidos políticos, entidades sindicais, educação e assistência social (CF88, Art 150, VI, c)',
  '4': 'Livros, jornais, periódicos e o papel destinado a sua impressão (CF88, Art 150, VI, d)',
  '5': 'Fonogramas e videofonogramas musicais produzidos no Brasil (CF88, Art 150, VI, e)',
}
const TP_SUSP: Record<string, string> = {
  '1': 'Exigibilidade Suspensa por Decisão Judicial',
  '2': 'Exigibilidade Suspensa por Processo Administrativo',
}
const TP_BM: Record<string, string> = {
  '1': 'Isenção',
  '2': 'Redução da BC em percentual',
  '3': 'Redução da BC em valor',
  '4': 'Alíquota Diferenciada',
}
const TP_RET_PIS_COFINS: Record<string, string> = {
  '0': 'PIS/COFINS/CSLL Não Retidos',
  '1': 'PIS/COFINS Retidos',
  '2': 'PIS/COFINS Não Retidos',
  '3': 'PIS/COFINS/CSLL Retidos',
  '4': 'PIS/COFINS Retidos, CSLL Não Retido',
  '5': 'PIS Retido, COFINS/CSLL Não Retido',
  '6': 'COFINS Retido, PIS/CSLL Não Retido',
  '7': 'PIS Não Retido, COFINS/CSLL Retidos',
  '8': 'PIS/COFINS Não Retidos, CSLL Retido',
  '9': 'COFINS Não Retido, PIS/CSLL Retidos',
}
const TP_EMIT: Record<string, string> = { '1': 'Prestador', '2': 'Tomador', '3': 'Intermediário' }
const C_STAT: Record<string, string> = {
  '100': 'NFS-e Gerada',
  '101': 'NFS-e de Substituição Gerada',
  '102': 'NFS-e de Decisão Judicial',
  '103': 'NFS-e Avulsa',
  '107': 'NFS-e MEI',
}
const FIN_NFSE: Record<string, string> = { '0': 'NFS-e regular' }
const AMB_GER: Record<string, string> = { '1': 'Prefeitura', '2': 'Sistema Nacional da NFS-e' }
const TP_AMB: Record<string, string> = { '1': 'Produção', '2': 'Homologação' }

const desc = (mapa: Record<string, string>, v: string) => (v ? (mapa[v] ?? v) : F.TRACO)

// ─── Layout (cm, a partir do topo esquerdo; NT 008 item 2.4.5) ────────────────

const X = [0.3, 5.41, 10.51, 15.62] as const
const ESQ = 0.3
const DIR = 20.7
const LARG = DIR - ESQ
const COL = 5.09
const TOPO = 0.3
const FUNDO = 29.4
const H_LINHA = 0.64
const H_LINHA_ID = 0.67
const H_AVISO = 0.32
const LH7 = (7 * 1.18) / CM

type Celula = { col: 0 | 1 | 2 | 3; span?: number; rotulo: string; valor: string; fundo?: boolean; caixaAlta?: boolean }
type Bloco = { altura: number; desenhar: (f: Folha, y: number) => void }

const largura = (c: Celula) => {
  const fim = c.col + (c.span ?? 1)
  return (fim >= 4 ? DIR : X[fim]!) - X[c.col]! - (fim >= 4 ? 0 : 0.02)
}

function linhaDeCampos(f: Folha, y: number, celulas: Celula[], o: { tamRotulo?: number; altura?: number } = {}) {
  for (const c of celulas) {
    const w = largura(c)
    if (c.fundo) f.retangulo(X[c.col]!, y, w, o.altura ?? H_LINHA, { fundo: CINZA })
    f.campo(X[c.col]!, y, w, c.rotulo, c.valor, { tamRotulo: c.caixaAlta ? 7 : (o.tamRotulo ?? 6) })
  }
}

/** Bloco padrão: título cinza na 1ª célula da 1ª linha e linhas de campos (a 1ª sem a coluna 0). */
function blocoCampos(titulo: string, linhas: Celula[][]): Bloco {
  return {
    altura: linhas.length * H_LINHA,
    desenhar(f, y) {
      f.linha(ESQ, y, DIR, y)
      f.retangulo(X[0], y, COL, H_LINHA, { fundo: CINZA })
      f.texto(titulo, X[0] + 0.08, y + 0.1, { tamanho: 7, negrito: true, largura: COL - 0.16 })
      linhas.forEach((cel, i) => linhaDeCampos(f, y + i * H_LINHA, cel))
    },
  }
}

/** Bloco reduzido a uma frase centralizada (itens 2.3.1 e 2.3.2). */
function blocoAviso(frase: string): Bloco {
  return {
    altura: H_AVISO,
    desenhar(f, y) {
      f.linha(ESQ, y, DIR, y)
      f.texto(frase, ESQ, y + 0.05, { tamanho: 7, largura: LARG, alinhar: 'centro' })
    },
  }
}

const vazio = (...v: string[]) => v.every((s) => !s || s === F.TRACO)

// ─── Participantes ────────────────────────────────────────────────────────────

type Participante = {
  doc: string
  im: string
  fone: string
  nome: string
  municipio: string
  codigoCep: string
  endereco: string
  email: string
}

function municipioUf(cMun: string): string {
  const m = municipioIbge(cMun)
  return m ? `${m.nome} / ${m.uf}` : cMun || F.TRACO
}

function lerParticipante(p: No, emit?: No): Participante | null {
  if (!p && !emit) return null
  const v = (c: string, ce = c) => tx(p, c) || tx(emit, ce)
  const endNac = el(p, 'end/endNac')
  const endExt = el(p, 'end/endExt')
  const enderEmit = el(emit, 'enderNac')
  let municipio = F.TRACO
  let codigoCep = F.TRACO
  if (endNac) {
    municipio = municipioUf(tx(endNac, 'cMun'))
    codigoCep = `${tx(endNac, 'cMun')} / ${F.cep(tx(endNac, 'CEP'))}`
  } else if (endExt) {
    municipio = F.juntar([tx(endExt, 'xCidade'), tx(endExt, 'xEstProvReg'), tx(endExt, 'cPais')], ' / ')
    codigoCep = `${F.ou(tx(endExt, 'cPais'))} / ${F.ou(tx(endExt, 'cEndPost'))} (ext)`
  } else if (enderEmit) {
    const cMun = tx(enderEmit, 'cMun')
    municipio = municipioIbge(cMun) ? municipioUf(cMun) : F.juntar([cMun, tx(enderEmit, 'UF')], ' / ')
    codigoCep = `${F.ou(cMun)} / ${F.cep(tx(enderEmit, 'CEP'))}`
  }
  const fonteEnd = el(p, 'end') ?? enderEmit
  const naoNif = tx(p, 'cNaoNIF')
  return {
    doc: F.documento(v('CNPJ') || v('CPF') || tx(p, 'NIF')) !== F.TRACO
      ? F.documento(v('CNPJ') || v('CPF') || tx(p, 'NIF'))
      : naoNif
        ? 'NIF não informado'
        : F.TRACO,
    im: F.ou(v('IM')),
    fone: F.telefone(v('fone')),
    nome: F.ou(v('xNome')),
    municipio,
    codigoCep,
    endereco: F.ou(F.juntar([tx(fonteEnd, 'xLgr'), tx(fonteEnd, 'nro'), tx(fonteEnd, 'xCpl'), tx(fonteEnd, 'xBairro')])),
    email: F.ou(v('email')),
  }
}

function linhasParticipante(p: Participante, comIm = true): Celula[][] {
  return [
    [
      { col: 1, rotulo: 'CNPJ / CPF / NIF', valor: p.doc },
      { col: 2, rotulo: comIm ? 'Indicador Municipal (Inscrição)' : '', valor: comIm ? p.im : '' },
      { col: 3, rotulo: 'Telefone', valor: p.fone },
    ],
    [
      { col: 0, span: 2, rotulo: 'Nome / Nome Empresarial', valor: p.nome },
      { col: 2, rotulo: 'Município / Sigla UF', valor: p.municipio },
      { col: 3, rotulo: 'Código IBGE / CEP', valor: p.codigoCep },
    ],
    [
      { col: 0, span: 2, rotulo: 'Endereço', valor: p.endereco },
      { col: 2, span: 2, rotulo: 'E-mail', valor: p.email },
    ],
  ]
}

// ─── Geração ──────────────────────────────────────────────────────────────────

export async function gerarDanfsePdf(xml: string, opcoes: OpcoesDanfse = {}): Promise<Uint8Array> {
  const raiz = lerXml(xml).documentElement
  const inf = raiz && (raiz.localName === 'infNFSe' ? raiz : el(raiz, 'infNFSe'))
  if (!raiz || raiz.localName !== 'NFSe' || !inf) {
    throw new Error('O DANFSe é gerado a partir do XML da NFS-e autorizada (elemento NFSe).')
  }
  const dps = el(inf, 'DPS/infDPS')
  const valoresNfse = el(inf, 'valores')
  const ibscbs = el(inf, 'IBSCBS')
  const dpsIbscbs = el(dps, 'IBSCBS')
  const trib = el(dps, 'valores/trib')
  const tribMun = el(trib, 'tribMun')
  const tribFed = el(trib, 'tribFed')
  const totTrib = el(trib, 'totTrib')
  const regTrib = el(dps, 'prest/regTrib')

  const chave = (inf.getAttribute('Id') ?? '').replace(/^NFS/, '')
  const nNFSe = tx(inf, 'nNFSe')
  const tpAmb = tx(dps, 'tpAmb') || tx(inf, 'ambGer')
  const tpEmit = tx(dps, 'tpEmit')
  const dCompet = tx(dps, 'dCompet')
  const opSimpNac = tx(regTrib, 'opSimpNac')
  const emit = el(inf, 'emit')

  const { doc, fontes } = await novoDocumento(`DANFSe ${nNFSe}`)
  const f = Folha.nova(doc, fontes)
  const logo = await doc.embedPng(Uint8Array.from(atob(LOGO_NFSE_PNG_BASE64), (c) => c.charCodeAt(0)))

  // Cabeçalho (2.4.3)
  const cabecalho: Bloco = {
    altura: 1.16,
    desenhar(fl, y) {
      fl.retangulo(ESQ, y, LARG, 1.16, { fundo: CINZA })
      const hLogo = Math.min(0.85, (4.0 * logo.height) / logo.width)
      fl.page.drawImage(logo, {
        x: 0.49 * CM,
        y: (29.7 - (y + 0.14 + hLogo)) * CM,
        width: (hLogo * logo.width * CM) / logo.height,
        height: hLogo * CM,
      })
      fl.texto('DANFSe v2.1', 5.41, y + 0.1, { tamanho: 9, negrito: true, largura: 10.19, alinhar: 'centro' })
      fl.texto('Documento Auxiliar da NFS-e', 5.41, y + 0.44, { tamanho: 9, negrito: true, largura: 10.19, alinhar: 'centro' })
      if (tpAmb === '2') {
        fl.texto('NFS-e SEM VALIDADE JURÍDICA', 5.41, y + 0.78, { tamanho: 8, negrito: true, largura: 10.19, alinhar: 'centro' })
      }
      const ufEmi = tx(emit, 'enderNac/UF')
      const usados = fl.paragrafo(`Município: ${F.juntar([tx(inf, 'xLocEmi'), ufEmi], ' / ') || F.TRACO}`, 15.62, y + 0.1, 5.0, { tamanho: 7, maxLinhas: 2 })
      const y2 = y + 0.1 + usados * LH7
      fl.texto(`Ambiente Gerador: ${desc(AMB_GER, tx(inf, 'ambGer'))}`, 15.62, y2, { tamanho: 6, largura: 5.0 })
      fl.texto(`Tipo de Ambiente: ${desc(TP_AMB, tpAmb)}`, 15.62, y2 + 0.25, { tamanho: 6, largura: 5.0 })
    },
  }

  // Dados da NFS-e (2.1.2) + QR Code
  const dados: Bloco = {
    altura: 0.77 + 3 * H_LINHA_ID,
    desenhar(fl, y) {
      fl.linha(ESQ, y, DIR, y)
      fl.campo(ESQ, y, 15.3, 'CHAVE DE ACESSO DA NFS-e', chave || F.TRACO, { tamRotulo: 7, tamValor: 8 })
      const y1 = y + 0.77
      const ids: Celula[][] = [
        [
          { col: 0, rotulo: 'NÚMERO DA NFS-e', valor: F.ou(nNFSe) },
          { col: 1, rotulo: 'COMPETÊNCIA DA NFS-e', valor: F.data(dCompet) },
          { col: 2, rotulo: 'DATA E HORA DA EMISSÃO DA NFS-e', valor: F.dataHora(tx(inf, 'dhProc')) },
        ],
        [
          { col: 0, rotulo: 'NÚMERO DA DPS', valor: F.ou(tx(dps, 'nDPS')) },
          { col: 1, rotulo: 'SÉRIE DA DPS', valor: F.ou(tx(dps, 'serie')) },
          { col: 2, rotulo: 'DATA E HORA DA EMISSÃO DA DPS', valor: F.dataHora(tx(dps, 'dhEmi')) },
        ],
        [
          { col: 0, rotulo: 'EMITENTE DA NFS-e', valor: desc(TP_EMIT, tpEmit), fundo: true },
          { col: 1, rotulo: 'SITUAÇÃO DA NFS-e', valor: desc(C_STAT, tx(inf, 'cStat')) },
          { col: 2, rotulo: 'FINALIDADE', valor: desc(FIN_NFSE, tx(dps, 'finNFSe')) },
        ],
      ]
      ids.forEach((cel, i) => linhaDeCampos(fl, y1 + i * H_LINHA_ID, cel, { tamRotulo: 7, altura: H_LINHA_ID }))
      if (chave) fl.qrcode(`https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${chave}`, 17.48, 1.67, 1.52)
      fl.paragrafo(
        'A autenticidade desta NFS-e pode ser verificada pela leitura deste código QR ou pela consulta da chave de acesso no portal nacional da NFS-e',
        15.7,
        1.67 + 1.6,
        4.95,
        { tamanho: 6, maxLinhas: 3 },
      )
    },
  }

  // Prestador (2.1.3): quem emitiu como prestador tem nome/endereço no grupo emit
  const prest = el(dps, 'prest')
  const prestador = lerParticipante(prest, tpEmit === '1' || !tpEmit ? emit : null) ?? {
    doc: F.TRACO, im: F.TRACO, fone: F.TRACO, nome: F.TRACO, municipio: F.TRACO, codigoCep: F.TRACO, endereco: F.TRACO, email: F.TRACO,
  }
  const linhasPrest = linhasParticipante(prestador)
  linhasPrest.push([
    { col: 0, rotulo: 'Simples Nacional na Data de Competência', valor: desc(OP_SIMP_NAC, opSimpNac) },
    { col: 1, span: 2, rotulo: 'Regime de Apuração Tributária pelo SN', valor: desc(REG_AP_TRIB_SN, tx(regTrib, 'regApTribSN')) },
    { col: 3, rotulo: 'Reg. Apur. Tributária pelo SN para IBS/CBS', valor: F.TRACO },
  ])
  const blocos: Bloco[] = [cabecalho, dados, blocoCampos('PRESTADOR / FORNECEDOR', linhasPrest)]

  // Tomador (2.1.4), destinatário (2.1.5), intermediário (2.1.6)
  const toma = lerParticipante(el(dps, 'toma'), tpEmit === '2' ? emit : null)
  blocos.push(toma ? blocoCampos('TOMADOR / ADQUIRENTE', linhasParticipante(toma)) : blocoAviso('TOMADOR/ADQUIRENTE DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e'))

  const indDest = tx(dps, 'indDest') || tx(dpsIbscbs, 'indDest')
  const dest = lerParticipante(el(dps, 'dest'))
  if (dest) {
    const l = linhasParticipante(dest, false)
    l[0]![1] = { col: 2, rotulo: '', valor: '' }
    blocos.push(blocoCampos('DESTINATÁRIO DA OPERAÇÃO', l))
  } else if (indDest === '0' && toma) {
    blocos.push(blocoAviso('O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO'))
  } else {
    blocos.push(blocoAviso('DESTINATÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e'))
  }

  const interm = lerParticipante(el(dps, 'interm'), tpEmit === '3' ? emit : null)
  blocos.push(interm ? blocoCampos('INTERMEDIÁRIO DA OPERAÇÃO', linhasParticipante(interm)) : blocoAviso('INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e'))

  // Serviço prestado (2.1.7)
  const cServ = el(dps, 'serv/cServ')
  const cTribNac = tx(cServ, 'cTribNac')
  const cTribMun = tx(cServ, 'cTribMun')
  const cNbs = tx(cServ, 'cNBS')
  const cLocPrest = tx(dps, 'serv/locPrest/cLocPrestacao')
  const cPaisPrest = tx(dps, 'serv/locPrest/cPaisPrestacao')
  const localPrest = cPaisPrest
    ? F.juntar([tx(inf, 'xLocPrestacao'), cPaisPrest], ' / ')
    : F.juntar([tx(inf, 'xLocPrestacao') || municipioIbge(cLocPrest)?.nome, UF_POR_CODIGO[cLocPrest.slice(0, 2)], 'BR'], ' / ')
  const servicoCab: Celula[] = [
    {
      col: 1,
      rotulo: 'Código de Tributação Nacional / Municipal',
      valor: F.juntar([/^\d{6}$/.test(cTribNac) ? `${cTribNac.slice(0, 2)}.${cTribNac.slice(2, 4)}.${cTribNac.slice(4)}` : cTribNac, cTribMun], ' / ') || F.TRACO,
    },
    {
      col: 2,
      rotulo: 'Código da NBS',
      valor: /^\d{9}$/.test(cNbs) ? `${cNbs[0]}.${cNbs.slice(1, 5)}.${cNbs.slice(5, 7)}.${cNbs.slice(7)}` : F.ou(cNbs),
    },
    { col: 3, rotulo: 'Local da Prestação / Sigla UF / País', valor: F.ou(localPrest) },
  ]
  const descTrib = tx(inf, 'xTribMun') || tx(inf, 'xTribNac')
  const descServico = tx(cServ, 'xDescServ')

  // Tributação municipal (2.1.8)
  const tribIssqn = tx(tribMun, 'tribISSQN')
  const cLocIncid = tx(inf, 'cLocIncid')
  const linhasIss: Celula[][] = [
    [
      { col: 1, rotulo: 'Tipo de Tributação do ISSQN', valor: desc(TRIB_ISSQN, tribIssqn) },
      {
        col: 2,
        span: 2,
        rotulo: 'Município / Sigla UF / País de Incidência do ISSQN',
        valor: F.ou(
          F.juntar([tx(inf, 'xLocIncid') || municipioIbge(cLocIncid)?.nome, UF_POR_CODIGO[cLocIncid.slice(0, 2)], tx(tribMun, 'cPaisResult') || (cLocIncid ? 'BR' : '')], ' / '),
        ),
      },
    ],
  ]
  const susp = el(tribMun, 'exigSusp')
  const l2 = [tx(regTrib, 'regEspTrib'), tx(tribMun, 'tpImunidade'), tx(susp, 'tpSusp'), tx(susp, 'nProcesso')]
  if (!vazio(...l2)) {
    linhasIss.push([
      { col: 0, rotulo: 'Regime Especial de Tributação do ISSQN', valor: desc(REG_ESP_TRIB, l2[0]!) },
      { col: 1, rotulo: 'Tipo de Imunidade do ISSQN', valor: desc(TP_IMUNIDADE, l2[1]!) },
      { col: 2, rotulo: 'Suspensão da Exigibilidade do ISSQN', valor: desc(TP_SUSP, l2[2]!) },
      { col: 3, rotulo: 'Número Processo Suspensão', valor: F.ou(l2[3]) },
    ])
  }
  const vAjuste = tx(valoresNfse, 'vCalcAjusteBCISSQN') || tx(dps, 'valores/vAjusteBC/vAjusteBCISSQN')
  const vDescIncond = tx(dps, 'valores/vDescCondIncond/vDescIncond')
  const l3 = [tx(valoresNfse, 'tpBM'), tx(valoresNfse, 'vCalcBM'), vAjuste, vDescIncond]
  if (!vazio(...l3)) {
    linhasIss.push([
      { col: 0, rotulo: 'Benefício Municipal', valor: desc(TP_BM, l3[0]!) },
      { col: 1, rotulo: 'Cálculo do BM', valor: F.moeda(l3[1]) },
      { col: 2, rotulo: 'Total de Ajustes (Deduções/Reduções)', valor: F.moeda(l3[2]) },
      { col: 3, rotulo: 'Desconto Incondicionado', valor: F.moeda(l3[3]) },
    ])
  }
  linhasIss.push([
    { col: 0, rotulo: 'BC ISSQN', valor: F.moeda(tx(valoresNfse, 'vBC')) },
    { col: 1, rotulo: 'Alíquota Aplicada', valor: F.percentual(tx(valoresNfse, 'pAliqAplic') || tx(tribMun, 'pAliq')) },
    { col: 2, rotulo: 'Retenção do ISSQN', valor: desc(TP_RET_ISSQN, tx(tribMun, 'tpRetISSQN')) },
    { col: 3, rotulo: 'ISSQN Apurado', valor: F.moeda(tx(valoresNfse, 'vISSQN')) },
  ])

  // Tributação federal (2.1.9); a linha de PIS/COFINS só até a competência de 2026 (nota 7)
  const pisCofins = el(tribFed, 'piscofins')
  const linhasFed: Celula[][] = [
    [
      { col: 1, rotulo: 'IRRF', valor: F.moeda(tx(tribFed, 'vRetIRRF')) },
      { col: 2, rotulo: 'Contribuição Previdenciária - Retida', valor: F.moeda(tx(tribFed, 'vRetCP')) },
      { col: 3, rotulo: 'Contribuições Sociais - Retidas', valor: F.moeda(tx(tribFed, 'vRetCSLL')) },
    ],
  ]
  if (!dCompet || Number(dCompet.slice(0, 4)) <= 2026) {
    linhasFed.push([
      { col: 0, rotulo: 'PIS - Débito Apuração Própria', valor: F.moeda(tx(pisCofins, 'vPis')) },
      { col: 1, rotulo: 'COFINS - Débito Apuração Própria', valor: F.moeda(tx(pisCofins, 'vCofins')) },
      { col: 2, span: 2, rotulo: 'Descrição Contrib. Sociais - Retidas', valor: desc(TP_RET_PIS_COFINS, tx(pisCofins, 'tpRetPisCofins')) },
    ])
  }

  // IBS/CBS (2.1.10)
  const vIbs = el(ibscbs, 'valores')
  const tot = el(ibscbs, 'totCIBS')
  const gIbscbs = el(dpsIbscbs, 'valores/trib/gIBSCBS')
  const pct = (v: string) => (v ? F.percentual(v) : '-')
  const ajusteIbs = [tx(vIbs, 'vCalcAjusteBCIBSCBS'), tx(vIbs, 'vCalcAjusteBCLocImoveis')].filter(Boolean)
  const cLocIbs = tx(ibscbs, 'cLocalidadeIncid')
  const linhasIbs: Celula[][] = [
    [
      { col: 1, rotulo: 'CST / cClassTrib', valor: F.juntar([tx(gIbscbs, 'CST'), tx(gIbscbs, 'cClassTrib')], ' / ') || F.TRACO },
      {
        col: 2,
        span: 2,
        rotulo: 'Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF',
        valor: F.juntar([tx(dpsIbscbs, 'cIndOp'), cLocIbs, tx(ibscbs, 'xLocalidadeIncid'), UF_POR_CODIGO[cLocIbs.slice(0, 2)]], ' / ') || F.TRACO,
      },
    ],
    [
      { col: 0, rotulo: 'Ajustes da Base de Cálculo', valor: ajusteIbs.length ? F.moeda(ajusteIbs.reduce((s, v) => s + Number(v), 0)) : F.TRACO },
      { col: 1, rotulo: 'Base de Cálculo Após Ajustes', valor: F.moeda(tx(vIbs, 'vBC')) },
      {
        col: 2,
        rotulo: 'Red. Alíquota IBS UF / IBS Mun / CBS',
        valor: vIbs ? `${pct(tx(vIbs, 'uf/pRedAliqUF'))} / ${pct(tx(vIbs, 'mun/pRedAliqMun'))} / ${pct(tx(vIbs, 'fed/pRedAliqCBS'))}` : F.TRACO,
      },
      { col: 3, rotulo: 'Alíquota - IBS UF / IBS Mun', valor: vIbs ? `${pct(tx(vIbs, 'uf/pIBSUF'))} / ${pct(tx(vIbs, 'mun/pIBSMun'))}` : F.TRACO },
    ],
    [
      { col: 0, rotulo: 'Alíq. Efetiva Municipal - IBS', valor: F.percentual(tx(vIbs, 'mun/pAliqEfetMun')) },
      { col: 1, rotulo: 'Valor Apurado Municipal - IBS', valor: F.moeda(tx(tot, 'gIBS/gIBSMunTot/vIBSMun')) },
      { col: 2, rotulo: 'Alíq. Efetiva Estadual - IBS', valor: F.percentual(tx(vIbs, 'uf/pAliqEfetUF')) },
      { col: 3, rotulo: 'Valor Apurado Estadual - IBS', valor: F.moeda(tx(tot, 'gIBS/gIBSUFTot/vIBSUF')) },
    ],
    [
      { col: 0, rotulo: 'Valor Total Apurado - IBS', valor: F.moeda(tx(tot, 'gIBS/vIBSTot')) },
      { col: 1, rotulo: 'Alíquota - CBS', valor: F.percentual(tx(vIbs, 'fed/pCBS')) },
      { col: 2, rotulo: 'Alíquota Efetiva - CBS', valor: F.percentual(tx(vIbs, 'fed/pAliqEfetCBS')) },
      { col: 3, rotulo: 'Valor Total Apurado - CBS', valor: F.moeda(tx(tot, 'gCBS/vCBS')) },
    ],
  ]

  // Valor total (2.1.12)
  const vIbsTot = tx(tot, 'gIBS/vIBSTot')
  const vCbs = tx(tot, 'gCBS/vCBS')
  const totalIbsCbs = vIbsTot || vCbs ? Number(vIbsTot || 0) + Number(vCbs || 0) : null
  const vLiq = tx(valoresNfse, 'vLiq')
  const linhasTotal: Celula[][] = [
    [
      { col: 1, rotulo: 'VALOR DA OPERAÇÃO / SERVIÇO', valor: F.moeda(tx(dps, 'valores/vServPrest/vServ')), caixaAlta: true },
      { col: 2, rotulo: 'Desconto Incondicionado', valor: F.moeda(vDescIncond) },
      { col: 3, rotulo: 'Desconto Condicionado', valor: F.moeda(tx(dps, 'valores/vDescCondIncond/vDescCond')) },
    ],
    [
      { col: 0, rotulo: 'Total das Retenções (ISSQN / Federais)', valor: F.moeda(tx(valoresNfse, 'vTotalRet')) },
      { col: 1, rotulo: 'VALOR LÍQUIDO DA NFS-e', valor: F.moeda(vLiq), caixaAlta: true },
      { col: 2, rotulo: 'Total do IBS/CBS', valor: F.moeda(totalIbsCbs) },
      {
        col: 3,
        rotulo: 'VALOR LÍQUIDO DA NFS-e + IBS/CBS',
        valor: F.moeda(tx(tot, 'vTotNF') || (totalIbsCbs != null ? Number(vLiq || 0) + totalIbsCbs : vLiq)),
        fundo: true,
        caixaAlta: true,
      },
    ],
  ]

  // Informações complementares (2.1.13)
  const info: string[] = []
  const chSubst = tx(dps, 'subst/chSubstda')
  if (chSubst) info.push(`NFS-e Subst.: ${chSubst}`)
  const obra = el(dps, 'serv/obra')
  if (obra) {
    const partes = [
      tx(obra, 'cObra') && `Inf. Obra - Cód. Obra: ${tx(obra, 'cObra')}`,
      tx(obra, 'cCIB') && `Inf. Obra - CIB: ${tx(obra, 'cCIB')}`,
      tx(obra, 'inscImobFisc') && `Insc. Imob.: ${tx(obra, 'inscImobFisc')}`,
    ].filter(Boolean)
    if (partes.length) info.push(partes.join('; '))
  }
  const idEvt = tx(dps, 'serv/atvEvento/idAtvEvt')
  if (idEvt) info.push(`Cod. Evt.: ${idEvt}`)
  const xPed = tx(dps, 'serv/infoCompl/xPed')
  if (xPed) info.push(`Pedido: ${xPed}`)
  const xOutInf = tx(inf, 'xOutInf')
  if (xOutInf) info.push(xOutInf)
  const vTot = el(totTrib, 'vTotTrib')
  const pTot = el(totTrib, 'pTotTrib')
  const pSn = tx(totTrib, 'pTotTribSN')
  const lei = 'Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012:'
  if (vTot) info.push(`${lei} Federais: ${F.moeda(tx(vTot, 'vTotTribFed'))}; Estaduais: ${F.moeda(tx(vTot, 'vTotTribEst'))}; Municipais: ${F.moeda(tx(vTot, 'vTotTribMun'))}`)
  else if (pTot) info.push(`${lei} Federais: ${F.percentual(tx(pTot, 'pTotTribFed'))}; Estaduais: ${F.percentual(tx(pTot, 'pTotTribEst'))}; Municipais: ${F.percentual(tx(pTot, 'pTotTribMun'))}`)
  else if (pSn) info.push(`Alíquota no Simples Nacional: ${F.percentual(pSn)}`)
  else if (tx(totTrib, 'indTotTrib') === '0') info.push(`${lei} não informados (Decreto nº 8.264/2014)`)
  const xInfComp = tx(dps, 'serv/infoCompl/xInfComp')
  // xInfCom é o único que pode ser abreviado: vai por último.
  if (xInfComp) info.push(xInfComp)

  // Canhoto (2.1.14)
  const H_CANHOTO = 0.8
  const canhoto: Bloco = {
    altura: H_CANHOTO,
    desenhar(fl, y) {
      fl.retangulo(ESQ + 0.05, y + 0.08, LARG - 0.1, H_CANHOTO - 0.12, { borda: 0.5 })
      fl.linha(X[1], y + 0.08, X[1], y + H_CANHOTO - 0.04)
      fl.linha(X[2], y + 0.08, X[2], y + H_CANHOTO - 0.04)
      fl.campo(X[0] + 0.05, y + 0.1, COL - 0.1, 'DATA CIENTIFICAÇÃO', ' ', { tamRotulo: 6 })
      fl.campo(X[1], y + 0.1, COL, 'IDENTIFICAÇÃO E ASSINATURA', ' ', { tamRotulo: 6 })
      fl.campo(X[2], y + 0.1, DIR - X[2] - 0.05, 'Nº NFS-e / CHAVE NFS-e', `${F.ou(nNFSe)} / ${chave || F.TRACO}`, { tamRotulo: 6 })
    },
  }

  // Simples Nacional (2.1.11): suprimido para não optante (2.3.3)
  const blocoSimples = opSimpNac && opSimpNac !== '1' ? blocoCampos('SIMPLES NACIONAL', [[{ col: 1, rotulo: 'Receita Bruta no Simples Nacional', valor: F.TRACO }]]) : null

  // ── Alturas: serviço e informações complementares dividem o espaço livre (itens 2.3 e 2.5.3)
  const fixosDepois: Bloco[] = [
    tribIssqn ? blocoCampos('TRIBUTAÇÃO MUNICIPAL (ISSQN)', linhasIss) : blocoAviso('TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN'),
    blocoCampos('TRIBUTAÇÃO FEDERAL (EXCETO CBS)', linhasFed),
    blocoCampos('TRIBUTAÇÃO IBS / CBS', linhasIbs),
    ...(blocoSimples ? [blocoSimples] : []),
    blocoCampos('VALOR TOTAL DA NFS-e', linhasTotal),
  ]
  const H_SERV_CAB = H_LINHA
  const H_DESC_TRIB = 0.38
  const H_ROT = 0.3
  const altura = (bs: Bloco[]) => bs.reduce((s, b) => s + b.altura, 0)
  const livre = FUNDO - TOPO - altura(blocos) - H_SERV_CAB - H_DESC_TRIB - H_ROT - altura(fixosDepois) - H_ROT - H_CANHOTO
  const linhasDesc = f.paragrafoLinhas(descServico || F.TRACO, LARG - 0.16, 7)
  const linhasInfo = info.reduce((s, t) => s + f.paragrafoLinhas(t, LARG - 0.16, 7), 0)
  const maxTotal = Math.max(2, Math.floor((livre - 0.1) / LH7))
  const minInfo = Math.max(2, Math.min(linhasInfo, 4))
  const nDesc = Math.max(1, Math.min(linhasDesc, maxTotal - minInfo))
  const nInfo = Math.max(1, maxTotal - nDesc)

  blocos.push({
    altura: H_SERV_CAB + H_DESC_TRIB + H_ROT + nDesc * LH7 + 0.08,
    desenhar(fl, y) {
      blocoCampos('SERVIÇO PRESTADO', [servicoCab]).desenhar(fl, y)
      fl.texto(F.ou(descTrib), ESQ + 0.08, y + H_SERV_CAB + 0.05, { tamanho: 7, largura: LARG - 0.16 })
      const yd = y + H_SERV_CAB + H_DESC_TRIB
      fl.texto('Descrição do Serviço', ESQ + 0.08, yd + 0.03, { tamanho: 6, negrito: true })
      fl.paragrafo(descServico || F.TRACO, ESQ + 0.08, yd + H_ROT, LARG - 0.16, { tamanho: 7, maxLinhas: nDesc })
    },
  })
  blocos.push(...fixosDepois)
  blocos.push({
    altura: FUNDO - TOPO - H_CANHOTO - altura(blocos),
    desenhar(fl, y) {
      fl.linha(ESQ, y, DIR, y)
      fl.texto('INFORMAÇÕES COMPLEMENTARES', ESQ + 0.08, y + 0.08, { tamanho: 7, negrito: true })
      let yy = y + H_ROT + 0.05
      let restantes = nInfo
      for (const t of info) {
        if (restantes <= 0) break
        const usadas = fl.paragrafo(t, ESQ + 0.08, yy, LARG - 0.16, { tamanho: 7, maxLinhas: restantes })
        yy += usadas * LH7
        restantes -= usadas
      }
    },
  })
  blocos.push(canhoto)

  // Desenho
  f.retangulo(ESQ - 0.1, TOPO - 0.1, LARG + 0.2, FUNDO - TOPO + 0.2, { borda: 1 })
  let y = TOPO
  for (const b of blocos) {
    b.desenhar(f, y)
    y += b.altura
  }

  const marca = opcoes.cancelada ? 'CANCELADA' : opcoes.substituida ? 'SUBSTITUÍDA' : null
  if (marca) marcaDagua(f, marca)

  return doc.save()
}

/** Marca d'água diagonal, fonte normal ≥ 50 pt, cinza K35 (itens 2.5.1 e 2.5.2). */
export function marcaDagua(f: Folha, texto: string) {
  const tamanho = 80
  const s = winAnsi(texto)
  const w = f.fontes.normal.widthOfTextAtSize(s, tamanho)
  const ang = 55
  const rad = (ang * Math.PI) / 180
  const cx = (21 / 2) * CM
  const cy = (29.7 / 2) * CM
  f.page.drawText(s, {
    x: cx - (w / 2) * Math.cos(rad) + (tamanho / 3) * Math.sin(rad),
    y: cy - (w / 2) * Math.sin(rad) - (tamanho / 3) * Math.cos(rad),
    size: tamanho,
    font: f.fontes.normal,
    color: rgb(0.65, 0.65, 0.65),
    rotate: degrees(ang),
    opacity: 0.55,
  })
}
