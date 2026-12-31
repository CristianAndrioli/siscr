import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { DevolucoesTab } from '../../src/components/faturamento/DevolucoesTab'
import type { ResumoDevolucoes } from '../../src/services/devolucaoService'

const resumo = (over: Partial<ResumoDevolucoes> = {}): ResumoDevolucoes => ({
  devolucoes: [
    { id: 'd1', numero: 31, serie: '1', status: 'emitida', valor_total: 50, created_at: '2026-12-01T10:00:00Z', data_autorizacao: '2026-12-01T10:05:00Z', chave_acesso: null, itens: 1 },
    { id: 'd2', numero: 32, serie: '1', status: 'cancelada', valor_total: 25, created_at: '2026-12-02T10:00:00Z', data_autorizacao: null, chave_acesso: null, itens: 1 },
    { id: 'd3', numero: 33, serie: '1', status: 'rascunho', valor_total: 10, created_at: '2026-12-03T10:00:00Z', data_autorizacao: null, chave_acesso: null, itens: 1 },
  ],
  itens: [
    { nItem: 1, descricao: 'PARAFUSO', unidade: 'CX', quantidade: 10, devolvido: 4, emAndamento: 1, saldo: 5 },
    { nItem: 2, descricao: 'ARRUELA', unidade: 'UN', quantidade: 4, devolvido: 4, emAndamento: 0, saldo: 0 },
  ],
  ...over,
})

const abrir = (r: ResumoDevolucoes, onNova = vi.fn(), podeDevolver = true) =>
  render(
    <MemoryRouter>
      <DevolucoesTab resumo={r} podeDevolver={podeDevolver} onNovaDevolucao={onNova} />
    </MemoryRouter>,
  )

describe('DevolucoesTab', () => {
  it('lista cada nota de devolução com situação e link, e o saldo por item', async () => {
    const onNova = vi.fn()
    abrir(resumo(), onNova)
    expect(screen.getByText(/3 nota\(s\) de devolução · R\$ 50,00 autorizados/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Nº 31/1' })).toHaveAttribute('href', '/faturamento/nf-venda/d1')
    expect(screen.getByText('Cancelada')).toBeInTheDocument()
    expect(screen.getByText('Rascunho')).toBeInTheDocument()
    const linhaParafuso = screen.getByText('PARAFUSO').closest('tr')!
    expect(within(linhaParafuso).getAllByRole('cell').map((c) => c.textContent)).toEqual(['1', 'PARAFUSO', '10 CX', '4', '1', '5'])
    expect(screen.getByText(/Em andamento" são devoluções ainda não autorizadas/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Nova devolução' }))
    expect(onNova).toHaveBeenCalled()
  })

  it('nota totalmente devolvida: avisa e não oferece nova devolução', () => {
    abrir(resumo({ itens: [{ nItem: 1, descricao: 'PARAFUSO', unidade: 'CX', quantidade: 10, devolvido: 10, emAndamento: 0, saldo: 0 }] }))
    expect(screen.getByText(/nota totalmente devolvida/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Nova devolução' })).not.toBeInTheDocument()
  })
})
