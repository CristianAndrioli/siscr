/**
 * Base comum dos documentos auxiliares em PDF (DANFE, DANFSe), sobre pdf-lib (JS puro, roda no Worker).
 * Medidas em centímetros a partir do canto superior esquerdo, como nas notas técnicas.
 */
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib'
import qrcode from 'qrcode-generator'

export const CM = 72 / 2.54
export const A4 = { largura: 21, altura: 29.7 }
const PRETO = rgb(0, 0, 0)
/** Cinza claro, ~5% de densidade (NT 008, item 2.2.3). */
export const CINZA = rgb(0.95, 0.95, 0.95)

/**
 * As fontes padrão do PDF (Helvetica, métrica igual à Arial) só têm o conjunto WinAnsi: acentos do
 * português estão nele; o que não estiver (emoji, símbolos raros) vira "?".
 */
const EXTRAS_WINANSI = new Set([...'€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'])
export function winAnsi(s: unknown): string {
  return String(s ?? '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, (ch) => (EXTRAS_WINANSI.has(ch) ? ch : '?'))
}

export type Fontes = { normal: PDFFont; negrito: PDFFont }

export async function novoDocumento(titulo: string): Promise<{ doc: PDFDocument; fontes: Fontes }> {
  const doc = await PDFDocument.create()
  doc.setTitle(titulo)
  doc.setProducer('SISCR')
  doc.setCreator('SISCR')
  const fontes = { normal: await doc.embedFont(StandardFonts.Helvetica), negrito: await doc.embedFont(StandardFonts.HelveticaBold) }
  return { doc, fontes }
}

export type OpcoesTexto = {
  tamanho?: number
  negrito?: boolean
  /** Largura máxima em cm: o texto é cortado com reticências. */
  largura?: number
  alinhar?: 'esquerda' | 'centro' | 'direita'
}

/** Página A4 com coordenadas em cm a partir do topo esquerdo. */
export class Folha {
  constructor(
    readonly page: PDFPage,
    readonly fontes: Fontes,
  ) {}

  static nova(doc: PDFDocument, fontes: Fontes): Folha {
    return new Folha(doc.addPage([A4.largura * CM, A4.altura * CM]), fontes)
  }

  private y(cm: number) {
    return (A4.altura - cm) * CM
  }

  retangulo(x: number, y: number, w: number, h: number, o: { fundo?: typeof CINZA; borda?: number } = {}) {
    this.page.drawRectangle({
      x: x * CM,
      y: this.y(y + h),
      width: w * CM,
      height: h * CM,
      color: o.fundo,
      borderColor: o.borda ? PRETO : undefined,
      borderWidth: o.borda ?? 0,
    })
  }

  linha(x1: number, y1: number, x2: number, y2: number, espessura = 0.5) {
    this.page.drawLine({ start: { x: x1 * CM, y: this.y(y1) }, end: { x: x2 * CM, y: this.y(y2) }, thickness: espessura, color: PRETO })
  }

  larguraTexto(t: string, tamanho: number, negrito = false): number {
    return (negrito ? this.fontes.negrito : this.fontes.normal).widthOfTextAtSize(winAnsi(t), tamanho) / CM
  }

  /** Corta com reticências para caber em `largura` cm. */
  caber(t: string, largura: number, tamanho: number, negrito = false): string {
    let s = winAnsi(t)
    if (this.larguraTexto(s, tamanho, negrito) <= largura) return s
    while (s.length > 1 && this.larguraTexto(`${s}...`, tamanho, negrito) > largura) s = s.slice(0, -1)
    return `${s.trimEnd()}...`
  }

  /** Texto numa linha; `y` é o topo da linha. */
  texto(t: string, x: number, y: number, o: OpcoesTexto = {}) {
    const tamanho = o.tamanho ?? 7
    const s = o.largura != null ? this.caber(t, o.largura, tamanho, o.negrito) : winAnsi(t)
    const w = this.larguraTexto(s, tamanho, o.negrito)
    const dx = o.alinhar === 'centro' && o.largura ? (o.largura - w) / 2 : o.alinhar === 'direita' && o.largura ? o.largura - w : 0
    this.page.drawText(s, {
      x: (x + dx) * CM,
      y: this.y(y) - tamanho * 0.92,
      size: tamanho,
      font: o.negrito ? this.fontes.negrito : this.fontes.normal,
      color: PRETO,
    })
  }

  /** Quebra em linhas que cabem em `largura`; corta com reticências se passar de `maxLinhas`. Retorna linhas usadas. */
  paragrafo(t: string, x: number, y: number, largura: number, o: { tamanho?: number; maxLinhas?: number; negrito?: boolean } = {}): number {
    const tamanho = o.tamanho ?? 7
    const linhas = quebrarLinhas(this, winAnsi(t), largura, tamanho, o.negrito)
    const max = o.maxLinhas ?? linhas.length
    const usadas = linhas.slice(0, max)
    if (linhas.length > max && usadas.length) usadas[usadas.length - 1] = this.caber(`${usadas[usadas.length - 1]} ${linhas[max]}`, largura, tamanho, o.negrito)
    const passo = (tamanho * 1.15) / CM
    usadas.forEach((l, i) => this.texto(l, x, y + i * passo, { tamanho, negrito: o.negrito }))
    return usadas.length
  }

  /** Quantas linhas o texto ocupa em `largura` cm. */
  paragrafoLinhas(t: string, largura: number, tamanho = 7, negrito = false): number {
    return quebrarLinhas(this, winAnsi(t), largura, tamanho, negrito).length
  }

  /** Célula de formulário: rótulo pequeno em negrito em cima e o valor embaixo. */
  campo(x: number, y: number, w: number, rotulo: string, valor: string, o: { tamRotulo?: number; tamValor?: number; alinhar?: 'esquerda' | 'direita' | 'centro' } = {}) {
    const base = o.tamRotulo ?? 6
    let tamRot = base
    while (tamRot > 4.5 && this.larguraTexto(rotulo, tamRot, true) > w - 0.16) tamRot -= 0.25
    this.texto(rotulo, x + 0.08, y + 0.05, { tamanho: tamRot, negrito: true, largura: w - 0.16 })
    this.texto(valor || '-', x + 0.08, y + 0.05 + (base * 1.25) / CM, {
      tamanho: o.tamValor ?? 7,
      largura: w - 0.16,
      alinhar: o.alinhar,
    })
  }

  /** QR Code com lado `lado` cm (nível de correção M). */
  qrcode(conteudo: string, x: number, y: number, lado: number) {
    const qr = qrcode(0, 'M')
    qr.addData(conteudo)
    qr.make()
    const n = qr.getModuleCount()
    const m = lado / n
    for (let r = 0; r < n; r++) {
      // junta módulos escuros vizinhos da linha num só retângulo
      for (let c = 0; c < n; ) {
        if (!qr.isDark(r, c)) {
          c++
          continue
        }
        let fim = c
        while (fim + 1 < n && qr.isDark(r, fim + 1)) fim++
        this.retangulo(x + c * m, y + r * m, (fim - c + 1) * m + 0.001, m + 0.001, { fundo: PRETO })
        c = fim + 1
      }
    }
  }

  /** Código de barras Code 128 (ver code128) ocupando `w` × `h` cm. */
  codigoBarras(conteudo: string, x: number, y: number, w: number, h: number) {
    const barras = code128(conteudo)
    const modulos = barras.reduce((s, b) => s + b, 0)
    const m = w / modulos
    let cx = x
    barras.forEach((largura, i) => {
      if (i % 2 === 0) this.retangulo(cx, y, largura * m, h, { fundo: PRETO })
      cx += largura * m
    })
  }
}

function quebrarLinhas(f: Folha, texto: string, largura: number, tamanho: number, negrito?: boolean): string[] {
  const linhas: string[] = []
  for (const paragrafo of texto.split(/\s*\|\|\s*/)) {
    let atual = ''
    for (const palavra of paragrafo.split(/\s+/).filter(Boolean)) {
      const tentativa = atual ? `${atual} ${palavra}` : palavra
      if (f.larguraTexto(tentativa, tamanho, negrito) <= largura) atual = tentativa
      else {
        if (atual) linhas.push(atual)
        atual = f.larguraTexto(palavra, tamanho, negrito) > largura ? f.caber(palavra, largura, tamanho, negrito) : palavra
      }
    }
    if (atual) linhas.push(atual)
  }
  return linhas
}

// ─── Code 128 ──────────────────────────────────────────────────────────────────

/** Larguras de barra/espaço dos 107 símbolos do Code 128 (o 106 é o STOP, com a barra final). */
const PADROES = (
  '212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 ' +
  '123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 ' +
  '232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 ' +
  '313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 ' +
  '111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 ' +
  '111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 ' +
  '114311 411113 411311 113141 114131 311141 411131 211412 211214 211232 2331112'
).split(' ')

const START_A = 103
const START_B = 104
const START_C = 105
const CODE_A = 101
const CODE_B = 100
const CODE_C = 99

/**
 * Larguras alternadas (barra, espaço, barra…) do Code 128 para o texto, com troca automática:
 * pares de dígitos em C (chave numérica = 128C) e letras maiúsculas/dígitos ímpares em A — o híbrido
 * 128C/128A da NT 2026.004 para a chave com CNPJ alfanumérico. Caracteres fora de A caem no B.
 */
export function code128(texto: string): number[] {
  const valores: number[] = []
  type Conjunto = 'A' | 'B' | 'C'
  let atual: Conjunto | null = null
  const valorEm = (ch: string, conj: 'A' | 'B') => {
    const c = ch.charCodeAt(0)
    if (conj === 'A') return c >= 32 && c <= 95 ? c - 32 : c < 32 ? c + 64 : -1
    return c >= 32 && c <= 127 ? c - 32 : -1
  }
  const trocar = (para: Conjunto) => {
    if (atual === para) return
    if (atual === null) valores.push(para === 'A' ? START_A : para === 'B' ? START_B : START_C)
    else valores.push(para === 'A' ? CODE_A : para === 'B' ? CODE_B : CODE_C)
    atual = para
  }
  let i = 0
  while (i < texto.length) {
    const corrida = /^\d+/.exec(texto.slice(i))?.[0].length ?? 0
    // C vale a pena com 4+ dígitos (ou 2+ no fim/começo); usa par de dígitos por símbolo.
    if (corrida >= 4 || (corrida >= 2 && (i + corrida === texto.length || atual === 'C'))) {
      trocar('C')
      const pares = corrida - (corrida % 2)
      for (let k = 0; k < pares; k += 2) valores.push(Number(texto.slice(i + k, i + k + 2)))
      i += pares
      continue
    }
    const ch = texto[i]!
    const conj: 'A' | 'B' = valorEm(ch, 'A') >= 0 ? 'A' : 'B'
    trocar(conj)
    const v = valorEm(ch, conj)
    if (v < 0) throw new Error(`Caractere não suportado no Code 128: ${ch}`)
    valores.push(v)
    i++
  }
  if (atual === null) valores.push(START_C)
  const soma = valores.reduce((s, v, idx) => s + v * (idx === 0 ? 1 : idx), 0)
  valores.push(soma % 103, 106)
  return valores.flatMap((v) => [...PADROES[v]!].map(Number))
}
