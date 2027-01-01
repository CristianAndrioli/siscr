/**
 * DANFE retrato em PDF a partir do XML da NF-e (nfeProc autorizado ou NFe sem protocolo, como prévia),
 * conforme o Manual de Especificações Técnicas do DANFE (MOC, Anexo I). Itens que não cabem na 1ª
 * folha seguem nas folhas seguintes com cabeçalho repetido.
 */
import { Folha, novoDocumento } from './base'
import { marcaDagua } from './danfse'
import * as F from './formato'
import { el, lerXml, primeiroFilho, todos, tx } from '../xmlLeitura'

export type OpcoesDanfe = { cancelada?: boolean }

const ESQ = 0.5
const DIR = 20.5
const LARG = DIR - ESQ
const TOPO = 0.5
const FUNDO = 29.2
const H = 0.8 // altura de caixa de campo
const H_TIT = 0.38 // título de seção
const ROT = 5.5
const VAL = 8

const MOD_FRETE: Record<string, string> = {
  '0': '0-Por conta do Emit',
  '1': '1-Por conta do Dest',
  '2': '2-Por conta de Terceiros',
  '3': '3-Próprio por conta do Rem',
  '4': '4-Próprio por conta do Dest',
  '9': '9-Sem Transporte',
}

type Alinhar = 'esquerda' | 'direita' | 'centro'

function caixa(f: Folha, x: number, y: number, w: number, rotulo: string, valor: string, o: { alinhar?: Alinhar; h?: number; tam?: number } = {}) {
  f.retangulo(x, y, w, o.h ?? H, { borda: 0.5 })
  f.campo(x, y + 0.02, w, rotulo, valor, { tamRotulo: ROT, tamValor: o.tam ?? VAL, alinhar: o.alinhar })
}

/** Linha de caixas com larguras proporcionais que somam LARG. */
function linhaCaixas(f: Folha, y: number, cel: { w: number; r: string; v: string; a?: Alinhar }[], h = H) {
  const total = cel.reduce((s, c) => s + c.w, 0)
  let x = ESQ
  for (const c of cel) {
    const w = (c.w / total) * LARG
    caixa(f, x, y, w, c.r, c.v, { alinhar: c.a, h })
    x += w
  }
}

function titulo(f: Folha, y: number, t: string) {
  f.texto(t, ESQ, y + 0.1, { tamanho: 6.5, negrito: true })
}

// ─── Itens ────────────────────────────────────────────────────────────────────

const COLUNAS: { r: string; w: number; a: Alinhar }[] = [
  { r: 'CÓDIGO PRODUTO', w: 1.55, a: 'esquerda' },
  { r: 'DESCRIÇÃO DO PRODUTO / SERVIÇO', w: 4.65, a: 'esquerda' },
  { r: 'NCM/SH', w: 1.2, a: 'centro' },
  { r: 'O/CST', w: 0.85, a: 'centro' },
  { r: 'CFOP', w: 0.75, a: 'centro' },
  { r: 'UN', w: 0.75, a: 'centro' },
  { r: 'QUANT.', w: 1.25, a: 'direita' },
  { r: 'VALOR UNIT.', w: 1.35, a: 'direita' },
  { r: 'VALOR TOTAL', w: 1.35, a: 'direita' },
  { r: 'VALOR DESC.', w: 1.1, a: 'direita' },
  { r: 'B.CÁLC. ICMS', w: 1.25, a: 'direita' },
  { r: 'VALOR ICMS', w: 1.1, a: 'direita' },
  { r: 'VALOR IPI', w: 1.0, a: 'direita' },
  { r: 'ALÍQ. ICMS', w: 0.85, a: 'direita' },
  { r: 'ALÍQ. IPI', w: 1.0, a: 'direita' },
]
const TAM_ITEM = 6.5
const LH_ITEM = (TAM_ITEM * 1.2) / (72 / 2.54)
const H_CAB_ITENS = 0.55

type Item = { valores: string[]; descricao: string[] }

