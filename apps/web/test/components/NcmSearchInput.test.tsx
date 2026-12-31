import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

const { items } = vi.hoisted(() => {
  const linha = (codigo: string, descricao: string) => ({ codigo, descricao, vigenciaInicio: '2022-04-01', vigenciaFim: '9999-12-31', vigenciaInicioBr: '01-04-2022', vigenciaFimBr: '31-12-9999' })
  const items = vi.fn(async ({ q }: { q: string }) => ({
  items: q === '3307.20'
    ? [linha('3307.20', '- Desodorantes corporais e antiperspirantes'), linha('33072010', '-- Líquidos'), linha('33072090', '-- Outros')]
    : [linha('3307', 'Preparações para barbear, desodorantes…'), linha('3307.20', '- Desodorantes corporais e antiperspirantes')],
  }))
  return { items }
})
vi.mock('../../src/services/faturamentoService', () => ({ ncmCatalogService: { items } }))

import { NcmSearchInput } from '../../src/components/cadastros/NcmSearchInput'

function Campo() {
  const [v, setV] = useState('')
  return (
    <>
      <NcmSearchInput value={v} onChange={setV} />
      <output data-testid="ncm">{v}</output>
    </>
  )
}

describe('NcmSearchInput', () => {
  it('grupo abre os códigos de 8 dígitos; só o código final vai para o campo', async () => {
    render(<Campo />)
    fireEvent.change(screen.getByPlaceholderText(/Pesquisar descrição/), { target: { value: 'desodorante' } })
    const grupo = await screen.findByText('3307.20', {}, { timeout: 2000 })
    fireEvent.click(grupo.closest('button')!)
    expect(screen.getByTestId('ncm').textContent).toBe('')
    const final = await screen.findByText('33072010', {}, { timeout: 2000 })
    fireEvent.click(final.closest('button')!)
    expect(screen.getByTestId('ncm').textContent).toBe('33072010')
  })

  it('NCM digitado incompleto mostra aviso', () => {
    render(<NcmSearchInput value="330720" onChange={() => undefined} />)
    expect(screen.getByText(/NCM incompleto \(330720\)/)).toBeInTheDocument()
  })
})
