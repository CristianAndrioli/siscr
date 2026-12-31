import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DevolucaoModal } from '../../src/components/faturamento/DevolucaoModal'

const saldoDevolucao = vi.fn()
const criarDevolucao = vi.fn()
vi.mock('../../src/services/devolucaoService', () => ({
  saldoDevolucao: (...a: unknown[]) => saldoDevolucao(...a),
  criarDevolucao: (...a: unknown[]) => criarDevolucao(...a),
}))

const SALDO = {
  tipo: 'compra',
  origem: { chave: '41261111222333000181550010000045671000045675', numero: '4567', serie: '1', dataEmissao: '2026-11-20', destinatario: 'FORNECEDOR DE PECAS LTDA' },
  itens: [
    { nItem: 1, descricao: 'PARAFUSO', unidade: 'CX', quantidade: 10, valorUnitario: 12.5, jaDevolvido: 4, saldo: 6, cfopSugerido: '6202', produtoId: 'p1' },
    { nItem: 2, descricao: 'ARRUELA', unidade: 'UN', quantidade: 4, valorUnitario: 2.5, jaDevolvido: 0, saldo: 4, cfopSugerido: '6202', produtoId: null },
  ],
  devolucoes: [{ id: 'd1', numero: 31, serie: '1', status: 'emitida', valor_total: 50, created_at: '2026-12-01' }],
}

const abrir = (onCriada = vi.fn()) =>
  render(
    <MemoryRouter>
      <DevolucaoModal tipo="compra" origemId="e1" onClose={vi.fn()} onCriada={onCriada} />
    </MemoryRouter>,
  )

beforeEach(() => {
  saldoDevolucao.mockReset().mockResolvedValue(SALDO)
  criarDevolucao.mockReset().mockResolvedValue({ id: 'nova', numero: 32 })
})

describe('DevolucaoModal', () => {
  it('mostra o saldo, recusa quantidade acima dele e cria a devolução com CFOP e motivo', async () => {
    const onCriada = vi.fn()
    abrir(onCriada)
    expect(await screen.findByText('PARAFUSO')).toBeInTheDocument()
    expect(saldoDevolucao).toHaveBeenCalledWith('compra', 'e1')
    expect(screen.getByText(/sem produto vinculado/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'NF-e 31' })).toHaveAttribute('href', '/faturamento/nf-venda/d1')

    const criar = screen.getByRole('button', { name: /criar nota de devolução/i })
    expect(criar).toBeDisabled()
    const qtd1 = screen.getByLabelText('Quantidade a devolver do item 1')
    await userEvent.type(qtd1, '7')
    expect(criar).toBeDisabled() // acima do saldo (6)
    await userEvent.clear(qtd1)
    await userEvent.type(qtd1, '2')
    const cfop1 = screen.getByLabelText('CFOP do item 1')
    await userEvent.clear(cfop1)
    await userEvent.type(cfop1, '6411')
    await userEvent.type(screen.getByPlaceholderText(/mercadoria com defeito/), 'Peças com defeito')
    expect(screen.getByText('Itens: R$ 25,00')).toBeInTheDocument()

    await userEvent.click(criar)
    await waitFor(() => expect(onCriada).toHaveBeenCalledWith('nova'))
    expect(criarDevolucao).toHaveBeenCalledWith({
      tipo: 'compra', origemId: 'e1', itens: [{ nItem: 1, quantidade: 2, cfop: '6411' }], motivo: 'Peças com defeito',
    })
  })

  it('"devolver tudo" preenche o saldo de cada item; erro da API aparece no modal', async () => {
    criarDevolucao.mockRejectedValue({ response: { data: { error: 'Item 1 (PARAFUSO): só restam 6 CX para devolver.' } } })
    abrir()
    await screen.findByText('PARAFUSO')
    await userEvent.click(screen.getByRole('button', { name: /devolver tudo/i }))
    expect(screen.getByLabelText('Quantidade a devolver do item 1')).toHaveValue('6')
    expect(screen.getByLabelText('Quantidade a devolver do item 2')).toHaveValue('4')
    await userEvent.click(screen.getByRole('button', { name: /criar nota de devolução/i }))
    expect(await screen.findByText(/só restam 6 CX/)).toBeInTheDocument()
  })

  it('nota de origem que não pode ser devolvida mostra o motivo', async () => {
    saldoDevolucao.mockRejectedValue({ response: { data: { error: 'Esta nota não tem XML.' } } })
    abrir()
    expect(await screen.findByText('Esta nota não tem XML.')).toBeInTheDocument()
  })
})
