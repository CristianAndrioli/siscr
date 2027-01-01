import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import DfePage from '../../src/pages/entrada/DfePage'
import type { DfeNota } from '../../src/services/entradaService'

vi.mock('../../src/services/api', () => ({
  default: { get: vi.fn(async () => ({ data: { empresas: [{ id: 'e1', razao_social: 'Minha Empresa' }] } })) },
}))

const dfeListarNotas = vi.fn()
const dfeStatus = vi.fn()
const dfeManifestar = vi.fn()
const dfeConsultar = vi.fn()
vi.mock('../../src/services/entradaService', async (orig) => ({
  ...(await orig<typeof import('../../src/services/entradaService')>()),
  dfeListarNotas: (...a: unknown[]) => dfeListarNotas(...a),
  dfeStatus: (...a: unknown[]) => dfeStatus(...a),
  dfeManifestar: (...a: unknown[]) => dfeManifestar(...a),
  dfeConsultar: (...a: unknown[]) => dfeConsultar(...a),
}))

const emDias = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString()

const nota = (p: Partial<DfeNota>): DfeNota => ({
  id: 'n1', empresa_id: 'e1', chave_acesso: '35261211222333000181550010000045671000045675', emitente_cnpj: '11222333000181',
  emitente_nome: 'FORNECEDOR LTDA', emitente_ie: null, valor_total: 140.5, dh_emissao: emDias(-2), dh_autorizacao: emDias(-2),
  situacao: 'autorizada', manifestacao: null, manifestacao_em: null, status: 'nova', nf_entrada_id: null, tem_xml_completo: false,
  prazo_ciencia: emDias(8), prazo_conclusiva: emDias(88), ...p,
})

const NOTAS = [
  nota({}),
  nota({ id: 'n2', emitente_nome: 'DISTRIBUIDORA SA', manifestacao: '210210', tem_xml_completo: true }),
  nota({ id: 'n3', emitente_nome: 'CANCELADORA ME', situacao: 'cancelada' }),
]

const abrir = () =>
  render(
    <MemoryRouter initialEntries={['/entrada/dfe']}>
      <Routes>
        <Route path="/entrada/dfe" element={<DfePage />} />
        <Route path="/entrada/nf-e/nova" element={<p>WIZARD DE ENTRADA</p>} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  vi.clearAllMocks()
  dfeListarNotas.mockResolvedValue(NOTAS)
  dfeStatus.mockResolvedValue({ ult_nsu: '4', max_nsu: '4', ultima_consulta_em: null, ultimo_status: 'ok', ultimo_erro: null, proxima_consulta_em: null })
  dfeManifestar.mockResolvedValue({ resultados: [{ id: 'n1', chave: 'x', ok: true, message: 'ok' }], message: 'Ciência da operação registrada.' })
})

describe('Notas recebidas', () => {
  it('mostra situação, manifestação e prazo; ciência a todas só nas autorizadas sem manifestação', async () => {
    abrir()
    const linha = (await screen.findByText('FORNECEDOR LTDA')).closest('tr')!
    expect(within(linha).getByText('Sem manifestação')).toBeInTheDocument()
    expect(within(linha).getByText(/Manifestar em até 8[78] dia/)).toBeInTheDocument()
    expect(within(linha).getByText('Só resumo')).toBeInTheDocument()
    expect(screen.getByText('Cancelada pelo emitente')).toBeInTheDocument()
    expect(within(screen.getByText('DISTRIBUIDORA SA').closest('tr')!).getByText('Ciência')).toBeInTheDocument()

    expect(screen.getByText(/1 nota\(s\) sem manifestação/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Dar ciência a todas' }))
    await waitFor(() => expect(dfeManifestar).toHaveBeenCalledWith(['n1'], 'ciencia', undefined))
    expect(await screen.findByText('Ciência da operação registrada.')).toBeInTheDocument()
  })

  it('nota com XML completo abre a entrada no wizard, com o XML da Sefaz', async () => {
    abrir()
    // Só resumo: sem entrada; com XML completo: entrada.
    expect(within((await screen.findByText('FORNECEDOR LTDA')).closest('tr')!).queryByRole('button', { name: 'Dar entrada' })).toBeNull()
    const linha = screen.getByText('DISTRIBUIDORA SA').closest('tr')!
    await userEvent.click(within(linha).getByRole('button', { name: 'Dar entrada' }))
    expect(await screen.findByText('WIZARD DE ENTRADA')).toBeInTheDocument()
  })

  it('operação não realizada pede justificativa de 15 caracteres antes de ir à Sefaz', async () => {
    abrir()
    const linha = (await screen.findByText('FORNECEDOR LTDA')).closest('tr')!
    await userEvent.click(within(linha).getByRole('button', { name: /Manifestar/ }))
    await userEvent.click(screen.getByRole('menuitem', { name: /Operação não realizada/ }))
    const registrar = screen.getByRole('button', { name: 'Registrar na Sefaz' })
    expect(registrar).toBeDisabled()
    await userEvent.type(screen.getByLabelText('Justificativa'), 'Mercadoria recusada na entrega')
    expect(registrar).toBeEnabled()
    await userEvent.click(registrar)
    await waitFor(() => expect(dfeManifestar).toHaveBeenCalledWith(['n1'], 'nao_realizada', 'Mercadoria recusada na entrega'))
  })

  it('seleção em lote e espera de 1 hora da Sefaz na busca', async () => {
    dfeStatus.mockResolvedValue({ ult_nsu: '4', max_nsu: '4', ultima_consulta_em: emDias(0), ultimo_status: 'ok', ultimo_erro: null, proxima_consulta_em: emDias(0.03) })
    abrir()
    await screen.findByText('FORNECEDOR LTDA')
    expect(screen.getByRole('button', { name: /Buscar notas na Sefaz/ })).toBeDisabled()
    expect(screen.getByText(/A Sefaz libera a próxima busca às/)).toBeInTheDocument()
    // A cancelada não entra na seleção.
    expect(screen.getByRole('checkbox', { name: 'Selecionar CANCELADORA ME' })).toBeDisabled()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Selecionar todas' }))
    expect(screen.getByText('2 selecionada(s)')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Confirmar operação' }))
    await waitFor(() => expect(dfeManifestar).toHaveBeenCalledWith(['n1', 'n2'], 'confirmacao', undefined))
  })
})
