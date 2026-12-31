import { describe, expect, it } from 'vitest'
import { buildDanfePreviewHtml } from '../../src/lib/nfe/danfePreviewHtml'
import { buildNfsePreviewHtml } from '../../src/lib/nfse/nfsePreviewHtml'

const emitente = {
  razaoSocial: 'Empresa <Teste> & Cia', cnpj: '14.605.209/0001-93', ie: '123', logradouro: 'Rua A', numero: '10',
  bairro: 'Centro', cidade: 'São Paulo', uf: 'SP', cep: '01310-100',
}
const pessoa = { nome: 'Cliente "Aspas"', doc: '11.222.333/0001-81', logradouro: 'Av B', numero: '2', bairro: 'X', cidade: 'Rio', uf: 'RJ', cep: '20000-000' }

describe('prévia DANFE (NF-e)', () => {
  const base = {
    numero: '12', serie: '1', naturezaOperacao: 'Venda', ambiente: '2', chaveAcesso: '35261114605209000193550010000000121000000123',
    dataEmissao: '2026-11-29', emitente, destinatario: pessoa,
    itens: [{ descricao: 'Item <1>', quantidade: 1.5, unidade: 'UN', valorUnitario: 10, valorTotal: 15, ncm: '84713012', cfop: '5102' }],
    valorTotal: 15,
  }

  it('escapa dados do cadastro (sem injeção de HTML) e marca homologação', () => {
    const html = buildDanfePreviewHtml(base)
    expect(html).toContain('Empresa &lt;Teste&gt; &amp; Cia')
    expect(html).toContain('Item &lt;1&gt;')
    expect(html).not.toContain('<Teste>')
    expect(html).toContain('Homologação')
    expect(html).toContain('14.605.209/0001-93')
    expect(html).toMatch(/R\$\s15,00/)
  })

  it('produção e destinatário não informado', () => {
    const html = buildDanfePreviewHtml({ ...base, ambiente: '1', destinatario: null, itens: [{ ...base.itens[0]!, ncm: null, cfop: null }] })
    expect(html).toContain('Produção')
    expect(html).toContain('Não informado')
  })
})

describe('prévia DANFSe (NFS-e)', () => {
  const base = {
    numero: '000013', serie: '1', ambiente: '2', protocolo: 'CHAVE123', dataEmissao: '2026-11-29', dataAutorizacao: '2026-11-29T14:37:29',
    codigoServico: '010101', descricaoServico: 'Desenvolvimento <sob medida>', aliquotaIss: 2, valorIss: 30, valorServicos: 1500,
    emitente: { ...emitente, im: '999' }, tomador: pessoa,
  }

  it('mostra serviço, alíquota e ISS escapando o texto', () => {
    const html = buildNfsePreviewHtml(base)
    expect(html).toContain('NFS-e nº 000013 · Série 1')
    expect(html).toContain('Desenvolvimento &lt;sob medida&gt;')
    expect(html).toContain('2%')
    expect(html).toMatch(/R\$\s30,00/)
    expect(html).toContain('Protocolo/Nº CHAVE123')
    expect(html).toContain('Cliente &quot;Aspas&quot;')
  })

  it('sem tomador, sem alíquota/ISS e em produção', () => {
    const html = buildNfsePreviewHtml({ ...base, ambiente: '1', tomador: null, aliquotaIss: null, valorIss: null, protocolo: null, dataEmissao: null, dataAutorizacao: null })
    expect(html).toContain('amb-producao')
    expect(html).toContain('Não informado')
    expect(html).toContain('Emissão —')
  })
})
