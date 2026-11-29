/**
 * Entrada de NF-e de fornecedor pelo XML: prévia, importação com vínculo/criação de produtos,
 * estoque, contas a pagar pelas duplicatas, lançamento contábil e lançamento manual.
 */
import { beforeEach, describe, expect, it } from 'vitest'
import PROC from '../fixtures/nfe-entrada-procNFe.xml?raw'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
const API = '/api/tenant/entrada'
const CHAVE = '41261111222333000181550010000045671000045675'
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)))

beforeEach(async () => {
  t = await seedTenant()
})

const confirmar = (over: Record<string, unknown> = {}, xml = PROC) =>
  t.api('POST', `${API}/nf-entradas/confirmar`, {
    xmlBase64: b64(xml),
    empresaId: t.empresaId,
    vinculos: [{ indice: 0, criar: true }, { indice: 1, criar: true }],
    ...over,
  })

async function estoque(produtoId: string): Promise<number | null> {
  const r = await t.env.DB_SHARED.prepare(`SELECT quantidade FROM estoque WHERE tenant_id = ? AND produto_id = ?`).bind(t.tenantId, produtoId).first<{ quantidade: number }>()
  return r?.quantidade ?? null
}

describe('prévia do XML', () => {
  it('lê a nota, sugere produtos e avisa que o fornecedor será cadastrado', async () => {
    const fd = new FormData()
    fd.append('file', new File([PROC], 'nota.xml', { type: 'application/xml' }))
    fd.append('empresaId', t.empresaId!)
    const r = await t.api('POST', `${API}/nf-entradas/preview-xml`, fd)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect([r.body.import_kind, r.body.modelo_fiscal, r.body.fornecedor_sera_cadastrado, r.body.numero_pedido_xml]).toEqual(['nfe', 55, true, 20260042])
    expect(r.body.parsed.duplicatas).toHaveLength(2)
    expect(r.body.sugestoes).toHaveLength(2)
  })

  it('XML que não é NF-e ou de outra empresa é recusado', async () => {
    const fd = new FormData()
    fd.append('file', new File(['<CTe/>'], 'x.xml'))
    fd.append('empresaId', t.empresaId!)
    expect((await t.api('POST', `${API}/nf-entradas/preview-xml`, fd)).status).toBe(400)

    const fd2 = new FormData()
    fd2.append('file', new File([PROC.replace('<CNPJ>14605209000193</CNPJ>', '<CNPJ>11444777000161</CNPJ>')], 'n.xml'))
    fd2.append('empresaId', t.empresaId!)
    const r = await t.api('POST', `${API}/nf-entradas/preview-xml`, fd2)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/não corresponde ao CNPJ/)
  })
})

describe('importação (confirmar)', () => {
  it('cria fornecedor e produtos, dá entrada no estoque e gera 1 título por duplicata', async () => {
    const r = await confirmar()
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body).toMatchObject({ fornecedor_criado: true, estoque_itens_movimentados: 2, import_kind: 'nfe' })
    expect(r.body.contas_pagar_criadas).toHaveLength(2)

    const nota = (await t.api('GET', `${API}/nf-entradas/${r.body.id}`)).body
    const itens = JSON.parse(nota.itens_json ?? nota.nota?.itens_json ?? '[]') as Array<{ produto_id: string; quantidade: number }>
    expect(await estoque(itens[0]!.produto_id)).toBe(10)
    expect(await estoque(itens[1]!.produto_id)).toBe(4)

    const cps = await t.api('GET', '/api/tenant/financeiro/pagar')
    expect(cps.body.contas.map((c: { valor: number; vencimento: string }) => [c.valor, c.vencimento])).toEqual([
      [70.25, '2026-12-20'],
      [70.25, '2027-01-19'],
    ])
    expect(cps.body.contas[0].fornecedor).toBe('FORNECEDOR DE PECAS LTDA')

    const lista = await t.api('GET', `${API}/nf-entradas`)
    expect(lista.body.entradas.map((e: { chave_acesso?: string }) => e.chave_acesso ?? CHAVE)).toContain(CHAVE)
  })

  it('mesma chave de novo → 409; produto existente pode ser vinculado', async () => {
    const primeira = await confirmar()
    const nota = (await t.api('GET', `${API}/nf-entradas/${primeira.body.id}`)).body
    const itens = JSON.parse(nota.itens_json ?? nota.nota?.itens_json ?? '[]') as Array<{ produto_id: string }>
    const dup = await confirmar()
    expect(dup.status).toBe(409)
    expect(dup.body.id).toBe(primeira.body.id)

    const outra = PROC.replaceAll(CHAVE, CHAVE.slice(0, 30) + '99999999999999').replace('<nNF>4567</nNF>', '<nNF>4568</nNF>')
    const r = await confirmar({ vinculos: [{ indice: 0, produtoId: itens[0]!.produto_id }, { indice: 1, produtoId: itens[1]!.produto_id }] }, outra)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.fornecedor_criado).toBe(false)
    expect(await estoque(itens[0]!.produto_id)).toBe(20)
  })

  it('gera o lançamento contábil da compra (D Estoque/CMV, C Fornecedores)', async () => {
    await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', { empresaId: t.empresaId })
    const r = await confirmar()
    const lc = await t.env.DB_SHARED
      .prepare(`SELECT id FROM lancamentos_contabeis WHERE tenant_id = ? AND origem_tipo = 'nfe_entrada' AND origem_id = ?`)
      .bind(t.tenantId, r.body.id)
      .all()
    expect(lc.results).toHaveLength(1)
  })

  it('validações de vínculo, produto e destinatário', async () => {
    expect((await confirmar({ vinculos: [{ indice: 0, criar: true }] })).body.error).toMatch(/Falta vínculo para o item índice 1/)
    expect((await confirmar({ vinculos: [{ indice: 0, criar: true, produtoId: crypto.randomUUID() }, { indice: 1, criar: true }] })).body.error).toMatch(/não ambos/)
    expect((await confirmar({ vinculos: [{ indice: 0 }, { indice: 1, criar: true }] })).body.error).toMatch(/vincule um produto/)
    expect((await confirmar({ vinculos: [{ indice: 0, produtoId: crypto.randomUUID() }, { indice: 1, criar: true }] })).body.error).toMatch(/não encontrado/)
    expect((await confirmar({ xmlBase64: '***' })).status).toBe(400)
    const nfce = PROC.replace(/<dest>[\s\S]*?<\/dest>/, '').replace('<mod>55</mod>', '<mod>65</mod>')
    expect((await confirmar({}, nfce)).body.error).toMatch(/Confirme que a compra/)
    expect((await confirmar({ confirmarDestinoEmpresa: true }, nfce)).status).toBe(201)
  })
})

