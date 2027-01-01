/**
 * Datas padrão das telas às 22h de Brasília do último dia do mês (01h UTC do dia seguinte).
 * O relógio muda depois do import das páginas: uma data calculada na carga do módulo também falha.
 */
import { render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ErrorNotificationProvider } from '../../src/context/ErrorNotificationContext'
import { ExportacoesPage } from '../../src/pages/contabilidade/ExportacoesPage'
import Cotacoes from '../../src/pages/faturamento/Cotacoes'
import { ContasPagarDetail } from '../../src/pages/financeiro/ContasPagarDetail'
import { ContasReceberDetail } from '../../src/pages/financeiro/ContasReceberDetail'
import AbastecimentoFormPage from '../../src/pages/frota/AbastecimentoFormPage'
import { OrdensServicoDetail } from '../../src/pages/frota/OrdensServicoDetail'
import InteracoesPage from '../../src/pages/vendas/InteracoesPage'

vi.mock('../../src/services/api', () => {
  const vazio = async () => ({
    data: {
      pessoas: [], contas: [], reguas: [], maquinas: [], obras: [], servicos: [], ordens: [], abastecimentos: [], empresas: [], total: 0,
      interacoes: [{ id: 'i1', pessoa_id: 'p1', pessoa_nome: 'Cliente', tipo: 'ligacao', data: '2026-11-15', descricao: 'Retorno', created_at: '2026-11-15T12:00:00.000Z' }],
      cotacoes: [{ id: 'c1', numero: '1', tipo: 'orcamento', cliente: 'Cliente', validade: '2026-12-20', desconto: 0, valor_total: 10, status: 'rascunho', created_at: '2026-12-01T01:00:00.000Z' }],
      resumo: [],
    },
  })
  return { default: { get: vi.fn(vazio), post: vi.fn(vazio), put: vi.fn(vazio), interceptors: { response: { use: vi.fn() }, request: { use: vi.fn() } } } }
})

const HOJE = '2026-11-30'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-01T01:00:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
})

/** Abre a tela e devolve os valores dos campos de data, na ordem em que aparecem. */
async function datas(pagina: ReactElement, id: string) {
  const { container } = render(
    <ErrorNotificationProvider>
      <MemoryRouter initialEntries={[`/x/${id}`]}>
        <Routes><Route path="/x/:id" element={pagina} /></Routes>
      </MemoryRouter>
    </ErrorNotificationProvider>,
  )
  await waitFor(() => expect(container.querySelector('input[type="date"]')).not.toBeNull())
  return () => [...container.querySelectorAll<HTMLInputElement>('input[type="date"]')].map((i) => i.value)
}

describe('formulário novo às 22h de Brasília', () => {
  it('conta a receber: vencimento e lançamento hoje', async () => {
    const ler = await datas(<ContasReceberDetail />, 'novo')
    expect(ler()).toEqual([HOJE, '', HOJE]) // vencimento, emissão, lançamento
  })

  it('conta a pagar: vencimento e lançamento hoje', async () => {
    const ler = await datas(<ContasPagarDetail />, 'novo')
    expect(ler()).toEqual([HOJE, '', HOJE])
  })

  it('ordem de serviço e abastecimento: data de hoje', async () => {
    expect((await datas(<OrdensServicoDetail />, 'nova'))()).toEqual([HOJE])
    expect((await datas(<AbastecimentoFormPage />, 'novo'))()).toEqual([HOJE])
  })
})

it('pacote do contador: o mês anterior ainda é outubro', async () => {
  const ler = await datas(<ExportacoesPage />, 'exportacoes')
  expect(ler().slice(0, 2)).toEqual(['2026-10-01', '2026-10-31'])
})

describe('data pura na lista não recua um dia', () => {
  const abrir = (pagina: ReactElement) =>
    render(<ErrorNotificationProvider><MemoryRouter>{pagina}</MemoryRouter></ErrorNotificationProvider>)

  it('interações', async () => {
    abrir(<InteracoesPage />)
    expect(await screen.findByText('15/11/2026')).toBeInTheDocument()
  })

  it('cotações: validade, e criação no dia de Brasília', async () => {
    abrir(<Cotacoes />)
    expect(await screen.findByText('20/12/2026')).toBeInTheDocument()
    expect(screen.getByText('30/11/2026')).toBeInTheDocument()
  })
})