function lerItem(det: Element, f: Folha): Item {
  const prod = el(det, 'prod')
  const imposto = el(det, 'imposto')
  const icms = primeiroFilho(el(imposto, 'ICMS'))
  const ipiTrib = el(imposto, 'IPI/IPITrib')
  const cst = tx(icms, 'CST') || tx(icms, 'CSOSN')
  const infAd = tx(det, 'infAdProd')
  const larguraDesc = COLUNAS[1]!.w - 0.12
  const descricao = [tx(prod, 'xProd'), infAd].filter(Boolean).flatMap((t) => quebrar(f, t, larguraDesc))
  return {
    descricao,
    valores: [
      tx(prod, 'cProd'),
      '',
      tx(prod, 'NCM'),
      cst ? `${tx(icms, 'orig')}/${cst}` : '',
      tx(prod, 'CFOP'),
      tx(prod, 'uCom'),
      F.quantidade(tx(prod, 'qCom')),
      F.numeroBr(tx(prod, 'vUnCom'), casasUnitario(tx(prod, 'vUnCom'))),
      F.numeroBr(tx(prod, 'vProd')),
      F.numeroBr(tx(prod, 'vDesc') || '0'),
      F.numeroBr(tx(icms, 'vBC') || '0'),
      F.numeroBr(tx(icms, 'vICMS') || '0'),
      F.numeroBr(tx(ipiTrib, 'vIPI') || '0'),
      F.numeroBr(tx(icms, 'pICMS') || '0'),
      F.numeroBr(tx(ipiTrib, 'pIPI') || '0'),
    ],
  }
}

/** 2 casas, ou até 4 quando o valor unitário tem mais precisão. */
function casasUnitario(v: string): number {
  const n = Number(v)
  if (!Number.isFinite(n)) return 2
  const centavos = n * 100
  return Math.abs(Math.round(centavos) - centavos) > 1e-6 ? 4 : 2
}

function quebrar(f: Folha, texto: string, largura: number): string[] {
  const linhas: string[] = []
  let atual = ''
  for (const p of texto.split(/\s+/).filter(Boolean)) {
    const t = atual ? `${atual} ${p}` : p
    if (f.larguraTexto(t, TAM_ITEM) <= largura) atual = t
    else {
      if (atual) linhas.push(atual)
      atual = f.larguraTexto(p, TAM_ITEM) > largura ? f.caber(p, largura, TAM_ITEM) : p
    }
  }
  if (atual) linhas.push(atual)
  return linhas.length ? linhas : ['']
}

const alturaItem = (i: Item) => i.descricao.length * LH_ITEM + 0.1

function cabecalhoItens(f: Folha, y: number, yFim: number) {
  titulo(f, y, 'DADOS DOS PRODUTOS / SERVIÇOS')
  const y0 = y + H_TIT
  const total = COLUNAS.reduce((s, c) => s + c.w, 0)
  let x = ESQ
  f.retangulo(ESQ, y0, LARG, yFim - y0, { borda: 0.5 })
  f.linha(ESQ, y0 + H_CAB_ITENS, DIR, y0 + H_CAB_ITENS)
  for (const [i, c] of COLUNAS.entries()) {
    const w = (c.w / total) * LARG
    if (i > 0) f.linha(x, y0, x, yFim)
    f.paragrafo(c.r, x + 0.04, y0 + 0.06, w - 0.08, { tamanho: 5, negrito: true, maxLinhas: 2 })
    x += w
  }
  return y0 + H_CAB_ITENS
}

function desenharItem(f: Folha, y: number, it: Item) {
  const total = COLUNAS.reduce((s, c) => s + c.w, 0)
  let x = ESQ
  for (const [i, c] of COLUNAS.entries()) {
    const w = (c.w / total) * LARG
    if (i === 1) it.descricao.forEach((l, k) => f.texto(l, x + 0.06, y + 0.05 + k * LH_ITEM, { tamanho: TAM_ITEM }))
    else f.texto(it.valores[i] ?? '', x + 0.05, y + 0.05, { tamanho: TAM_ITEM, largura: w - 0.1, alinhar: c.a })
    x += w
  }
}

