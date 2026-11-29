import { describe, expect, it } from 'vitest'
import { isValidEmail, parseEmailList, renderCobrancaTemplate, utf8ToBase64 } from '../../../src/lib/email'
import { hojeBrasilia } from '../../../src/lib/cobranca/reguaCobranca'

describe('parseEmailList', () => {
  it('separa por ; , e espaço, normaliza caixa, remove inválidos e duplicados', () => {
    expect(parseEmailList('A@x.com; b@y.com.br, inv@lido  a@x.com')).toEqual(['a@x.com', 'b@y.com.br'])
  })

  it('vazio/nulo → lista vazia', () => {
    expect(parseEmailList(null)).toEqual([])
    expect(parseEmailList('   ')).toEqual([])
  })
})

describe('isValidEmail', () => {
  it.each(['a@b.co', 'nome.sobrenome+tag@empresa.com.br'])('aceita %s', (e) => expect(isValidEmail(e)).toBe(true))
  it.each(['sem-arroba', 'a@b', 'a b@c.com', '<x@y.com>'])('rejeita %s', (e) => expect(isValidEmail(e)).toBe(false))
})

describe('renderCobrancaTemplate', () => {
  const vars = { cliente: 'Ana & Cia', descricao: 'NFS-e 13', vencimento: '2026-12-05', valor: 1234.5, empresa: 'ACME' }

  it('substitui variáveis, formata data/valor em pt-BR e escapa HTML (template e valores)', () => {
    const html = renderCobrancaTemplate('Olá {cliente} <b>\n{valor} até {vencimento} — {empresa} {descricao}', vars)
    expect(html).toBe('Olá Ana &amp; Cia &lt;b&gt;<br/>R$ 1.234,50 até 05/12/2026 — ACME NFS-e 13'.replace('R$ ', 'R$ '))
  })

  it('variável desconhecida fica como texto', () => {
    expect(renderCobrancaTemplate('{inexistente}', vars)).toBe('{inexistente}')
  })
})

describe('utf8ToBase64', () => {
  it('preserva acentos (anexos de XML com "Serviço", "São Paulo")', () => {
    const texto = '<x>Serviço em São Paulo — ção</x>'
    const decodificado = new TextDecoder().decode(Uint8Array.from(atob(utf8ToBase64(texto)), (c) => c.charCodeAt(0)))
    expect(decodificado).toBe(texto)
  })
})

describe('hojeBrasilia', () => {
  it('usa o fuso de Brasília: 02:00 UTC ainda é o dia anterior', () => {
    expect(hojeBrasilia(new Date('2026-11-30T02:00:00Z'))).toBe('2026-11-29')
    expect(hojeBrasilia(new Date('2026-11-30T03:00:00Z'))).toBe('2026-11-30')
  })
})
