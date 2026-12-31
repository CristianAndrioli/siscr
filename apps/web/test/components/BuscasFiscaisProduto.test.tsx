import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const sugestoes = {
  ncm: '10063021',
  cest: [{ cest: '1700100', segmento: 'PRODUTOS ALIMENTÍCIOS', ncm: ['1006'], descricao: 'Arroz', especificidade: 4 }],
  cClassTrib: [
    { cst: '200', cClassTrib: '200003', nome: 'Vendas de produtos destinados à alimentação humana (Anexo I)', descricao: '', dispositivo: '', tipoAliquota: 'Padrão', pRedIBS: 100, pRedCBS: 100, motivo: 'LC 214/2025, Anexo I, item 1', condicao: 'Arroz das subposições 1006.20', especificidade: 4 },
    { cst: '000', cClassTrib: '000001', nome: 'Situações tributadas integralmente pelo IBS e CBS.', descricao: '', dispositivo: '', tipoAliquota: 'Padrão', pRedIBS: 0, pRedCBS: 0, motivo: 'padrão (sem redução)', condicao: null, especificidade: 0 },
  ],
}

vi.mock('../../src/services/cadastros/fiscal', async (orig) => ({
  ...(await orig<typeof import('../../src/services/cadastros/fiscal')>()),
  fiscalService: {
    cstIbsCbs: vi.fn(async () => [{ cst: '000', descricao: 'Tributação integral' }, { cst: '200', descricao: 'Alíquota reduzida' }]),
    buscarClassTrib: vi.fn(async () => []),
    sugestoesPorNcm: vi.fn(async () => sugestoes),
    sugerirNcm: vi.fn(async () => ({ fonte: 'ia', sugestoes: [{ ncm: '73181500', descricao: 'Outros parafusos', caminho: 'Parafusos > Outros parafusos', confianca: 'alta', motivo: 'parafuso de aço' }] })),
    consultarGtin: vi.fn(async () => ({ cStat: '9490', xMotivo: 'ok', encontrado: true, gtin: '7891000315507', descricao: 'ARROZ TIPO 1', ncm: '10063021', cest: ['1700100'], sugestoes })),
  },
}))

import { CamposIbsCbs, ConsultaGtin, SugestaoNcmPorDescricao, SugestoesCest } from '../../src/components/cadastros/BuscasFiscaisProduto'

beforeEach(() => vi.clearAllMocks())

describe('buscas fiscais do produto', () => {
  it('GTIN: consulta e aplica descrição, NCM e CEST', async () => {
    const aplicar = vi.fn()
    render(<ConsultaGtin gtin="7891000315507" onAplicar={aplicar} />)
    fireEvent.click(screen.getByRole('button', { name: 'Consultar na SEFAZ' }))
    await screen.findByText('ARROZ TIPO 1')
    expect(screen.getByText('1006.30.21')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Usar tudo' }))
    expect(aplicar).toHaveBeenCalledWith({ descricao: 'ARROZ TIPO 1', ncm: '10063021', cest: '1700100' })
  })

  it('GTIN incompleto não deixa consultar', () => {
    render(<ConsultaGtin gtin="789" onAplicar={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Consultar na SEFAZ' })).toBeDisabled()
  })

  it('NCM pela descrição: mostra caminho e confiança, aplica o código', async () => {
    const aplicar = vi.fn()
    render(<SugestaoNcmPorDescricao descricao="Parafuso sextavado" onAplicar={aplicar} />)
    fireEvent.click(screen.getByRole('button', { name: 'Sugerir NCM pela descrição' }))
    await screen.findByText('7318.15.00')
    expect(screen.getByText('(confiança alta)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    expect(aplicar).toHaveBeenCalledWith('73181500')
  })

  it('CEST do NCM', async () => {
    const aplicar = vi.fn()
    render(<SugestoesCest ncm="10063021" atual="" onAplicar={aplicar} />)
    await screen.findByText('17.001.00')
    fireEvent.click(screen.getByRole('button', { name: 'Usar' }))
    expect(aplicar).toHaveBeenCalledWith('1700100')
  })

  it('IBS/CBS: sugestão do NCM preenche CST e cClassTrib juntos', async () => {
    function Campo() {
      const [v, setV] = useState({ cst: '', cClassTrib: '' })
      return <CamposIbsCbs ncm="10063021" cst={v.cst} cClassTrib={v.cClassTrib} inputCls="" onChange={setV} />
    }
    render(<Campo />)
    await screen.findByText(/Anexo I, item 1/)
    expect(screen.getByText(/redução IBS 100%/)).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: 'Usar' })[0]!)
    await waitFor(() => expect(screen.getByDisplayValue('200003')).toBeInTheDocument())
    expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('200')
  })
})
