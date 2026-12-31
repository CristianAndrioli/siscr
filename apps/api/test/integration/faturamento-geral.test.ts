/**
 * Faturamento além da emissão: cotações, edição/listagem de notas, envio por e-mail
 * (binding EMAIL falso) e prévias DANFE/DANFSe.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { gzipB64 } from '../helpers/gzip'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let cliente: string
const API = '/api/tenant/faturamento'

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  cliente = await t.criarPessoa({ email: 'compras@cliente.test' })
})

describe('cotações', () => {
  it('cria com total calculado, edita, lista com filtro, muda status em lote e exclui', async () => {
    const r = await t.api('POST', `${API}/cotacoes`, {
      empresaId: t.empresaId, pessoaId: cliente, desconto: 10,
      itens: [{ descricao: 'Consultoria', quantidade: 2, valorUnitario: 100 }, { descricao: 'Suporte', quantidade: 1, valorUnitario: 50, desconto: 5 }],
    })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const id = r.body.id ?? r.body.cotacao?.id
    const det = (await t.api('GET', `${API}/cotacoes/${id}`)).body
    const cot = det.cotacao ?? det
    expect(cot.valor_total ?? cot.valorTotal).toBe(235)

    expect((await t.api('PUT', `${API}/cotacoes/${id}`, { observacoes: 'Validade 15 dias' })).status).toBe(200)
    const lista = (await t.api('GET', `${API}/cotacoes?status=rascunho`)).body
    expect(JSON.stringify(lista)).toContain(id)

    const lote = await t.api('PATCH', `${API}/cotacoes/status`, { ids: [id], status: 'aprovada' })
    expect(lote.body).toMatchObject({ atualizadas: 1, status: 'aprovada' })
    expect(JSON.stringify((await t.api('GET', `${API}/cotacoes?status=aprovada`)).body)).toContain(id)

    expect((await t.api('DELETE', `${API}/cotacoes/${id}`)).status).toBe(200)
    expect((await t.api('GET', `${API}/cotacoes/${id}`)).status).toBe(404)
  })

  it('cotação de outro tenant não é visível', async () => {
    const outro = await seedTenant()
    const r = await outro.api('POST', `${API}/cotacoes`, { empresaId: outro.empresaId, itens: [] })
    const id = r.body.id ?? r.body.cotacao?.id
    expect((await t.api('GET', `${API}/cotacoes/${id}`)).status).toBe(404)
  })
})

describe('notas: edição e listagem', () => {
  it('edita rascunho, recalcula e filtra por tipo/status/busca', async () => {
    const r = await t.api('POST', `${API}/notas`, {
      tipo: 'nfse', destinatarioId: cliente, descricaoServico: 'Implantação', aliquotaIss: 5,
      itens: [{ descricao: 'Implantação', quantidade: 1, valorUnitario: 2000 }],
    })
    const id = r.body.id
    const put = await t.api('PUT', `${API}/notas/${id}`, { descricaoServico: 'Implantação e treinamento', itens: [{ descricao: 'Implantação', quantidade: 2, valorUnitario: 1500 }] })
    expect(put.status, JSON.stringify(put.body)).toBe(200)
    const nota = (await t.api('GET', `${API}/notas/${id}`)).body.nota
    expect(nota).toMatchObject({ descricao_servico: 'Implantação e treinamento', valor_total: 3000 })
    expect(nota.itens).toHaveLength(1)

    expect((await t.api('GET', `${API}/notas?tipo=nfse&status=rascunho`)).body.notas.map((n: { id: string }) => n.id)).toContain(id)
    expect((await t.api('GET', `${API}/notas?busca=Cliente`)).body.notas.length).toBeGreaterThan(0)
    expect((await t.api('GET', `${API}/notas?tipo=nfe`)).body.notas).toEqual([])

    expect((await t.api('GET', `${API}/notas/${id}/eventos`)).body).toMatchObject({ notaId: id, tipo: 'nfse' })
    expect((await t.api('GET', `${API}/notas/nao-existe`)).status).toBe(404)
  })

  it('rascunho pode ser excluído', async () => {
    const r = await t.api('POST', `${API}/notas`, { tipo: 'nfse', destinatarioId: cliente, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 1 }] })
    expect((await t.api('DELETE', `${API}/notas/${r.body.id}`)).status).toBe(200)
    expect((await t.api('GET', `${API}/notas/${r.body.id}`)).status).toBe(404)
  })
})

describe('envio por e-mail e prévias', () => {
  let bridge: FakeBridge
  afterEach(() => bridge?.restore())

  async function nfseAutorizada(): Promise<{ id: string; chave: string }> {
    const r = await t.api('POST', `${API}/notas`, {
      tipo: 'nfse', destinatarioId: cliente, descricaoServico: 'Mensalidade', aliquotaIss: 2,
      itens: [{ descricao: 'Mensalidade', quantidade: 1, valorUnitario: 990 }],
    })
    await t.api('POST', `${API}/notas/${r.body.id}/preparar-nfse`)
    const chave = '3550308' + '2' + '2' + '14605209000193' + String(Date.now()).slice(-13).padStart(13, '0') + '2611' + '123456789' + '0'
    bridge = fakeBridge(BRIDGE_URL)
    bridge.on(/\/nfse$/, async () => ({ status: 201, body: { chaveAcesso: chave, nfseXmlGZipB64: await gzipB64(`<NFSe><infNFSe Id="NFS${chave}"/></NFSe>`) } }), 'POST')
    const tx = await t.api('POST', `${API}/notas/${r.body.id}/transmitir-nfse`, {})
    expect(tx.status, JSON.stringify(tx.body)).toBe(200)
    return { id: r.body.id, chave }
  }

  it('envia XML + DANFSe ao e-mail do tomador, em nome da empresa, e registra o envio', async () => {
    const { id, chave } = await nfseAutorizada()
    const r = await t.api('POST', `${API}/notas/${id}/enviar-email`, {})
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.para).toEqual(['compras@cliente.test'])

    const msg = t.email.sent[0]!
    expect(msg.to).toEqual(['compras@cliente.test'])
    expect(msg.from).toMatchObject({ name: 'Empresa Teste', email: 'noreply@siscr.com.br' })
    expect(msg.replyTo).toBe('financeiro@empresa.test')
    expect(msg.subject).toMatch(/^NFS-e nº \d{6} — Empresa Teste$/)
    expect(msg.attachments!.map((a) => [a.filename, a.type])).toEqual([
      [`NFSe-${chave}.xml`, 'application/xml'],
      [expect.stringMatching(/^DANFSe-\d{6}\.pdf$/), 'application/pdf'],
    ])
    expect(atob(msg.attachments![0]!.content)).toContain(chave)
    expect(atob(msg.attachments![1]!.content).startsWith('%PDF-')).toBe(true)

    const nota = (await t.api('GET', `${API}/notas/${id}`)).body.nota
    expect(nota.email_enviado_para).toBe('compras@cliente.test')
  })

  it('destinatários informados, sem e-mail válido, rascunho e cota esgotada', async () => {
    const { id } = await nfseAutorizada()
    const r = await t.api('POST', `${API}/notas/${id}/enviar-email`, { para: ['a@x.com', 'invalido', 'b@y.com'] })
    expect(r.body.para).toEqual(['a@x.com', 'b@y.com'])
    expect((await t.api('POST', `${API}/notas/${id}/enviar-email`, { para: ['invalido'] })).status).toBe(400)

    const rasc = await t.api('POST', `${API}/notas`, { tipo: 'nfse', destinatarioId: cliente, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 1 }] })
    expect((await t.api('POST', `${API}/notas/${rasc.body.id}/enviar-email`, {})).body.error).toMatch(/não foi autorizada/)

    await t.env.DB_SHARED.prepare(`UPDATE plans SET max_emails_mes = 0 WHERE id = 'teste'`).run()
    const cota = await t.api('POST', `${API}/notas/${id}/enviar-email`, {})
    await t.env.DB_SHARED.prepare(`UPDATE plans SET max_emails_mes = 1000 WHERE id = 'teste'`).run()
    expect(cota.status).toBe(403)
    expect(cota.body.code).toBe('EMAIL_QUOTA_EXCEEDED')
  })

  it('prévia DANFSe (HTML) e erros da prévia', async () => {
    const { id } = await nfseAutorizada()
    const r = await t.api('GET', `${API}/notas/${id}/danfe-preview`)
    expect(r.status).toBe(200)
    expect(r.body).toContain('DANFSe')
    const semDps = await t.api('POST', `${API}/notas`, { tipo: 'nfse', destinatarioId: cliente, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 1 }] })
    expect((await t.api('GET', `${API}/notas/${semDps.body.id}/danfe-preview`)).status).toBe(400)
    expect((await t.api('GET', `${API}/notas/nao-existe/danfe-preview`)).status).toBe(404)
  })
})
