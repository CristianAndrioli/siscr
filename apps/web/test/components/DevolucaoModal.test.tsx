import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DevolucaoModal } from '../../src/components/faturamento/DevolucaoModal'

const saldoDevolucao = vi.fn()
const criarDevolucao = vi.fn()
vi.mock('../../src/services/devolucaoService', async (orig) => ({
  ...(await orig<typeof import('../../src/services/devolucaoService')>()),
  saldoDevolucao: (...a: unknown[]) => saldoDevolucao(...a),
  criarDevolucao: (...a: unknown[]) => criarDevolucao(...a),
}))

const SALDO = {
  tipo: 'compra',
  origem: { chave: '41261111222333000181550010000045671000045675', numero: '4567', serie: '1', dataEmissao: '2026-11-20', destinatario: 'FORNECEDOR DE PECAS LTDA' },
  itens: [
    {
      nItem: 1, descricao: 'PARAFUSO', unidade: 'CX', quantidade: 10, valorUnitario: 12.5, jaDevolvido: 4, saldo: 6, cfopSugerido: '6202', produtoId: 'p1',
      comSt: false, cfops: { revenda: '6202', industrializacao: '6201', uso_consumo: '6556', ativo: '6553' },
    },
    {
      nItem: 2, descricao: 'ARRUELA', unidade: 'UN', quantidade: 4, valorUnitario: 2.5, jaDevolvido: 0, saldo: 4, cfopSugerido: '6411', produtoId: null,
      comSt: true, cfops: { revenda: '6411', industrializacao: '6410', uso_consumo: '6413', ativo: '6412' },
    },
  ],
  opcoesCfop: [
    { cfop: '6202', rotulo: 'Revenda', descricao: 'Devolução de compra para comercialização', st: false },
    { cfop: '6411', rotulo: 'Revenda com ST', descricao: 'Devolução de compra para comercialização com ST', st: true },
    { cfop: '6201', rotulo: 'Industrialização', descricao: 'x', st: false },
    { cfop: '6410', rotulo: 'Industrialização com ST', descricao: 'x', st: true },
    { cfop: '6556', rotulo: 'Uso e consumo', descricao: 'Devolução de compra de material de uso ou consumo', st: false },
    { cfop: '6413', rotulo: 'Uso e consumo com ST', descricao: 'x', st: true },
    { cfop: '6553', rotulo: 'Ativo imobilizado', descricao: 'x', st: false },
    { cfop: '6412', rotulo: 'Ativo imobilizado com ST', descricao: 'x', st: true },
  ],
  finalidadeSugerida: 'revenda',
  mei: false,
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
    // Finalidade da compra recalcula o CFOP de todos os itens (o item com ST usa a variante com ST).
    expect(screen.getByLabelText('CFOP do item 2')).toHaveValue('6411')
    expect(screen.getByText('ST')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByLabelText(/esta compra foi para/i), 'uso_consumo')
    expect(screen.getByLabelText('CFOP do item 1')).toHaveValue('6556')
    expect(screen.getByLabelText('CFOP do item 2')).toHaveValue('6413')
    // Cada item só oferece a família que combina com ele: sem ST (item 1) e com ST (item 2).
    const item1 = within(screen.getByLabelText('CFOP do item 1'))
    const item2 = within(screen.getByLabelText('CFOP do item 2'))
    expect(item1.queryByRole('option', { name: '6411 — Revenda com ST' })).not.toBeInTheDocument()
    expect(item2.queryByRole('option', { name: '6202 — Revenda' })).not.toBeInTheDocument()
    expect(item2.getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['6411', '6410', '6413', '6412'])
    // Ainda dá para trocar item a item, só entre as opções válidas.
    await userEvent.selectOptions(screen.getByLabelText('CFOP do item 1'), '6553')
    expect(within(screen.getByLabelText('CFOP do item 1')).getByRole('option', { name: '6556 — Uso e consumo' })).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText(/mercadoria com defeito/), 'Peças com defeito')
    expect(screen.getByText('Itens: R$ 25,00')).toBeInTheDocument()

    await userEvent.click(criar)
    await waitFor(() => expect(onCriada).toHaveBeenCalledWith('nova'))
    expect(criarDevolucao).toHaveBeenCalledWith({
      tipo: 'compra', origemId: 'e1', itens: [{ nItem: 1, quantidade: 2, cfop: '6553' }], finalidade: 'uso_consumo', motivo: 'Peças com defeito',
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
