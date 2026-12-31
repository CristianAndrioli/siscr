/** Leitura simples de XML fiscal (ignora namespaces): documentos auxiliares em PDF e devolução de NF-e. */
import { DOMParser } from '@xmldom/xmldom'

export type No = Element | null | undefined

export function lerXml(xml: string): Document {
  const erros: string[] = []
  const doc = new DOMParser({
    errorHandler: { error: (m) => erros.push(String(m)), fatalError: (m) => erros.push(String(m)) },
  }).parseFromString(xml, 'text/xml')
  if (erros.length || !doc?.documentElement) throw new Error(`XML inválido: ${erros[0] ?? 'sem elemento raiz'}`)
  return doc
}

function filhos(el: Element, nome: string): Element[] {
  const out: Element[] = []
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && ((n as Element).localName ?? (n as Element).nodeName) === nome) out.push(n as Element)
  }
  return out
}

/** Elemento pelo caminho de filhos ("infDPS/prest/end"); `*` em qualquer profundidade só no 1º passo. */
export function el(base: No, caminho: string): Element | null {
  if (!base) return null
  let atual: Element | null = base
  for (const passo of caminho.split('/').filter(Boolean)) {
    if (!atual) return null
    atual = filhos(atual, passo)[0] ?? null
  }
  return atual
}

export function todos(base: No, caminho: string): Element[] {
  if (!base) return []
  const partes = caminho.split('/').filter(Boolean)
  const ultimo = partes.pop()!
  const pai = partes.length ? el(base, partes.join('/')) : base
  return pai ? filhos(pai, ultimo) : []
}

/** Texto do elemento no caminho ('' se não existir). */
export function tx(base: No, caminho: string): string {
  const e = el(base, caminho)
  return e?.textContent?.trim() ?? ''
}

/** Primeiro filho elemento (ex.: o grupo ICMSxx dentro de ICMS). */
export function primeiroFilho(base: No): Element | null {
  if (!base) return null
  for (let n = base.firstChild; n; n = n.nextSibling) if (n.nodeType === 1) return n as Element
  return null
}

/** Primeiro descendente com o nome, em qualquer profundidade. */
export function busca(base: No, nome: string): Element | null {
  if (!base) return null
  const lista = base.getElementsByTagNameNS('*', nome)
  return lista.length ? (lista.item(0) as Element) : null
}
