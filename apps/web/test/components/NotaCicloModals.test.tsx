import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  AvisoSemFinanceiro,
  CancelarNotaModal,
  EnviarEmailNotaModal,
  TransmitirFaturarModal,
} from '../../src/components/faturamento/NotaCicloModals'

describe('CancelarNotaModal', () => {
  const props = { saving: false, onClose: vi.fn(), faturada: false }

  it('nota autorizada: só libera com justificativa de 15+ caracteres e envia o cMotivo (NFS-e)', async () => {
    const onConfirm = vi.fn()
    render(<CancelarNotaModal {...props} tipo="nfse" autorizada onConfirm={onConfirm} />)
    const botao = screen.getByRole('button', { name: /confirmar cancelamento/i })
    expect(botao).toBeDisabled()

    await userEvent.type(screen.getByRole('textbox'), 'curta')
    expect(botao).toBeDisabled()
    expect(screen.getByText(/faltam 10 caractere/)).toBeInTheDocument()

    await userEvent.type(screen.getByRole('textbox'), ' demais agora ok')
    await userEvent.selectOptions(screen.getByRole('combobox'), '2')
    expect(botao).toBeEnabled()
    await userEvent.click(botao)
    expect(onConfirm).toHaveBeenCalledWith('curta demais agora ok', 2)
  })

  it('NF-e autorizada: sem seletor de motivo e avisa o prazo de 24h', () => {
    render(<CancelarNotaModal {...props} tipo="nfe" autorizada onConfirm={vi.fn()} />)
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
    expect(screen.getByText(/24 horas/)).toBeInTheDocument()
  })

  it('nota faturada avisa sobre o estorno', () => {
    render(<CancelarNotaModal {...props} faturada tipo="nfse" autorizada onConfirm={vi.fn()} />)
    expect(screen.getByText(/serão estornados/)).toBeInTheDocument()
  })

  it('rascunho (não autorizada): descarte sem justificativa obrigatória', async () => {
    const onConfirm = vi.fn()
    render(<CancelarNotaModal {...props} tipo="nfse" autorizada={false} onConfirm={onConfirm} />)
    expect(screen.getByText(/apenas descartada no ERP/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /confirmar cancelamento/i }))
    expect(onConfirm).toHaveBeenCalledWith('', undefined)
  })
})

describe('EnviarEmailNotaModal', () => {
  it('pré-preenche com o e-mail do destinatário e envia a lista', async () => {
    const onConfirm = vi.fn()
    render(<EnviarEmailNotaModal tipo="nfse" emailPadrao="a@cliente.com" saving={false} onClose={vi.fn()} onConfirm={onConfirm} />)
    const campo = screen.getByRole('textbox')
    expect(campo).toHaveValue('a@cliente.com')
    await userEvent.type(campo, '; b@cliente.com')
    await userEvent.click(screen.getByRole('button', { name: /^enviar$/i }))
    expect(onConfirm).toHaveBeenCalledWith(['a@cliente.com', 'b@cliente.com'])
  })

  it('bloqueia endereço inválido e avisa quando o destinatário não tem e-mail', async () => {
    render(<EnviarEmailNotaModal tipo="nfe" emailPadrao={null} saving={false} onClose={vi.fn()} onConfirm={vi.fn()} />)
    expect(screen.getByText(/não tem e-mail no cadastro/)).toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox'), 'invalido@')
    expect(screen.getByRole('button', { name: /^enviar$/i })).toBeDisabled()
    expect(screen.getByText(/Revise os endereços/)).toBeInTheDocument()
  })
})

describe('TransmitirFaturarModal', () => {
  it('envia a condição de pagamento escolhida e mostra o valor das parcelas', async () => {
    const onConfirm = vi.fn()
    render(<TransmitirFaturarModal tipo="nfse" valorTotal={1500} semDestinatario={false} saving={false} onClose={vi.fn()} onConfirm={onConfirm} />)
    const [parcelas, intervalo] = screen.getAllByRole('combobox')
    await userEvent.selectOptions(parcelas!, '3')
    await userEvent.selectOptions(intervalo!, '14')
    expect(screen.getByText(/3x de R\$\s500,00/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /transmitir e faturar/i }))
    expect(onConfirm).toHaveBeenCalledWith(expect.objectContaining({ parcelas: 3, intervalo_dias: 14 }))
    expect(onConfirm.mock.calls[0]![0].vencimento).toMatch(/^\d{4}-\d{2}-\d{2}$/)
  })

  it('sem destinatário: avisa que não haverá títulos', () => {
    render(<TransmitirFaturarModal tipo="nfe" valorTotal={10} semDestinatario saving={false} onClose={vi.fn()} onConfirm={vi.fn()} />)
    expect(screen.getByText(/sem gerar títulos a receber/)).toBeInTheDocument()
    expect(screen.getByText(/baixa de estoque/)).toBeInTheDocument()
  })
})

describe('AvisoSemFinanceiro', () => {
  it('oferece faturar agora', async () => {
    const onFaturar = vi.fn()
    render(<AvisoSemFinanceiro onFaturar={onFaturar} />)
    await userEvent.click(screen.getByRole('button', { name: /faturar no erp agora/i }))
    expect(onFaturar).toHaveBeenCalledOnce()
  })
})