// ─── Geração ──────────────────────────────────────────────────────────────────

export async function gerarDanfePdf(xml: string, opcoes: OpcoesDanfe = {}): Promise<Uint8Array> {
  const raiz = lerXml(xml).documentElement
  const nfe = raiz?.localName === 'NFe' ? raiz : el(raiz, 'NFe')
  const inf = el(nfe, 'infNFe')
  if (!inf) throw new Error('O DANFE é gerado a partir do XML da NF-e (nfeProc ou NFe).')
  const prot = el(raiz, 'protNFe/infProt')
  const ide = el(inf, 'ide')
  const emit = el(inf, 'emit')
  const dest = el(inf, 'dest')
  const tot = el(inf, 'total/ICMSTot')
  const transp = el(inf, 'transp')
  const infAdic = el(inf, 'infAdic')

  const chave = (inf.getAttribute('Id') ?? '').replace(/^NFe/, '') || tx(prot, 'chNFe')
  const nNF = tx(ide, 'nNF').padStart(9, '0')
  const numero = `${nNF.slice(0, 3)}.${nNF.slice(3, 6)}.${nNF.slice(6)}`
  const serie = tx(ide, 'serie').padStart(3, '0')
  const tpAmb = tx(ide, 'tpAmb')
  const autorizada = !!tx(prot, 'nProt') && ['100', '150'].includes(tx(prot, 'cStat'))

  const { doc, fontes } = await novoDocumento(`DANFE ${tx(ide, 'nNF')}`)
  const medida = Folha.nova(doc, fontes)
  doc.removePage(0)

  const itens = todos(inf, 'det').map((d) => lerItem(d, medida))

  // Informações complementares (fisco primeiro, depois contribuinte e observações)
  const info = [
    tpAmb === '2' ? 'NF-e EMITIDA EM AMBIENTE DE HOMOLOGAÇÃO - SEM VALOR FISCAL' : '',
    !autorizada ? 'DOCUMENTO SEM PROTOCOLO DE AUTORIZAÇÃO - PRÉ-VISUALIZAÇÃO' : '',
    // Contingência SVC (tpEmis 6/7): o DANFE é o comum; o aviso diz desde quando e por quê.
    ['6', '7'].includes(tx(ide, 'tpEmis'))
      ? `EMITIDA EM CONTINGÊNCIA (${tx(ide, 'tpEmis') === '6' ? 'SVC-AN' : 'SVC-RS'}) - ENTRADA EM ${F.dataHora(tx(ide, 'dhCont'))} - MOTIVO: ${tx(ide, 'xJust')}`
      : '',
    tx(infAdic, 'infAdFisco') && `Inf. fisco: ${tx(infAdic, 'infAdFisco')}`,
    tx(infAdic, 'infCpl'),
    ...todos(infAdic, 'obsCont').map((o) => `${o.getAttribute('xCampo') ?? ''}: ${tx(o, 'xTexto')}`),
  ].filter(Boolean)

  const temIss = !!el(inf, 'total/ISSQNtot')
  const dups = todos(inf, 'cobr/dup')
  const fat = el(inf, 'cobr/fat')

  // Alturas da 1ª folha
  const H_CANHOTO = 1.75
  const H_CAB = 3.3
  const yCab1 = TOPO + H_CANHOTO
  const yNat = yCab1 + H_CAB
  const yDest = yNat + 2 * H
  const yFat = yDest + H_TIT + 3 * H
  const linhasDup = Math.ceil(dups.length / 6)
  const H_FAT = dups.length ? H_TIT + linhasDup * 0.65 : fat ? H_TIT + H : 0
  const yImp = yFat + H_FAT
  const yTransp = yImp + H_TIT + 2 * H
  const yItens1 = yTransp + H_TIT + 3 * H
  const H_ADIC = 2.9
  const H_ISS = temIss ? H_TIT + H : 0
  const yFimItens1 = FUNDO - H_ADIC - H_TIT - H_ISS
  const yItensN = TOPO + H_CAB

  // Paginação dos itens
  const paginas: Item[][] = [[]]
  let disponivel = yFimItens1 - (yItens1 + H_TIT + H_CAB_ITENS)
  for (const it of itens) {
    const h = alturaItem(it)
    if (h > disponivel && paginas[paginas.length - 1]!.length) {
      paginas.push([])
      disponivel = FUNDO - (yItensN + H_TIT + H_CAB_ITENS)
    }
    paginas[paginas.length - 1]!.push(it)
    disponivel -= h
  }
  const nFolhas = paginas.length

  const cabecalho = (f: Folha, y: number, folha: number) => {
    // Emitente
    f.retangulo(ESQ, y, 8.0, H_CAB, { borda: 0.5 })
    f.texto('IDENTIFICAÇÃO DO EMITENTE', ESQ + 0.1, y + 0.08, { tamanho: ROT, negrito: true })
    const enderEmit = el(emit, 'enderEmit')
    const nomeLinhas = f.paragrafo(tx(emit, 'xNome'), ESQ + 0.1, y + 0.45, 7.8, { tamanho: 10, negrito: true, maxLinhas: 2 })
    const linhasEnd = [
      F.juntar([F.juntar([tx(enderEmit, 'xLgr'), tx(enderEmit, 'nro')]), tx(enderEmit, 'xCpl')], ' - '),
      F.juntar([tx(enderEmit, 'xBairro'), F.cep(tx(enderEmit, 'CEP'))], ' - '),
      F.juntar([tx(enderEmit, 'xMun'), tx(enderEmit, 'UF')], ' - '),
      tx(enderEmit, 'fone') ? `Fone: ${F.telefone(tx(enderEmit, 'fone'))}` : '',
    ].filter(Boolean)
    linhasEnd.forEach((l, i) => f.texto(l, ESQ + 0.1, y + 0.55 + nomeLinhas * 0.42 + i * 0.32, { tamanho: 7.5, largura: 7.8 }))

    // Quadro DANFE
    const xd = ESQ + 8.0
    f.retangulo(xd, y, 3.4, H_CAB, { borda: 0.5 })
    f.texto('DANFE', xd, y + 0.12, { tamanho: 13, negrito: true, largura: 3.4, alinhar: 'centro' })
    f.paragrafo('DOCUMENTO AUXILIAR DA NOTA FISCAL ELETRÔNICA', xd + 0.25, y + 0.62, 2.9, { tamanho: 6, maxLinhas: 3 })
    f.texto('0 - ENTRADA', xd + 0.25, y + 1.45, { tamanho: 7 })
    f.texto('1 - SAÍDA', xd + 0.25, y + 1.76, { tamanho: 7 })
    f.retangulo(xd + 2.45, y + 1.45, 0.6, 0.55, { borda: 0.5 })
    f.texto(tx(ide, 'tpNF') || '-', xd + 2.45, y + 1.54, { tamanho: 11, negrito: true, largura: 0.6, alinhar: 'centro' })
    f.texto(`Nº ${numero}`, xd, y + 2.2, { tamanho: 8.5, negrito: true, largura: 3.4, alinhar: 'centro' })
    f.texto(`SÉRIE ${serie}`, xd, y + 2.58, { tamanho: 8, negrito: true, largura: 3.4, alinhar: 'centro' })
    f.texto(`FOLHA ${folha}/${nFolhas}`, xd, y + 2.92, { tamanho: 7, largura: 3.4, alinhar: 'centro' })

    // Código de barras e chave
    const xc = xd + 3.4
    const wc = DIR - xc
    f.retangulo(xc, y, wc, 1.35, { borda: 0.5 })
    if (chave) f.codigoBarras(chave, xc + 0.3, y + 0.15, wc - 0.6, 1.05)
    caixa(f, xc, y + 1.35, wc, 'CHAVE DE ACESSO', chave.replace(/(.{4})/g, '$1 ').trim() || '-', { alinhar: 'centro', tam: 8.5 })
    f.retangulo(xc, y + 1.35 + H, wc, H_CAB - 1.35 - H, { borda: 0.5 })
    f.paragrafo(
      'Consulta de autenticidade no portal nacional da NF-e www.nfe.fazenda.gov.br/portal ou no site da Sefaz Autorizadora',
      xc + 0.2,
      y + 1.35 + H + 0.25,
      wc - 0.4,
      { tamanho: 7.5, maxLinhas: 3 },
    )
  }

  const nomeDest = tx(dest, 'xNome')
  const enderDest = el(dest, 'enderDest')

  for (const [p, itensPag] of paginas.entries()) {
    const f = Folha.nova(doc, fontes)
    const primeira = p === 0

    if (primeira) {
      // Canhoto
      f.retangulo(ESQ, TOPO, 16.2, 0.8, { borda: 0.5 })
      f.paragrafo(
        `RECEBEMOS DE ${tx(emit, 'xNome')} OS PRODUTOS E/OU SERVIÇOS CONSTANTES DA NOTA FISCAL ELETRÔNICA INDICADA AO LADO. ` +
          `EMISSÃO: ${F.data(tx(ide, 'dhEmi'))} VALOR TOTAL: ${F.moeda(tx(tot, 'vNF'))} DESTINATÁRIO: ${nomeDest || '-'}`,
        ESQ + 0.1,
        TOPO + 0.08,
        16.0,
        { tamanho: 6, maxLinhas: 3 },
      )
      caixa(f, ESQ, TOPO + 0.8, 4.0, 'DATA DE RECEBIMENTO', ' ')
      caixa(f, ESQ + 4.0, TOPO + 0.8, 12.2, 'IDENTIFICAÇÃO E ASSINATURA DO RECEBEDOR', ' ')
      f.retangulo(ESQ + 16.2, TOPO, LARG - 16.2, 1.6, { borda: 0.5 })
      f.texto('NF-e', ESQ + 16.2, TOPO + 0.15, { tamanho: 11, negrito: true, largura: LARG - 16.2, alinhar: 'centro' })
      f.texto(`Nº ${numero}`, ESQ + 16.2, TOPO + 0.65, { tamanho: 8, negrito: true, largura: LARG - 16.2, alinhar: 'centro' })
      f.texto(`SÉRIE ${serie}`, ESQ + 16.2, TOPO + 1.05, { tamanho: 8, negrito: true, largura: LARG - 16.2, alinhar: 'centro' })
      for (let x = ESQ; x < DIR; x += 0.3) f.linha(x, TOPO + 1.68, Math.min(x + 0.15, DIR), TOPO + 1.68, 0.4)

      cabecalho(f, yCab1, 1)

      const protocolo = autorizada ? `${tx(prot, 'nProt')} - ${F.dataHora(tx(prot, 'dhRecbto'))}` : 'SEM PROTOCOLO (PRÉ-VISUALIZAÇÃO)'
      linhaCaixas(f, yNat, [
        { w: 11.4, r: 'NATUREZA DA OPERAÇÃO', v: tx(ide, 'natOp') },
        { w: 8.6, r: 'PROTOCOLO DE AUTORIZAÇÃO DE USO', v: protocolo, a: 'centro' },
      ])
      linhaCaixas(f, yNat + H, [
        { w: 1, r: 'INSCRIÇÃO ESTADUAL', v: F.ou(tx(emit, 'IE')) },
        { w: 1, r: 'INSCRIÇÃO ESTADUAL DO SUBST. TRIBUT.', v: F.ou(tx(emit, 'IEST')) },
        { w: 1, r: 'CNPJ / CPF', v: F.documento(tx(emit, 'CNPJ') || tx(emit, 'CPF')) },
      ])

      titulo(f, yDest, 'DESTINATÁRIO / REMETENTE')
      const y1 = yDest + H_TIT
      linhaCaixas(f, y1, [
        { w: 12.3, r: 'NOME / RAZÃO SOCIAL', v: F.ou(nomeDest) },
        { w: 4.7, r: 'CNPJ / CPF', v: F.documento(tx(dest, 'CNPJ') || tx(dest, 'CPF') || tx(dest, 'idEstrangeiro')), a: 'centro' },
        { w: 3.0, r: 'DATA DA EMISSÃO', v: F.data(tx(ide, 'dhEmi')), a: 'centro' },
      ])
      linhaCaixas(f, y1 + H, [
        { w: 9.3, r: 'ENDEREÇO', v: F.ou(F.juntar([F.juntar([tx(enderDest, 'xLgr'), tx(enderDest, 'nro')]), tx(enderDest, 'xCpl')], ' - ')) },
        { w: 4.5, r: 'BAIRRO / DISTRITO', v: F.ou(tx(enderDest, 'xBairro')) },
        { w: 3.2, r: 'CEP', v: F.cep(tx(enderDest, 'CEP')), a: 'centro' },
        { w: 3.0, r: 'DATA DA SAÍDA/ENTRADA', v: tx(ide, 'dhSaiEnt') ? F.data(tx(ide, 'dhSaiEnt')) : ' ', a: 'centro' },
      ])
      linhaCaixas(f, y1 + 2 * H, [
        { w: 7.3, r: 'MUNICÍPIO', v: F.ou(tx(enderDest, 'xMun')) },
        { w: 3.7, r: 'FONE / FAX', v: F.telefone(tx(enderDest, 'fone')) },
        { w: 1.0, r: 'UF', v: F.ou(tx(enderDest, 'UF')), a: 'centro' },
        { w: 5.0, r: 'INSCRIÇÃO ESTADUAL', v: F.ou(tx(dest, 'IE')) },
        { w: 3.0, r: 'HORA DA SAÍDA/ENTRADA', v: tx(ide, 'dhSaiEnt') ? F.hora(tx(ide, 'dhSaiEnt')) : ' ', a: 'centro' },
      ])

      if (H_FAT) {
        titulo(f, yFat, 'FATURA / DUPLICATAS')
        const yd = yFat + H_TIT
        if (dups.length) {
          const w = LARG / 6
          dups.forEach((d, i) => {
            const x = ESQ + (i % 6) * w
            const yy = yd + Math.floor(i / 6) * 0.65
            f.retangulo(x, yy, w, 0.65, { borda: 0.5 })
            f.texto(`Num.: ${tx(d, 'nDup')}`, x + 0.08, yy + 0.04, { tamanho: 6, largura: w - 0.16 })
            f.texto(`Venc.: ${F.data(tx(d, 'dVenc'))}`, x + 0.08, yy + 0.24, { tamanho: 6, largura: w - 0.16 })
            f.texto(`Valor: ${F.moeda(tx(d, 'vDup'))}`, x + 0.08, yy + 0.44, { tamanho: 6, largura: w - 0.16 })
          })
        } else {
          linhaCaixas(f, yd, [
            { w: 1, r: 'NÚMERO DA FATURA', v: F.ou(tx(fat, 'nFat')) },
            { w: 1, r: 'VALOR ORIGINAL', v: F.moeda(tx(fat, 'vOrig')), a: 'direita' },
            { w: 1, r: 'VALOR DO DESCONTO', v: F.moeda(tx(fat, 'vDesc')), a: 'direita' },
            { w: 1, r: 'VALOR LÍQUIDO', v: F.moeda(tx(fat, 'vLiq')), a: 'direita' },
          ])
        }
      }

      titulo(f, yImp, 'CÁLCULO DO IMPOSTO')
      const n = (c: string) => F.numeroBr(tx(tot, c) || '0')
      linhaCaixas(f, yImp + H_TIT, [
        { w: 1, r: 'BASE DE CÁLC. DO ICMS', v: n('vBC'), a: 'direita' },
        { w: 1, r: 'VALOR DO ICMS', v: n('vICMS'), a: 'direita' },
        { w: 1, r: 'BASE DE CÁLC. ICMS S.T.', v: n('vBCST'), a: 'direita' },
        { w: 1, r: 'VALOR DO ICMS SUBST.', v: n('vST'), a: 'direita' },
        { w: 1, r: 'V. IMP. IMPORTAÇÃO', v: n('vII'), a: 'direita' },
        { w: 1, r: 'V. ICMS UF REMET.', v: n('vICMSUFRemet'), a: 'direita' },
        { w: 1, r: 'V. FCP UF DEST.', v: n('vFCPUFDest'), a: 'direita' },
        { w: 1, r: 'VALOR DO PIS', v: n('vPIS'), a: 'direita' },
        { w: 1.15, r: 'V. TOTAL PRODUTOS', v: n('vProd'), a: 'direita' },
      ])
      linhaCaixas(f, yImp + H_TIT + H, [
        { w: 1, r: 'VALOR DO FRETE', v: n('vFrete'), a: 'direita' },
        { w: 1, r: 'VALOR DO SEGURO', v: n('vSeg'), a: 'direita' },
        { w: 1, r: 'DESCONTO', v: n('vDesc'), a: 'direita' },
        { w: 1, r: 'OUTRAS DESPESAS', v: n('vOutro'), a: 'direita' },
        { w: 1, r: 'VALOR TOTAL IPI', v: n('vIPI'), a: 'direita' },
        { w: 1, r: 'V. ICMS UF DEST.', v: n('vICMSUFDest'), a: 'direita' },
        { w: 1, r: 'V. TOT. TRIB.', v: n('vTotTrib'), a: 'direita' },
        { w: 1, r: 'VALOR DA COFINS', v: n('vCOFINS'), a: 'direita' },
        { w: 1.15, r: 'V. TOTAL DA NOTA', v: n('vNF'), a: 'direita' },
      ])

      titulo(f, yTransp, 'TRANSPORTADOR / VOLUMES TRANSPORTADOS')
      const transporta = el(transp, 'transporta')
      const veic = el(transp, 'veicTransp')
      const vols = todos(transp, 'vol')
      const somaVol = (c: string) => {
        const vs = vols.map((v) => tx(v, c)).filter(Boolean)
        return vs.length ? vs.reduce((s, v) => s + Number(v), 0) : null
      }
      const unico = (c: string) => [...new Set(vols.map((v) => tx(v, c)).filter(Boolean))].join(', ')
      const yt = yTransp + H_TIT
      linhaCaixas(f, yt, [
        { w: 6.5, r: 'NOME / RAZÃO SOCIAL', v: F.ou(tx(transporta, 'xNome')) },
        { w: 3.4, r: 'FRETE', v: MOD_FRETE[tx(transp, 'modFrete')] ?? F.ou(tx(transp, 'modFrete')) },
        { w: 2.2, r: 'CÓDIGO ANTT', v: F.ou(tx(veic, 'RNTC')) },
        { w: 2.2, r: 'PLACA DO VEÍCULO', v: F.ou(tx(veic, 'placa')) },
        { w: 0.8, r: 'UF', v: F.ou(tx(veic, 'UF')), a: 'centro' },
        { w: 4.9, r: 'CNPJ / CPF', v: F.documento(tx(transporta, 'CNPJ') || tx(transporta, 'CPF')) },
      ])
      linhaCaixas(f, yt + H, [
        { w: 9.8, r: 'ENDEREÇO', v: F.ou(tx(transporta, 'xEnder')) },
        { w: 4.5, r: 'MUNICÍPIO', v: F.ou(tx(transporta, 'xMun')) },
        { w: 0.8, r: 'UF', v: F.ou(tx(transporta, 'UF')), a: 'centro' },
        { w: 4.9, r: 'INSCRIÇÃO ESTADUAL', v: F.ou(tx(transporta, 'IE')) },
      ])
      const qVol = somaVol('qVol')
      const pesoB = somaVol('pesoB')
      const pesoL = somaVol('pesoL')
      linhaCaixas(f, yt + 2 * H, [
        { w: 2.4, r: 'QUANTIDADE', v: qVol == null ? F.TRACO : String(qVol), a: 'direita' },
        { w: 3.4, r: 'ESPÉCIE', v: F.ou(unico('esp')) },
        { w: 3.4, r: 'MARCA', v: F.ou(unico('marca')) },
        { w: 3.4, r: 'NUMERAÇÃO', v: F.ou(unico('nVol')) },
        { w: 3.7, r: 'PESO BRUTO', v: pesoB == null ? F.TRACO : F.numeroBr(pesoB, 3), a: 'direita' },
        { w: 3.7, r: 'PESO LÍQUIDO', v: pesoL == null ? F.TRACO : F.numeroBr(pesoL, 3), a: 'direita' },
      ])
    } else {
      cabecalho(f, TOPO, p + 1)
    }

    // Itens
    const yIni = primeira ? yItens1 : yItensN
    const yFim = primeira ? yFimItens1 : FUNDO
    let y = cabecalhoItens(f, yIni, yFim)
    for (const it of itensPag) {
      desenharItem(f, y, it)
      y += alturaItem(it)
      if (it !== itensPag[itensPag.length - 1]) {
        for (let x = ESQ + 0.1; x < DIR - 0.1; x += 0.25) f.linha(x, y, Math.min(x + 0.1, DIR - 0.1), y, 0.25)
      }
    }

    if (primeira) {
      if (temIss) {
        const iss = el(inf, 'total/ISSQNtot')
        titulo(f, yFimItens1, 'CÁLCULO DO ISSQN')
        linhaCaixas(f, yFimItens1 + H_TIT, [
          { w: 1, r: 'INSCRIÇÃO MUNICIPAL', v: F.ou(tx(emit, 'IM')) },
          { w: 1, r: 'VALOR TOTAL DOS SERVIÇOS', v: F.numeroBr(tx(iss, 'vServ') || '0'), a: 'direita' },
          { w: 1, r: 'BASE DE CÁLCULO DO ISSQN', v: F.numeroBr(tx(iss, 'vBC') || '0'), a: 'direita' },
          { w: 1, r: 'VALOR TOTAL DO ISSQN', v: F.numeroBr(tx(iss, 'vISS') || '0'), a: 'direita' },
        ])
      }
      const ya = FUNDO - H_ADIC
      titulo(f, ya, 'DADOS ADICIONAIS')
      const hAd = H_ADIC - H_TIT
      f.retangulo(ESQ, ya + H_TIT, 13.0, hAd, { borda: 0.5 })
      f.texto('INFORMAÇÕES COMPLEMENTARES', ESQ + 0.08, ya + H_TIT + 0.05, { tamanho: ROT, negrito: true })
      const lh = (6.5 * 1.18) / (72 / 2.54)
      let restantes = Math.floor((hAd - 0.35) / lh)
      let yy = ya + H_TIT + 0.3
      for (const t of info) {
        if (restantes <= 0) break
        const usadas = f.paragrafo(t, ESQ + 0.08, yy, 12.84, { tamanho: 6.5, maxLinhas: restantes })
        yy += usadas * lh
        restantes -= usadas
      }
      f.retangulo(ESQ + 13.0, ya + H_TIT, LARG - 13.0, hAd, { borda: 0.5 })
      f.texto('RESERVADO AO FISCO', ESQ + 13.08, ya + H_TIT + 0.05, { tamanho: ROT, negrito: true })
    }

    if (opcoes.cancelada) marcaDagua(f, 'CANCELADA')
    else if (tpAmb === '2' || !autorizada) marcaDagua(f, 'SEM VALOR FISCAL')
  }

  return doc.save()
}
