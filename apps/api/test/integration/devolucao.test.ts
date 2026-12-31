/**
 * Devolução de mercadoria (NF-e finNFe 4) com a SEFAZ simulada pela ponte:
 * compra (a partir da entrada importada) e venda (a partir da NF-e autorizada), com estoque,
 * abatimento dos títulos da origem, crédito/reembolso e estorno no cancelamento.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import PROC from '../fixtures/nfe-entrada-procNFe.xml?raw'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
const FAT = '/api/tenant/faturamento'
const CHAVE_ENTRADA = '41261111222333000181550010000045671000045675'
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]

beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

let nProt = 135260000000100
function sefaz() {
  bridge.on(/nfeautorizacao4/, (call) => {
    const chave = call.body.match(/Id="NFe(\d{44})"/)![1]
    nProt++
    return {
      body:
        `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><nfeResultMsg><retEnviNFe versao="4.00">` +
        `<cStat>104</cStat><xMotivo>Lote processado</xMotivo><protNFe versao="4.00"><infProt><tpAmb>2</tpAmb><chNFe>${chave}</chNFe>` +
        `<dhRecbto>2026-12-31T10:00:01-03:00</dhRecbto><nProt>${nProt}</nProt><cStat>100</cStat><xMotivo>Autorizado</xMotivo>` +
        `</infProt></protNFe></retEnviNFe></nfeResultMsg></soap:Body></soap:Envelope>`,
    }
  })
  bridge.on(/nferecepcaoevento4/, () => ({
    body: `<retEnvEvento><cStat>128</cStat><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>135260000000777</nProt></infEvento></retEvento></retEnvEvento>`,
  }))
}

async function estoque(produtoId: string): Promise<number | null> {
  const r = await t.env.DB_SHARED.prepare('SELECT quantidade FROM estoque WHERE tenant_id = ? AND produto_id = ?').bind(t.tenantId, produtoId).first<{ quantidade: number }>()
  return r?.quantidade ?? null
}

/** Gera o XML e transmite (autorizada); devolve o XML e a resposta da transmissão. */
async function emitir(id: string) {
  const prep = await t.api('POST', `${FAT}/notas/${id}/preparar-xml`)
  expect(prep.status, JSON.stringify(prep.body)).toBe(200)
  const tx = await t.api('POST', `${FAT}/notas/${id}/transmitir`, { condicao: { parcelas: 2, vencimento: '2027-01-10', intervalo_dias: 30 } })
  expect(tx.status, JSON.stringify(tx.body)).toBe(200)
  const xml = (await t.api('GET', `${FAT}/notas/${id}/xml`)).body as string
  return { tx: tx.body, xml }
}

