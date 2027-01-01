import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IcmsStPage } from '../../src/pages/faturamento/IcmsStPage'
import type { RegraIcmsSt } from '../../src/services/faturamentoService'

vi.mock('../../src/services/api', () => ({
  default: { get: vi.fn(async () => ({ data: { empresas: [{ id: 'e1', razao_social: 'Minha Empresa', uf: 'SP' }] } })) },
}))

const listar = vi.fn()
const criar = vi.fn()
const salvarIeSt = vi.fn()
vi.mock('../../src/services/faturamentoService', async (orig) => ({
  ...(await orig<typeof import('../../src/services/faturamentoService')>()),
  icmsStService: {
    listar: (...a: unknown[]) => listar(...a),
    criar: (...a: unknown[]) => criar(...a),
    atualizar: vi.fn(),
    excluir: vi.fn(),
    salvarIeSt: (...a: unknown[]) => salvarIeSt(...a),
  },
}))

const regra = (p: Partial<RegraIcmsSt> = {}): RegraIcmsSt => ({
  id: 'r1', empresaId: 'e1', ufDestino: 'SP', ncm: '3305', cest: null, descricao: 'Higiene pessoal', mva: 40, aliquotaInterna: 18,
  reducaoBase: null, fcp: null, aliquotaPropria: null, ativo: true, updatedAt: '2027-01-01T00:00:00Z', ...p,
})

const abrir = () => render(<MemoryRouter><IcmsStPage /></MemoryRouter>)

beforeEach(() => {
  vi.clearAllMocks()
  listar.mockResolvedValue({ regras: [regra(), regra({ id: 'r2', ufDestino: 'RJ', ncm: '33051000', cest: '2002100', descricao: 'Shampoo RJ', mva: 50, aliquotaInterna: 20, fcp: 2 })], ies: [{ uf: 'RJ', inscricaoEstadual: '77123456' }] })
  criar.mockResolvedValue(regra())
  salvarIeSt.mockResolvedValue([{ uf: 'RJ', inscricaoEstadual: '77123456' }, { uf: 'MG', inscricaoEstadual: '0012345' }])
})

describe('Substituição tributária (ICMS-ST)', () => {
  it('lista as regras da empresa com UF interna marcada, NCM, CEST, percentuais e IE de substituto', async () => {
    abrir()
    const interna = (await screen.findByText('Higiene pessoal', { exact: false })).closest('tr')!
    expect(within(interna).getByText('interna')).toBeInTheDocument()
    expect(within(interna).getByText('3305')).toBeInTheDocument()
    expect(within(interna).getByText('40%')).toBeInTheDocument()
    expect(within(interna).getByText('automático')).toBeInTheDocument()
    const rj = screen.getByText('20.021.00').closest('tr')!
    expect(within(rj).getByText('3305.10.00')).toBeInTheDocument()
    expect(within(rj).getByText('2%')).toBeInTheDocument()
    expect(screen.getByText('77123456')).toBeInTheDocument()
    expect(listar).toHaveBeenCalledWith('e1')
  })

  it('nova regra: prévia do cálculo e envio com os percentuais em número (vírgula aceita)', async () => {
    const user = userEvent.setup()
    abrir()
    await screen.findByText('Higiene pessoal', { exact: false })
    await user.click(screen.getByRole('button', { name: 'Nova regra' }))
    await user.type(screen.getByPlaceholderText('Ex.: 3305 ou 3305.10.00'), '3401')
    const campos = screen.getAllByRole('textbox')
    const mva = campos.find((c) => c.closest('label')?.textContent?.startsWith('MVA'))!
    const interna = campos.find((c) => c.closest('label')?.textContent?.startsWith('Alíq. interna'))!
    await user.type(mva, '40')
    await user.type(interna, '18')
    // R$ 100 × 1,40 = 140 × 18% = 25,20 − 18,00 = 7,20
    expect(screen.getByText(/ICMS-ST R\$\s?7,20/)).toBeInTheDocument()
    await user.clear(mva)
    await user.type(mva, '40,5')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    await waitFor(() => expect(criar).toHaveBeenCalled())
    expect(criar.mock.calls[0]![0]).toEqual({
      empresaId: 'e1', ufDestino: 'SP', ncm: '3401', cest: null, descricao: null, mva: 40.5, aliquotaInterna: 18,
      reducaoBase: null, fcp: null, aliquotaPropria: null, ativo: true,
    })
    expect(await screen.findByText('Regra cadastrada.')).toBeInTheDocument()
  })

  it('erro da API aparece no formulário', async () => {
    criar.mockRejectedValue({ response: { data: { error: 'Já existe regra de ST para o NCM 3305 em SP.' } } })
    const user = userEvent.setup()
    abrir()
    await screen.findByText('Higiene pessoal', { exact: false })
    await user.click(screen.getByRole('button', { name: 'Nova regra' }))
    await user.type(screen.getByPlaceholderText('Ex.: 3305 ou 3305.10.00'), '3305')
    const interna = screen.getAllByRole('textbox').find((c) => c.closest('label')?.textContent?.startsWith('Alíq. interna'))!
    await user.type(interna, '18')
    await user.click(screen.getByRole('button', { name: 'Salvar' }))
    expect(await screen.findByText('Já existe regra de ST para o NCM 3305 em SP.')).toBeInTheDocument()
  })

  it('adiciona IE de substituto em outra UF (a UF da empresa não aparece)', async () => {
    const user = userEvent.setup()
    abrir()
    await screen.findByText('77123456')
    const uf = screen.getAllByRole('combobox').find((c) => c.closest('div')?.textContent?.startsWith('UF'))!
    expect(within(uf).queryByRole('option', { name: 'SP' })).toBeNull()
    expect(within(uf).queryByRole('option', { name: 'RJ' })).toBeNull()
    await user.selectOptions(uf, 'MG')
    await user.type(screen.getByPlaceholderText('Só números'), '0012345')
    await user.click(screen.getByRole('button', { name: 'Adicionar' }))
    await waitFor(() => expect(salvarIeSt).toHaveBeenCalledWith('e1', 'MG', '0012345'))
    expect(await screen.findByText('0012345')).toBeInTheDocument()
  })
})
