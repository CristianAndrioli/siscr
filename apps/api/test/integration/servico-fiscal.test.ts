/** Cadastro fiscal do serviço e a NFS-e usando esses dados. */
import { beforeEach, describe, expect, it } from 'vitest'
import { sugestoesDoServico } from '../../src/lib/fiscal/servicos'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
beforeEach(async () => {
  t = await seedTenant({ comA1: true })
})

const NBS_17_01 = sugestoesDoServico('170101')!.nbs[0]!.nbs
const servicoFiscal = { descricao: 'Consultoria em gestão', unidade: 'HR', preco: 200, cTribNac: '17.01.01', nbs: NBS_17_01, aliquotaIss: 3, issRetido: true }

async function dpsDaNota(nota: Record<string, unknown>) {
  const r = await t.api('POST', '/api/tenant/faturamento/notas', { tipo: 'nfse', ...nota })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const prep = await t.api('POST', `/api/tenant/faturamento/notas/${r.body.id}/preparar-nfse`)
  if (prep.status !== 200) return { prep, xml: '' }
  const row = await t.env.DB_SHARED.prepare('SELECT xml_path FROM notas_fiscais WHERE id = ?').bind(r.body.id).first<{ xml_path: string }>()
  return { prep, xml: await (await t.env.R2_STORAGE!.get(row!.xml_path))!.text() }
}

describe('API de serviços', () => {
  it('grava os campos fiscais normalizados; recusa código fora da lista e NBS inexistente', async () => {
    const r = await t.api('POST', '/api/tenant/cadastros/servicos', servicoFiscal)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const g = await t.api('GET', `/api/tenant/cadastros/servicos/${r.body.id}`)
    expect(g.body).toMatchObject({ c_trib_nac: '170101', nbs: NBS_17_01, aliquota_iss: 3, iss_retido: 1 })
    expect((await t.api('POST', '/api/tenant/cadastros/servicos', { ...servicoFiscal, cTribNac: '999999' })).status).toBe(400)
    expect((await t.api('POST', '/api/tenant/cadastros/servicos', { ...servicoFiscal, nbs: '123456789' })).status).toBe(400)
    expect((await t.api('POST', '/api/tenant/cadastros/servicos', { ...servicoFiscal, aliquotaIss: 7 })).status).toBe(400)
  })

  it('rotas de busca: lista nacional, NBS e sugestões', async () => {
    const lista = await t.api('GET', '/api/tenant/cadastros/fiscal/servicos/lista?q=consultoria')
    expect(lista.body.itens.map((s: { cTribNac: string }) => s.cTribNac)).toContain('170101')
    const sug = await t.api('GET', '/api/tenant/cadastros/fiscal/servicos/sugestoes/170101')
    expect(sug.body.nbs.length).toBeGreaterThan(0)
    expect((await t.api('GET', '/api/tenant/cadastros/fiscal/servicos/sugestoes/999999')).status).toBe(404)
  })
})

describe('NFS-e com serviço cadastrado', () => {
  it('DPS usa o código, o NBS, a alíquota e a retenção do serviço', async () => {
    const svc = await t.api('POST', '/api/tenant/cadastros/servicos', servicoFiscal)
    const tomador = await t.criarPessoa()
    const { prep, xml } = await dpsDaNota({
      destinatarioId: tomador, descricaoServico: 'Consultoria em gestão',
      itens: [{ servicoId: svc.body.id, descricao: 'Consultoria', quantidade: 1, valorUnitario: 1000 }],
    })
    expect(prep.status, JSON.stringify(prep.body)).toBe(200)
    expect(xml).toContain(`<cTribNac>170101</cTribNac><cNBS>${NBS_17_01}</cNBS>`)
    expect(xml).toContain('<tpRetISSQN>2</tpRetISSQN><pAliq>3.00</pAliq>')
  })

  it('a nota pode desligar a retenção e trocar o NBS', async () => {
    const svc = await t.api('POST', '/api/tenant/cadastros/servicos', servicoFiscal)
    const outroNbs = sugestoesDoServico('170101')!.nbs.at(-1)!.nbs
    const { xml } = await dpsDaNota({
      destinatarioId: await t.criarPessoa(), issRetido: 0, nbs: outroNbs,
      itens: [{ servicoId: svc.body.id, descricao: 'Consultoria', quantidade: 1, valorUnitario: 1000 }],
    })
    expect(xml).toContain(`<cNBS>${outroNbs}</cNBS>`)
    expect(xml).toContain('<tpRetISSQN>1</tpRetISSQN></tribMun>')
  })

  it('ISS retido sem tomador identificado é barrado', async () => {
    const svc = await t.api('POST', '/api/tenant/cadastros/servicos', servicoFiscal)
    const { prep } = await dpsDaNota({ itens: [{ servicoId: svc.body.id, descricao: 'Consultoria', quantidade: 1, valorUnitario: 1000 }] })
    expect(prep.status).toBe(400)
    expect(JSON.stringify(prep.body)).toContain('ISS retido pelo tomador exige o tomador identificado')
  })
})