async function cancelar(id: string) {
  const r = await t.api('POST', `${FAT}/notas/${id}/cancelar`, { motivo: 'Devolução registrada por engano no sistema' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body
}

async function importarEntrada() {
  const r = await t.api('POST', '/api/tenant/entrada/nf-entradas/confirmar', {
    xmlBase64: b64(PROC),
    empresaId: t.empresaId,
    vinculos: [{ indice: 0, criar: true }, { indice: 1, criar: true }],
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
  const nota = (await t.api('GET', `/api/tenant/entrada/nf-entradas/${r.body.id}`)).body
  const itens = JSON.parse(nota.itens_json ?? '[]') as Array<{ produto_id: string }>
  return { id: r.body.id as string, produtos: itens.map((i) => i.produto_id) }
}

const pagar = async (nfEntradaId: string) =>
  (
    await t.env.DB_SHARED.prepare('SELECT valor, status FROM contas_pagar WHERE tenant_id = ? AND nf_entrada_id = ? ORDER BY vencimento').bind(t.tenantId, nfEntradaId).all<{ valor: number; status: string }>()
  ).results!.map((c) => [c.valor, c.status])

describe('devolução de compra (ao fornecedor)', () => {
  it('saldo por item, CFOP interestadual e quantidade acima do saldo recusada', async () => {
    const e = await importarEntrada()
    const saldo = await t.api('GET', `${FAT}/devolucoes/compra/${e.id}`)
    expect(saldo.status, JSON.stringify(saldo.body)).toBe(200)
    expect(saldo.body.origem).toMatchObject({ chave: CHAVE_ENTRADA, numero: '4567', destinatario: 'FORNECEDOR DE PECAS LTDA' })
    expect(saldo.body.itens.map((i: { nItem: number; saldo: number; cfopSugerido: string }) => [i.nItem, i.saldo, i.cfopSugerido])).toEqual([[1, 10, '6202'], [2, 4, '6202']])
    expect(saldo.body.finalidadeSugerida).toBe('revenda')
    expect(saldo.body.itens[0].cfops).toEqual({ revenda: '6202', industrializacao: '6201', uso_consumo: '6556', ativo: '6553' })
    expect(saldo.body.opcoesCfop.map((o: { cfop: string }) => o.cfop)).toEqual(['6202', '6411', '6201', '6410', '6556', '6413', '6553', '6412'])
    // O fornecedor cadastrado na importação tem o número do endereço e é contribuinte (IE no XML).
    const forn = await t.env.DB_SHARED.prepare('SELECT p.numero, p.complemento, p.ind_ie_dest, p.inscricao_estadual FROM nf_entradas n JOIN pessoas p ON p.id = n.fornecedor_id WHERE n.id = ?').bind(e.id).first()
    expect(forn).toMatchObject({ numero: '500', complemento: null, ind_ie_dest: '1', inscricao_estadual: '9012345678' })

    const r = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 1, quantidade: 4 }] })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    // CFOP fora das opções da devolução (5202 é de operação interna; o fornecedor é do PR) → 400.
    const errado = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 2, quantidade: 1, cfop: '5202' }] })
    expect(errado.status).toBe(400)
    expect(errado.body.error).toMatch(/CFOP 5202 não serve/)
    // CFOP com ST em item cuja compra não teve ST → 400.
    const st = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 2, quantidade: 1, cfop: '6411' }] })
    expect(st.status).toBe(400)
    expect(st.body.error).toMatch(/CFOP 6411 é de operação com ST, mas a compra deste item não teve ICMS-ST.*6202, 6201, 6556, 6553/)
    // Finalidade "uso e consumo" sem CFOP informado → 6556 no item.
    const uso = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, finalidade: 'uso_consumo', itens: [{ nItem: 2, quantidade: 1 }] })
    expect(uso.status, JSON.stringify(uso.body)).toBe(201)
    const cfopUso = await t.env.DB_SHARED.prepare('SELECT cfop FROM nota_fiscal_itens WHERE nota_fiscal_id = ?').bind(uso.body.id).first<{ cfop: string }>()
    expect(cfopUso!.cfop).toBe('6556')
    const demais = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 1, quantidade: 7 }] })
    expect(demais.status).toBe(400)
    expect(demais.body.error).toMatch(/só restam 6/)
    expect((await t.api('GET', `${FAT}/devolucoes/compra/${e.id}`)).body.itens[0].jaDevolvido).toBe(4)
  })

  it('autorizada: saída do estoque e abatimento da conta a pagar; cancelada: tudo volta', async () => {
    sefaz()
    const e = await importarEntrada()
    const resumo = async () => (await t.api('GET', `${FAT}/devolucoes/compra/${e.id}/resumo`)).body
    expect((await resumo()).devolucoes).toEqual([])
    const dev = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 1, quantidade: 4 }], motivo: 'Peças com defeito' })
    // Rascunho já reserva o saldo ("em andamento").
    expect((await resumo()).itens[0]).toMatchObject({ nItem: 1, descricao: 'PARAFUSO SEXTAVADO 10MM', quantidade: 10, devolvido: 0, emAndamento: 4, saldo: 6 })
    const { tx, xml } = await emitir(dev.body.id)
    const r1 = await resumo()
    expect(r1.devolucoes).toHaveLength(1)
    expect(r1.devolucoes[0]).toMatchObject({ id: dev.body.id, status: 'emitida', valor_total: 50, itens: 1 })
    expect(r1.itens.map((i: { devolvido: number; emAndamento: number; saldo: number }) => [i.devolvido, i.emAndamento, i.saldo])).toEqual([[4, 0, 6], [0, 0, 4]])

    expect(tag(xml, 'finNFe')).toBe('4')
    expect(tag(xml, 'tpNF')).toBe('1')
    expect(xml).toContain(`<NFref><refNFe>${CHAVE_ENTRADA}</refNFe></NFref>`)
    expect(tag(xml, 'CFOP')).toBe('6202')
    expect(xml).toContain('<indIEDest>1</indIEDest><IE>9012345678</IE></dest>')
    expect(xml).toContain('<tPag>90</tPag><vPag>0.00</vPag>')
    expect(xml).toContain(`Devolução referente à NF-e nº 4567, série 1 de 20/11/2026, chave ${CHAVE_ENTRADA}. Motivo: Peças com defeito`)
    expect(tx).toMatchObject({ status: 'emitida', faturamento: { ok: true, devolucao: { abatido: 50, credito: 0 } } })

    expect(await estoque(e.produtos[0]!)).toBe(6)
    expect(await pagar(e.id)).toEqual([[70.25, 'pendente'], [20.25, 'pendente']])
    const cr = await t.env.DB_SHARED.prepare('SELECT COUNT(*) AS n FROM contas_receber WHERE tenant_id = ? AND nota_fiscal_id = ?').bind(t.tenantId, dev.body.id).first<{ n: number }>()
    expect(cr!.n).toBe(0) // devolução não é venda

    await cancelar(dev.body.id)
    expect(await estoque(e.produtos[0]!)).toBe(10)
    expect(await pagar(e.id)).toEqual([[70.25, 'pendente'], [70.25, 'pendente']])
    const r2 = await resumo()
    expect(r2.devolucoes[0].status).toBe('cancelada') // continua listada, mas não consome saldo
    expect(r2.itens[0]).toMatchObject({ devolvido: 0, emAndamento: 0, saldo: 10 })
    expect((await t.api('GET', `${FAT}/devolucoes/compra/${e.id}`)).body.itens[0].saldo).toBe(10)
  })

  it('devolução maior que o saldo a pagar vira crédito a receber do fornecedor', async () => {
    sefaz()
    const e = await importarEntrada()
    await t.env.DB_SHARED.prepare("UPDATE contas_pagar SET status = 'pago', valor_pago = valor WHERE nf_entrada_id = ?").bind(e.id).run()
    const dev = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 1, quantidade: 10 }, { nItem: 2, quantidade: 4 }] })
    const { tx } = await emitir(dev.body.id)
    expect(tx.faturamento.devolucao).toEqual({ abatido: 0, credito: 135 })
    const cr = await t.env.DB_SHARED.prepare('SELECT valor, categoria, status FROM contas_receber WHERE tenant_id = ? AND nota_fiscal_id = ?').bind(t.tenantId, dev.body.id).first()
    expect(cr).toMatchObject({ valor: 135, categoria: 'Devolução de compra', status: 'pendente' })
    expect((await t.api('POST', `${FAT}/devolucoes`, { tipo: 'compra', origemId: e.id, itens: [{ nItem: 2, quantidade: 1 }] })).body.error).toMatch(/só restam 0/)
  })

  it('entrada sem XML (lançamento manual) não pode ser devolvida pela nota', async () => {
    const e = await importarEntrada()
    await t.env.DB_SHARED.prepare("UPDATE nf_entradas SET xml_path = 'manual/x' WHERE id = ?").bind(e.id).run()
    const r = await t.api('GET', `${FAT}/devolucoes/compra/${e.id}`)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/não tem XML/)
  })
})

