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

describe('transmissão com a ponte fora do ar', () => {
  it('502 da Cloudflare: repete uma vez e, se continuar, a nota mostra a mensagem clara', async () => {
    const { fakeBridge } = await import('../helpers/fakeBridge')
    const { BRIDGE_URL } = await import('./helpers')
    const bridge = fakeBridge(BRIDGE_URL)
    try {
      const svc = await t.api('POST', '/api/tenant/cadastros/servicos', { ...servicoFiscal, issRetido: false })
      const nota = await t.api('POST', '/api/tenant/faturamento/notas', {
        tipo: 'nfse', destinatarioId: await t.criarPessoa(),
        itens: [{ servicoId: svc.body.id, descricao: 'Consultoria', quantidade: 1, valorUnitario: 1000 }],
      })
      expect((await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/preparar-nfse`)).status).toBe(200)
      bridge.on(/./, () => ({ status: 502, body: 'error code: 502', contentType: 'text/plain' }))
      const tx = await t.api('POST', `/api/tenant/faturamento/notas/${nota.body.id}/transmitir-nfse`, {})
      expect(tx.status).not.toBe(200)
      expect(JSON.stringify(tx.body)).toContain('A ponte de transmissão não respondeu')
      expect(JSON.stringify(tx.body)).not.toContain('error code: 502')
      const posts = bridge.calls.filter((c) => c.method === 'POST')
      expect(posts.length).toBe(2)
    } finally {
      bridge.restore()
    }
  })
})

describe('alíquota efetiva do Simples na NFS-e', () => {
  it('vai em pTotTribSN; sem ela a DPS não é gerada; a empresa grava pelo cadastro', async () => {
    const svc = await t.api('POST', '/api/tenant/cadastros/servicos', { ...servicoFiscal, issRetido: false })
    const nota = { destinatarioId: await t.criarPessoa(), itens: [{ servicoId: svc.body.id, descricao: 'Consultoria', quantidade: 1, valorUnitario: 1000 }] }
    const { xml } = await dpsDaNota(nota)
    expect(xml).toContain('<pTotTribSN>6.00</pTotTribSN>')

    const put = await t.api('PUT', `/api/tenant/info/empresas/${t.empresaId}`, { simplesAliquotaEfetiva: 8.5 })
    expect(put.status, JSON.stringify(put.body)).toBeLessThan(300)
    const e = await t.env.DB_SHARED.prepare('SELECT simples_aliquota_efetiva FROM empresas WHERE id = ?').bind(t.empresaId).first<{ simples_aliquota_efetiva: number }>()
    expect(e!.simples_aliquota_efetiva).toBe(8.5)
    expect((await dpsDaNota(nota)).xml).toContain('<pTotTribSN>8.50</pTotTribSN>')

    await t.env.DB_SHARED.prepare('UPDATE empresas SET simples_aliquota_efetiva = NULL WHERE id = ?').bind(t.empresaId).run()
    const sem = await dpsDaNota(nota)
    expect(sem.prep.status).not.toBe(200)
    expect(JSON.stringify(sem.prep.body)).toMatch(/alíquota efetiva do Simples/)
  })
})
