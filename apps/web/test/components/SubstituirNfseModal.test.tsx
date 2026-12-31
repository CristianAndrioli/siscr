import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SubstituirNfseModal } from '../../src/components/faturamento/SubstituirNfseModal'
import type { InfoSubstituicao } from '../../src/services/nfeEventosService'

const info = vi.fn()
const substituir = vi.fn()
vi.mock('../../src/services/nfeEventosService', async (orig) => ({
  ...(await orig<typeof import('../../src/services/nfeEventosService')>()),
  substituicaoNfseService: { info: (...a: unknown[]) => info(...a), substituir: (...a: unknown[]) => substituir(...a) },
}))

const base = (over: Partial<InfoSubstituicao> = {}): InfoSubstituicao => ({
  motivos: [
    { codigo: '01', descricao: 'Desenquadramento de NFS-e do Simples Nacional' },
    { codigo: '99', descricao: 'Outros' },
  ],
  travados: ['competencia', 'tomador', 'valor'],
  opSimpNacOriginal: 3,
  opSimpNacAtual: 3,
  original: {
    numero: '15', chave: 'X', competencia: '2026-12-29', valor: 1500, tomadorDoc: '11222333000181', descricao: 'Desenvolvimento',
    codigoServico: '010101', nbs: '', aliquotaIss: 2, issRetido: false, itens: 1,
  },
  substitutaEmAndamento: null,
  ...over,
})

const abrir = (onCriada = vi.fn()) =>
  render(
    <MemoryRouter>
      <SubstituirNfseModal notaId="n1" onClose={vi.fn()} onCriada={onCriada} />
    </MemoryRouter>,
  )

beforeEach(() => {
  info.mockReset()
  substituir.mockReset().mockResolvedValue({ id: 'nova', numero: 16, message: 'ok' })
})

describe('SubstituirNfseModal', () => {
  it('Simples: competência, tomador e valor travados; motivo 99 exige descrição; envia só o que muda', async () => {
    info.mockResolvedValue(base())
    const onCriada = vi.fn()
    abrir(onCriada)
    expect(await screen.findByText('🔒 29/12/2026')).toBeInTheDocument()
    expect(screen.getByText('🔒 11.222.333/0001-81')).toBeInTheDocument()
    expect(screen.getByText('🔒 R$ 1.500,00')).toBeInTheDocument()
    // No Simples o código de tributação pode mudar (o que trava é competência, tomador e valor).
    expect(screen.getByLabelText('Código de tributação nacional')).toHaveValue('010101')
    const criar = screen.getByRole('button', { name: 'Criar NFS-e substituta' })
    expect(criar).toBeDisabled() // motivo 99 sem descrição
    await userEvent.type(screen.getByPlaceholderText(/Descrição do serviço corrigida/), 'Descrição do serviço corrigida')
    const desc = screen.getByLabelText('Descrição do serviço')
    await userEvent.clear(desc)
    await userEvent.type(desc, 'Desenvolvimento — módulo financeiro')
    await userEvent.click(criar)
    await waitFor(() => expect(onCriada).toHaveBeenCalledWith('nova'))
    expect(substituir).toHaveBeenCalledWith('n1', {
      cMotivo: '99', xMotivo: 'Descrição do serviço corrigida', descricaoServico: 'Desenvolvimento — módulo financeiro', aliquotaIss: 2, issRetido: false, codigoServico: '010101',
    })
  })

  it('não optante: valor editável (nota de um item) e código travado', async () => {
    info.mockResolvedValue(base({ travados: ['competencia', 'codigoServico', 'localPrestacao'], opSimpNacAtual: 1 }))
    abrir()
    const valor = await screen.findByLabelText('Valor do serviço')
    await userEvent.selectOptions(screen.getByLabelText('Motivo'), '01')
    await userEvent.clear(valor)
    await userEvent.type(valor, '1600')
    await userEvent.click(screen.getByRole('button', { name: 'Criar NFS-e substituta' }))
    await waitFor(() => expect(substituir).toHaveBeenCalled())
    expect(substituir.mock.calls[0]![1]).toMatchObject({ cMotivo: '01', valor: 1600 })
    expect(substituir.mock.calls[0]![1]).not.toHaveProperty('codigoServico')
    expect(screen.getByText('🔒 010101')).toBeInTheDocument()
  })

  it('substituta já em andamento: mostra o link em vez do formulário', async () => {
    info.mockResolvedValue(base({ substitutaEmAndamento: { id: 's1', numero: 16 } }))
    abrir()
    expect(await screen.findByRole('link', { name: 'Abrir a substituta' })).toHaveAttribute('href', '/faturamento/nfse/s1')
    expect(screen.getByRole('button', { name: 'Criar NFS-e substituta' })).toBeDisabled()
  })
})
