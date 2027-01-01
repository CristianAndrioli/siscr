import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ContingenciaNfePage } from '../../src/pages/faturamento/ContingenciaNfePage'
import type { EstadoContingencia } from '../../src/services/faturamentoService'

vi.mock('../../src/services/api', () => ({
  default: { get: vi.fn(async () => ({ data: { empresas: [{ id: 'e1', razao_social: 'Minha Empresa', uf: 'SP' }] } })) },
}))

const estado = vi.fn()
const ativar = vi.fn()
const desativar = vi.fn()
const statusServico = vi.fn()
const regularizar = vi.fn()
vi.mock('../../src/services/faturamentoService', async (orig) => ({
  ...(await orig<typeof import('../../src/services/faturamentoService')>()),
  contingenciaNfeService: {
    estado: (...a: unknown[]) => estado(...a),
    ativar: (...a: unknown[]) => ativar(...a),
    desativar: (...a: unknown[]) => desativar(...a),
    statusServico: (...a: unknown[]) => statusServico(...a),
    regularizar: (...a: unknown[]) => regularizar(...a),
  },
}))

const est = (p: Partial<EstadoContingencia> = {}): EstadoContingencia => ({
  empresaId: 'e1', uf: 'SP', ambiente: 2, ativa: false, inicio: null, justificativa: null, tpEmis: 6, servidor: 'SVC-AN',
  emitidasNaContingencia: 0, pendencias: [], ...p,
})

const abrir = () => render(<MemoryRouter><ContingenciaNfePage /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  estado.mockResolvedValue(est())
})

describe('Contingência NF-e', () => {
  it('entra em contingência só com motivo de 15+ caracteres', async () => {
    const user = userEvent.setup()
    ativar.mockResolvedValue(est({ ativa: true, inicio: '2027-01-01T10:00:00-03:00', justificativa: 'Sefaz SP fora do ar desde as 10h' }))
    abrir()
    const botao = await screen.findByRole('button', { name: 'Entrar em contingência (SVC-AN)' })
    expect(botao).toBeDisabled()
    await user.type(screen.getByLabelText(/Motivo da contingência/), 'Sefaz SP fora do ar desde as 10h')
    expect(botao).toBeEnabled()
    await user.click(botao)
    expect(ativar).toHaveBeenCalledWith('e1', 'Sefaz SP fora do ar desde as 10h')
    expect(await screen.findByText(/Em contingência pelo SVC-AN desde/)).toBeInTheDocument()
    expect(screen.getByText('Motivo: Sefaz SP fora do ar desde as 10h')).toBeInTheDocument()
  })

  it('consulta o status da Sefaz e do SVC', async () => {
    const user = userEvent.setup()
    statusServico.mockImplementation(async (_e: string, alvo: string) =>
      alvo === 'uf'
        ? { cStat: '109', xMotivo: 'Paralisado sem previsão', emOperacao: false, tMed: null, dhRetorno: null, xObs: null, servidor: 'Sefaz da UF', uf: 'SP', ambiente: 2 }
        : { cStat: '107', xMotivo: 'Em operação', emOperacao: true, tMed: '1', dhRetorno: null, xObs: null, servidor: 'SVC-AN', uf: 'SP', ambiente: 2 },
    )
    abrir()
    const [sefaz, svc] = await screen.findAllByRole('button', { name: 'Consultar' })
    await user.click(sefaz!)
    expect(await screen.findByText('Fora de operação')).toBeInTheDocument()
    await user.click(svc!)
    expect(await screen.findByText('Em operação')).toBeInTheDocument()
    expect(statusServico).toHaveBeenCalledWith('e1', 'svc')
  })

  it('lista as notas a conferir e regulariza o número anterior', async () => {
    const user = userEvent.setup()
    estado.mockResolvedValue(est({
      pendencias: [
        { notaId: 'n1', numero: 15, serie: '1', status: 'emitida', tpEmis: 6, destinatario: 'Cliente A', valorTotal: 50, semResposta: false, numeroAnterior: 12, updatedAt: null },
        { notaId: 'n2', numero: 16, serie: '1', status: 'pendente_emissao', tpEmis: 1, destinatario: 'Cliente B', valorTotal: 80, semResposta: true, numeroAnterior: null, updatedAt: null },
      ],
    }))
    regularizar.mockResolvedValue({ numeroAnterior: 12, situacao: 'inutilizada', protocolo: '135', mensagem: 'O nº 12 não chegou à Sefaz e foi inutilizado (protocolo 135).' })
    abrir()
    const linha = (await screen.findByText('Cliente A')).closest('tr')!
    const semResp = screen.getByText('Cliente B').closest('tr')!
    expect(within(semResp).getByRole('link', { name: 'Consultar situação' })).toHaveAttribute('href', '/faturamento/nf-venda/n2')

    estado.mockResolvedValue(est())
    await user.click(within(linha).getByRole('button', { name: 'Regularizar nº 12' }))
    expect(regularizar).toHaveBeenCalledWith('n1')
    expect(await screen.findByText(/foi inutilizado/)).toBeInTheDocument()
    expect(await screen.findByText(/Nenhuma nota sem resposta/)).toBeInTheDocument()
  })

  it('volta à emissão normal com confirmação', async () => {
    const user = userEvent.setup()
    estado.mockResolvedValue(est({ ativa: true, inicio: '2027-01-01T10:00:00-03:00', justificativa: 'Sefaz SP fora do ar desde as 10h' }))
    desativar.mockResolvedValue(est())
    abrir()
    await user.click(await screen.findByRole('button', { name: 'Voltar à emissão normal' }))
    const botoes = screen.getAllByRole('button', { name: 'Voltar à emissão normal' })
    await user.click(botoes[botoes.length - 1]!)
    expect(desativar).toHaveBeenCalledWith('e1')
    expect(await screen.findByText('Emissão normal restabelecida.')).toBeInTheDocument()
  })
})