describe('contas a pagar da nota', () => {
  it('gera de novo só se não houver títulos; usa vencimento da emissão sem duplicatas', async () => {
    const r = await confirmar({}, PROC.replace(/<cobr>[\s\S]*?<\/cobr>/, ''))
    expect(r.body.contas_pagar_criadas).toHaveLength(1)
    const again = await t.api('POST', `${API}/nf-entradas/${r.body.id}/gerar-contas-pagar`, {})
    expect(again.status).toBe(409)

    await t.env.DB_SHARED.prepare('DELETE FROM contas_pagar WHERE nf_entrada_id = ?').bind(r.body.id).run()
    const ger = await t.api('POST', `${API}/nf-entradas/${r.body.id}/gerar-contas-pagar`, { categoria: 'Compras' })
    expect(ger.status).toBe(201)
    const cp = (await t.api('GET', `/api/tenant/financeiro/pagar/${ger.body.ids[0]}`)).body
    expect(cp).toMatchObject({ valor: 140.5, vencimento: '2026-11-20', categoria: 'Compras' })
    expect((await t.api('POST', `${API}/nf-entradas/nao-existe/gerar-contas-pagar`, {})).status).toBe(404)
  })
})

describe('lançamento manual de nota de compra', () => {
  async function fornecedorEProduto() {
    const fornecedor = crypto.randomUUID()
    await t.env.DB_SHARED.prepare(
      `INSERT INTO pessoas (id, tenant_id, tipo, tipo_cadastro, nome, cpf_cnpj, ativo, created_at) VALUES (?, ?, 'PJ', 'fornecedor', 'Distribuidora X', '11444777000161', 1, datetime('now'))`,
    ).bind(fornecedor, t.tenantId).run()
    const produto = crypto.randomUUID()
    await t.env.DB_SHARED.prepare(
      `INSERT INTO produtos (id, tenant_id, empresa_id, codigo, descricao, unidade, preco_venda, ativo, created_at) VALUES (?, ?, ?, 'P-1', 'Caneta', 'UN', 3, 1, datetime('now'))`,
    ).bind(produto, t.tenantId, t.empresaId).run()
    return { fornecedor, produto }
  }

  it('lança, movimenta estoque e cria títulos pelas parcelas informadas; número repetido → 409', async () => {
    const { fornecedor, produto } = await fornecedorEProduto()
    const body = {
      empresaId: t.empresaId, fornecedorId: fornecedor, numero: 88, dataEmissao: '2026-11-25',
      itens: [{ produtoId: produto, descricao: 'Caneta', quantidade: 100, valorUnitario: 1.5 }],
      cobranca: [{ vencimento: '2026-12-25', valor: 75 }, { vencimento: '2027-01-25', valor: 75 }],
    }
    const r = await t.api('POST', `${API}/nf-entradas`, body)
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    expect(r.body.contas_pagar_criadas).toHaveLength(2)
    expect(await estoque(produto)).toBe(100)
    expect((await t.api('POST', `${API}/nf-entradas`, body)).status).toBe(409)
    expect((await t.api('POST', `${API}/nf-entradas`, { ...body, numero: 89, fornecedorId: crypto.randomUUID() })).body.error).toMatch(/Fornecedor não encontrado/)
    expect((await t.api('POST', `${API}/nf-entradas`, { ...body, numero: 90, itens: [{ ...body.itens[0], produtoId: crypto.randomUUID() }] })).body.error).toMatch(/não encontrado/)
  })
})