describe('devolução de venda (cliente não contribuinte)', () => {
  async function vendaAutorizada() {
    const produto = await t.api('POST', '/api/tenant/cadastros/produtos', { descricao: 'Mouse', unidade: 'UN', precoVenda: 50, ncm: '84716053' })
    expect(produto.status, JSON.stringify(produto.body)).toBe(201)
    const cliente = await t.criarPessoa()
    const r = await t.api('POST', `${FAT}/notas`, {
      tipo: 'nfe', destinatarioId: cliente, naturezaOperacao: 'Venda', formaPagamento: '01',
      itens: [
        { descricao: 'Notebook', quantidade: 1, valorUnitario: 3000, ncm: '84713012', cfop: '5102', icmsCsosn: '102' },
        { produtoId: produto.body.id, descricao: 'Mouse', quantidade: 2, valorUnitario: 50, ncm: '84716053', cfop: '5102' },
      ],
    })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const { xml } = await emitir(r.body.id)
    return { id: r.body.id as string, chave: xml.match(/Id="NFe(\d{44})"/)![1]!, produto: produto.body.id as string }
  }

  const receber = async (notaId: string) =>
    (
      await t.env.DB_SHARED.prepare('SELECT valor, status FROM contas_receber WHERE tenant_id = ? AND nota_fiscal_id = ? ORDER BY vencimento').bind(t.tenantId, notaId).all<{ valor: number; status: string }>()
    ).results!.map((c) => [c.valor, c.status])

  it('NF-e de entrada (tpNF 0, CFOP 1202): estoque volta e a parcela em aberto é abatida', async () => {
    sefaz()
    const v = await vendaAutorizada()
    expect(await receber(v.id)).toEqual([[1550, 'pendente'], [1550, 'pendente']])
    const antes = (await estoque(v.produto)) ?? 0

    const dev = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'venda', origemId: v.id, itens: [{ nItem: 2, quantidade: 1 }] })
    expect(dev.status, JSON.stringify(dev.body)).toBe(201)
    const { tx, xml } = await emitir(dev.body.id)
    expect(tag(xml, 'tpNF')).toBe('0')
    expect(tag(xml, 'CFOP')).toBe('1202')
    expect(xml).toContain(`<refNFe>${v.chave}</refNFe>`)
    expect(tx.faturamento.devolucao).toEqual({ abatido: 50, credito: 0 })
    expect(await estoque(v.produto)).toBe(antes + 1)
    expect(await receber(v.id)).toEqual([[1550, 'pendente'], [1500, 'pendente']])

    const rv = (await t.api('GET', `${FAT}/devolucoes/venda/${v.id}/resumo`)).body
    expect(rv.itens.map((i: { descricao: string; devolvido: number; saldo: number }) => [i.descricao, i.devolvido, i.saldo])).toEqual([['Notebook', 0, 1], ['Mouse', 1, 1]])
    await cancelar(dev.body.id)
    expect(await estoque(v.produto)).toBe(antes)
    expect(await receber(v.id)).toEqual([[1550, 'pendente'], [1550, 'pendente']])
  })

  it('venda já recebida: o valor devolvido vira reembolso a pagar ao cliente, cancelado junto com a devolução', async () => {
    sefaz()
    const v = await vendaAutorizada()
    await t.env.DB_SHARED.prepare("UPDATE contas_receber SET status = 'pago', valor_pago = valor WHERE nota_fiscal_id = ?").bind(v.id).run()
    const dev = await t.api('POST', `${FAT}/devolucoes`, { tipo: 'venda', origemId: v.id, itens: [{ nItem: 1, quantidade: 1 }] })
    const { tx } = await emitir(dev.body.id)
    expect(tx.faturamento.devolucao).toEqual({ abatido: 0, credito: 3000 })
    const cp = () => t.env.DB_SHARED.prepare('SELECT valor, status, categoria FROM contas_pagar WHERE tenant_id = ? AND nota_fiscal_id = ?').bind(t.tenantId, dev.body.id).first()
    expect(await cp()).toMatchObject({ valor: 3000, status: 'pendente', categoria: 'Devolução de venda' })
    await cancelar(dev.body.id)
    expect(await cp()).toMatchObject({ status: 'cancelado' })
  })

  it('não devolve nota em rascunho nem venda a contribuinte com IE', async () => {
    const cliente = await t.criarPessoa()
    const r = await t.api('POST', `${FAT}/notas`, { tipo: 'nfe', destinatarioId: cliente, itens: [{ descricao: 'X', quantidade: 1, valorUnitario: 10, ncm: '84713012', cfop: '5102' }] })
    expect((await t.api('GET', `${FAT}/devolucoes/venda/${r.body.id}`)).body.error).toMatch(/autorizada/)
    // O resumo (aba) não exige as condições de criar: só lista o que existe.
    expect((await t.api('GET', `${FAT}/devolucoes/venda/${r.body.id}/resumo`)).body).toMatchObject({ devolucoes: [], itens: [{ nItem: 1, saldo: 1 }] })
    expect((await t.api('GET', `${FAT}/devolucoes/compra/${crypto.randomUUID()}/resumo`)).status).toBe(404)
    sefaz()
    const v = await vendaAutorizada()
    const dest = await t.env.DB_SHARED.prepare('SELECT destinatario_id FROM notas_fiscais WHERE id = ?').bind(v.id).first<{ destinatario_id: string }>()
    await t.env.DB_SHARED.prepare("UPDATE pessoas SET ind_ie_dest = '1' WHERE id = ?").bind(dest!.destinatario_id).run()
    expect((await t.api('GET', `${FAT}/devolucoes/venda/${v.id}`)).body.error).toMatch(/emitida por ele/)
  })
})
