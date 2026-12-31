import { fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it } from 'vitest'
import MaskedInput from '../../src/components/common/MaskedInput'

function Campo({ mask }: { mask: 'cnpj' | 'cpf_cnpj' | 'cpf' }) {
  const [v, setV] = useState('')
  return <MaskedInput aria-label="doc" mask={mask} value={v} onChange={setV} />
}

describe('MaskedInput com CNPJ alfanumérico', () => {
  it('aceita letras no CNPJ e formata em maiúsculas', () => {
    render(<Campo mask="cnpj" />)
    const input = screen.getByLabelText('doc') as HTMLInputElement
    fireEvent.change(input, { target: { value: '12abc34501de35' } })
    expect(input.value).toBe('12.ABC.345/01DE-35')
    expect(input.inputMode).toBe('text')
  })

  it('CPF/CNPJ: letra leva para máscara de CNPJ; CPF continua só dígitos', () => {
    render(<><Campo mask="cpf_cnpj" /><Campo mask="cpf" /></>)
    const [doc, cpf] = screen.getAllByLabelText('doc') as HTMLInputElement[]
    fireEvent.change(doc!, { target: { value: '12ABC' } })
    expect(doc!.value).toBe('12.ABC')
    fireEvent.change(cpf!, { target: { value: '529a98224725' } })
    expect(cpf!.value).toBe('529.982.247-25')
  })
})
