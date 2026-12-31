import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'
import {
  CartaCorrecaoModal,
  CartasCorrecaoLista,
  InutilizacaoNumeracaoModal,
  InutilizarNumeroModal,
} from '../../src/components/faturamento/NfeEventosModals'
import type { CartaCorrecao, SituacaoNumeracao } from '../../src/services/nfeEventosService'

const carta = (sequencia: number, texto: string): CartaCorrecao => ({
  id: `c${sequencia}`, sequencia, texto, protocolo: `13526000000000${sequencia}`, data_registro: '2026-12-31T11:00:00-03:00', cstat: '135', xmotivo: 'ok', created_at: '2026-12-31T14:00:00Z',
})

describe('CartaCorrecaoModal', () => {
  it('começa com o texto da última carta e só libera com 15+ caracteres', async () => {
    const onConfirm = vi.fn()
    render(<CartaCorrecaoModal cartas={[carta(1, 'Onde se lê Rua A, leia-se Rua B.')]} saving={false} onClose={vi.fn()} onConfirm={onConfirm} />)
    const caixa = screen.getByLabelText('Correção nº 2')
    expect(caixa).toHaveValue('Onde se lê Rua A, leia-se Rua B.')
    const botao = screen.getByRole('button', { name: 'Registrar na Sefaz' })
    expect(botao).toBeEnabled()
    await userEvent.clear(caixa)
    await userEvent.type(caixa, 'curto')
    expect(botao).toBeDisabled()
    expect(screen.getByText('faltam 10 caractere(s)')).toBeInTheDocument()
    await userEvent.type(caixa, ' mas agora completo')
    await userEvent.click(botao)
    expect(onConfirm).toHaveBeenCalledWith('curto mas agora completo')
  })

  it('lista marca a vigente e as substituídas', () => {
    const onBaixar = vi.fn()
    render(<CartasCorrecaoLista cartas={[carta(1, 'primeira correção'), carta(2, 'segunda correção')]} onBaixar={onBaixar} />)
    expect(screen.getByText('vigente')).toBeInTheDocument()
    expect(screen.getByText('substituída')).toBeInTheDocument()
  })
})

describe('inutilização', () => {
  it('número da nota: justificativa de 15+ caracteres', async () => {
    const onConfirm = vi.fn()
    render(<InutilizarNumeroModal numero={7} serie="1" saving={false} onClose={vi.fn()} onConfirm={onConfirm} />)
    const botao = screen.getByRole('button', { name: 'Inutilizar número' })
    expect(botao).toBeDisabled()
    await userEvent.type(screen.getByLabelText(/Justificativa/), 'Nota emitida com erro e substituída')
    await userEvent.click(botao)
    expect(onConfirm).toHaveBeenCalledWith('Nota emitida com erro e substituída')
  })

  it('faixas: lista os números pulados e inutiliza a faixa escolhida', async () => {
    const situacao: SituacaoNumeracao = { empresaId: 'e1', serie: '1', ambiente: 2, ultimoNumero: 12, faixas: [{ inicio: 3, fim: 4 }, { inicio: 8, fim: 8 }], inutilizacoes: [] }
    const onInutilizar = vi.fn()
    render(<InutilizacaoNumeracaoModal situacao={situacao} saving={false} onClose={vi.fn()} onInutilizar={onInutilizar} onBaixarXml={vi.fn()} />)
    expect(screen.getByText('3 número(s) sem nota no sistema')).toBeInTheDocument()
    const botoes = screen.getAllByRole('button', { name: 'Inutilizar' })
    expect(botoes[0]).toBeDisabled() // sem justificativa
    await userEvent.type(screen.getByLabelText(/Justificativa/), 'Números pulados por rascunhos excluídos')
    await userEvent.click(botoes[1]!)
    expect(onInutilizar).toHaveBeenCalledWith({ inicio: 8, fim: 8 }, 'Números pulados por rascunhos excluídos')
  })
})
