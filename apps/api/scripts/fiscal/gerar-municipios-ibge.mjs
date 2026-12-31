#!/usr/bin/env node
/**
 * Gera src/lib/fiscal/dados/municipiosIbge.ts (código IBGE de 7 dígitos → nome) a partir da API de
 * localidades do IBGE. A DANFSe (NT 008) manda imprimir a descrição do código do município.
 *
 *   node scripts/fiscal/gerar-municipios-ibge.mjs [arquivo.json]
 *
 * Sem arquivo, baixa https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const URL_IBGE = 'https://servicodados.ibge.gov.br/api/v1/localidades/municipios?view=nivelado'
const arquivo = process.argv[2]
const lista = arquivo ? JSON.parse(readFileSync(arquivo, 'utf8')) : await (await fetch(URL_IBGE)).json()

const linhas = lista
  .map((m) => [String(m['municipio-id']), String(m['municipio-nome']).trim()])
  .filter(([cod, nome]) => /^\d{7}$/.test(cod) && nome && !/[|\n]/.test(nome))
  .sort(([a], [b]) => a.localeCompare(b))
if (linhas.length < 5500) throw new Error(`Lista do IBGE incompleta: ${linhas.length} municípios`)

const destino = join(dirname(fileURLToPath(import.meta.url)), '../../src/lib/fiscal/dados/municipiosIbge.ts')
const corpo = linhas.map(([c, n]) => `${c}${n}`).join('|')
writeFileSync(
  destino,
  `/* eslint-disable */\n// Gerado por scripts/fiscal/gerar-municipios-ibge.mjs a partir da API de localidades do IBGE.\n` +
    `// ${linhas.length} municípios: "código de 7 dígitos" + nome, separados por "|".\n` +
    `export const MUNICIPIOS_IBGE =\n  ${JSON.stringify(corpo)}\n`,
)
console.log(`${linhas.length} municípios → ${destino}`)
