/**
 * Validação contra os XSD oficiais (libxml2 em WebAssembly, via xmllint-wasm).
 *
 * Pacotes em test/fixtures/xsd/ (baixados dos portais oficiais, arquivos sem alteração):
 *  - nfe/          NF-e 4.00 — Pacote de Liberação 010i v1.03 (NT 2025.002 v1.60 / NT 2026.011), portal nfe.fazenda.gov.br
 *  - nfe-evento/   Eventos NF-e (envEvento 1.00) do pacote CNPJ alfanumérico NT 2026.004 v1.01
 *  - nfe-gtin/     Consulta GTIN (consGTIN 1.00), NT 2022.001
 *  - nfe-cce/      Carta de Correção (envEvento/e110110 1.00) — Pacote de Liberação Evento CCe v1.01
 *  - nfe-inut/     Inutilização (inutNFe 4.00): leiaute e tipos do PL 010d v1.03 (CNPJ alfanumérico) +
 *                  inutNFe_v4.00.xsd (elemento raiz) do PL 009p, que o 010d não repete
 *  - nfe-distdfe/  Distribuição DF-e (distDFeInt / resNFe / resEvento 1.01) — Pacote de Liberação Distribuição de DF-e v1.04
 *  - nfe-manif/    Manifestação do destinatário (envEvento 210200/210210/210220/210240 1.00) — Evento Manifesta Destinatário v1.01
 *  - nfse-1.01/    NFS-e Nacional, leiaute 1.01 (esquemas-xsd-v1.01-20260209), gov.br/nfse
 *  - nfse-1.02/    NFS-e Nacional, leiaute 1.02 / NT 009 (esquemas-xsd-v1.02-20261208), gov.br/nfse
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateXML } from 'xmllint-wasm'

export type PacoteXsd =
  | 'nfe'
  | 'nfe-evento'
  | 'nfe-cce'
  | 'nfe-inut'
  | 'nfe-gtin'
  | 'nfe-distdfe'
  | 'nfe-manif'
  | 'nfse-1.01'
  | 'nfse-1.02'

/**
 * Em XSD, "^" e "$" num xs:pattern são caracteres literais (a expressão já é ancorada), e o libxml2
 * segue isso à risca. O XSD 1.01 da NFS-e tem "^0{0,4}\d{1,5}$" na série; a Sefin trata como âncora
 * (e o 1.02 corrigiu). Para não acusar falso erro, as âncoras são removidas em memória.
 */
function semAncoras(xsd: string): string {
  return xsd.replace(/(<xs:pattern value=")\^([^"]*?)\$(")/g, (_m, a: string, corpo: string, b: string) => a + corpo + b)
}

const RAIZ = join(__dirname, '..', 'fixtures', 'xsd')
const cache = new Map<PacoteXsd, { fileName: string; contents: string }[]>()

function arquivos(pacote: PacoteXsd) {
  let a = cache.get(pacote)
  if (!a) {
    const dir = join(RAIZ, pacote)
    a = readdirSync(dir)
      .filter((f) => f.endsWith('.xsd'))
      .map((f) => ({ fileName: f, contents: semAncoras(readFileSync(join(dir, f), 'utf8')) }))
    cache.set(pacote, a)
  }
  return a
}

/** Valida `xml` contra o schema `principal` do pacote. Devolve as mensagens do libxml2 (vazio = válido). */
export async function validarXsd(xml: string, pacote: PacoteXsd, principal: string): Promise<string[]> {
  const todos = arquivos(pacote)
  const main = todos.find((f) => f.fileName === principal)
  if (!main) throw new Error(`${principal} não está em fixtures/xsd/${pacote}`)
  const r = await validateXML({
    xml: [{ fileName: 'documento.xml', contents: xml }],
    schema: [main],
    preload: todos.filter((f) => f !== main),
  })
  return r.valid ? [] : r.errors.map((e) => e.message.trim())
}
