import { describe, expect, it } from 'vitest'
import { nomeDoContentDisposition } from '../../src/utils/arquivo'

describe('nomeDoContentDisposition', () => {
  it('lê o filename do cabeçalho da API', () => {
    expect(nomeDoContentDisposition('inline; filename="DANFSe-000004.pdf"')).toBe('DANFSe-000004.pdf')
    expect(nomeDoContentDisposition('attachment; filename=DANFE-3526.pdf')).toBe('DANFE-3526.pdf')
    expect(nomeDoContentDisposition("attachment; filename*=UTF-8''Nota%20fiscal.pdf")).toBe('Nota fiscal.pdf')
  })

  it('sem cabeçalho ou sem filename → null', () => {
    expect(nomeDoContentDisposition(undefined)).toBeNull()
    expect(nomeDoContentDisposition('inline')).toBeNull()
  })
})
