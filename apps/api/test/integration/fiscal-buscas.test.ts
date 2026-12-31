/**
 * Buscas fiscais do cadastro de produtos: IBS/CBS e CEST pelo NCM, GTIN na SEFAZ (ponte simulada),
 * NCM pela descrição (catálogo + IA simulada) e os campos IBS/CBS do produto.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Env } from '../../src/index'
import { sugerirNcm } from '../../src/lib/fiscal/sugerirNcm'
import { fakeBridge, type FakeBridge } from '../helpers/fakeBridge'
import { BRIDGE_URL, seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let bridge: FakeBridge
beforeEach(async () => {
  t = await seedTenant({ comA1: true })
  bridge = fakeBridge(BRIDGE_URL)
})
afterEach(() => bridge.restore())

const API = '/api/tenant/cadastros/fiscal'

async function semearCatalogoNcm() {
  const db = t.env.DB_SHARED
  const batch = `b-${crypto.randomUUID()}`
  const linhas: [string, string | null, string][] = [
    ['73', null, 'Obras de ferro fundido, ferro ou aço'],
    ['7318', null, 'Parafusos, pinos ou pernos, roscados, porcas, tira-fundos, ganchos roscados, rebites'],
    ['7318.1', null, '- Artefatos roscados:'],
    ['7318.15.00', '73181500', '-- Outros parafusos e pinos ou pernos, mesmo com as porcas e arruelas'],
    ['7318.16.00', '73181600', '-- Porcas'],
    ['84', null, 'Reatores nucleares, caldeiras, máquinas, aparelhos e instrumentos mecânicos'],
    ['8467', null, 'Ferramentas pneumáticas, hidráulicas ou com motor'],
    ['8467.21.00', '84672100', '-- Furadeiras de qualquer tipo, inclusive as perfuratrizes rotativas'],
    // Caso real: desodorante aerossol × lata de alumínio para aerossóis.
    ['33', null, 'Óleos essenciais e resinoides; produtos de perfumaria ou de toucador preparados e preparações cosméticas'],
    ['3307', null, 'Preparações para barbear (antes, durante ou após), desodorantes (desodorizantes) corporais, preparações para banhos, depilatórios, outros produtos de perfumaria'],
    ['3307.20', null, '- Desodorantes (desodorizantes) corporais e antiperspirantes'],
    ['3307.20.10', '33072010', '-- Líquidos'],
    ['3307.20.90', '33072090', '-- Outros'],
    ['76', null, 'Alumínio e suas obras'],
    ['7612', null, 'Reservatórios, barris, tambores, latas, caixas e recipientes semelhantes, de alumínio'],
    ['7612.90', null, '- Outros'],
    ['7612.90.1', null, 'Recipientes tubulares'],
    ['7612.90.11', '76129011', 'Para aerossóis, com capacidade inferior ou igual a 700 cm<sup>3</sup>'],
  ]
  for (const [raw, c8, d] of linhas) {
    await db
      .prepare(`INSERT INTO ncm_items (id, batch_id, codigo_raw, codigo_8, descricao, vigencia_inicio, vigencia_fim) VALUES (?, ?, ?, ?, ?, '2022-04-01', '9999-12-31')`)
      .bind(crypto.randomUUID(), batch, raw, c8, d)
      .run()
  }
  await db.prepare(`INSERT OR REPLACE INTO ncm_meta (key, value) VALUES ('active_batch_id', ?)`).bind(batch).run()
}

describe('tabelas e sugestões pelo NCM', () => {
  it('CST e busca de cClassTrib', async () => {
    const cst = await t.api('GET', `${API}/ibs-cbs/cst`)
    expect(cst.status).toBe(200)
    const codigos = cst.body.cst.map((c: { cst: string }) => c.cst)
    expect(codigos).toContain('200')
    // CST sem nenhum cClassTrib de NF-e (ex.: 010/011, de serviços financeiros e planos) não aparece.
    expect(codigos).not.toContain('010')
    expect(codigos).not.toContain('220')
    expect((await t.api('GET', `${API}/ibs-cbs/cst?todos=1`)).body.cst.length).toBeGreaterThan(codigos.length)
    const busca = await t.api('GET', `${API}/ibs-cbs/classificacoes?q=alimentos&cst=200`)
    expect(busca.body.itens.map((c: { cClassTrib: string }) => c.cClassTrib)).toContain('200034')
  })

  it('NCM do arroz: cClassTrib do Anexo I e nenhum CEST; NCM inválido → 400', async () => {
    const r = await t.api('GET', `${API}/sugestoes/ncm/1006.30.21`)
    expect(r.body.cClassTrib[0]).toMatchObject({ cClassTrib: '200003', pRedIBS: 100 })
    expect((await t.api('GET', `${API}/sugestoes/ncm/123`)).status).toBe(400)
  })

  it('NCM de autopeça traz o CEST', async () => {
    const r = await t.api('GET', `${API}/sugestoes/ncm/38151210`)
    expect(r.body.cest[0]).toMatchObject({ cest: '0100100' })
  })
})

describe('GTIN no Cadastro Centralizado (SEFAZ)', () => {
  const RET = (cStat: string, extra = '') =>
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><ccgConsGTINResult>` +
    `<retConsGTIN versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><verAplic>SVRS</verAplic><cStat>${cStat}</cStat>` +
    `<xMotivo>Consulta realizada com sucesso</xMotivo><dhResp>2026-12-31T10:00:00-03:00</dhResp>${extra}</retConsGTIN>` +
    `</ccgConsGTINResult></soap:Body></soap:Envelope>`

  it('traz descrição, NCM e CEST, sugere IBS/CBS e guarda em cache', async () => {
    bridge.on(/ccgconsgtin/i, (call) => {
      expect(call.body).toContain('<consGTIN versao="1.00" xmlns="http://www.portalfiscal.inf.br/nfe"><GTIN>7891000315507</GTIN></consGTIN>')
      expect(call.hasCert).toBe(true)
      return { body: RET('9490', '<GTIN>7891000315507</GTIN><tpGTIN>13</tpGTIN><xProd>ARROZ TIPO 1 &amp; GRAOS</xProd><NCM>10063021</NCM><CEST>1700100</CEST>') }
    })
    const r = await t.api('GET', `${API}/gtin/789-1000-31550-7`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ cStat: '9490', encontrado: true, descricao: 'ARROZ TIPO 1 & GRAOS', ncm: '10063021', cest: ['1700100'] })
    expect(r.body.sugestoes.cClassTrib[0].cClassTrib).toBe('200003')
    const chamadas = bridge.calls.length
    const again = await t.api('GET', `${API}/gtin/7891000315507`)
    expect(again.body.cache).toBe(true)
    expect(bridge.calls.length).toBe(chamadas)
  })

  it('resposta sem resultado: tenta com o namespace declarado na resposta e com o corpo embrulhado', async () => {
    const NS_REAL = 'http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGTIN'
    const vazio = `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><ccgConsGTINResponse xmlns="${NS_REAL}"><ccgConsGTINResult /></ccgConsGTINResponse></soap:Body></soap:Envelope>`
    const corpos: string[] = []
    bridge.on(/ccgconsgtin/i, (call) => {
      corpos.push(call.body)
      // Simula o .asmx que só entende o corpo embrulhado na operação, no namespace dele.
      if (call.body.includes(`<ccgConsGTIN xmlns="${NS_REAL}"><nfeDadosMsg>`)) {
        const ret = '<retConsGTIN versao="1.00"><cStat>9490</cStat><xMotivo>ok</xMotivo><GTIN>7891150081321</GTIN><xProd>SABAO</xProd><NCM>34022000</NCM></retConsGTIN>'
        return { body: `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><ccgConsGTINResponse xmlns="${NS_REAL}"><ccgConsGTINResult>${ret.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</ccgConsGTINResult></ccgConsGTINResponse></soap:Body></soap:Envelope>` }
      }
      return { body: vazio }
    })
    const r = await t.api('GET', `${API}/gtin/7891150081321`)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ cStat: '9490', ncm: '34022000', descricao: 'SABAO' })
    expect(corpos).toHaveLength(3)
    expect(corpos[1]).toContain(`<nfeDadosMsg xmlns="${NS_REAL}">`)
  })

  it('sem resultado em nenhuma tentativa: erro mostra o conteúdo da resposta', async () => {
    bridge.on(/ccgconsgtin/i, () => ({ body: '<soap:Envelope xmlns:soap="x"><soap:Body><ccgConsGTINResponse><ccgConsGTINResult>servico indisponivel</ccgConsGTINResult></ccgConsGTINResponse></soap:Body></soap:Envelope>' }))
    const r = await t.api('GET', `${API}/gtin/7896004000015`)
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('Resposta: <ccgConsGTINResponse><ccgConsGTINResult>servico indisponivel')
  })

  it('GTIN inexistente no CCG e GTIN com dígito errado', async () => {
    bridge.on(/ccgconsgtin/i, () => ({ body: RET('9494') }))
    const r = await t.api('GET', `${API}/gtin/7891000100103`)
    expect(r.body).toMatchObject({ cStat: '9494', encontrado: false, ncm: null })
    expect((await t.api('GET', `${API}/gtin/7891000315508`)).status).toBe(400)
  })
})

describe('NCM pela descrição', () => {
  it('sem IA: candidatos do catálogo oficial ordenados pelas palavras', async () => {
    await semearCatalogoNcm()
    const r = await t.api('POST', `${API}/ncm/sugerir`, { descricao: 'Parafuso sextavado de aço' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.fonte).toBe('catalogo')
    expect(r.body.sugestoes[0].ncm).toBe('73181500')
    expect(r.body.sugestoes[0].caminho).toContain('Parafusos')
  })

  it('com IA: aceita só códigos da lista de candidatos', async () => {
    await semearCatalogoNcm()
    const prompts: string[] = []
    const AI = {
      run: async (_m: string, input: { messages: { content: string }[] }) => {
        prompts.push(input.messages[1]!.content)
        return { response: '{"sugestoes":[{"ncm":"99999999","confianca":"alta"},{"ncm":"8467.21.00","confianca":"alta","motivo":"furadeira elétrica"}]}' }
      },
    }
    const r = await sugerirNcm({ ...t.env, AI } as unknown as Env, 'Furadeira de impacto com motor elétrico')
    expect(r.fonte).toBe('ia')
    expect(r.sugestoes.map((s) => s.ncm)).toEqual(['84672100'])
    expect(r.sugestoes[0]).toMatchObject({ confianca: 'alta', motivo: 'furadeira elétrica' })
    expect(prompts[0]).toContain('84672100:')
  })

  it('desodorante aerossol: o produto ganha da lata, e o prompt manda classificar pela natureza', async () => {
    await semearCatalogoNcm()
    const desc = 'Desodorante Rexona Invisible antibac 72h aerossol 250ml'
    const semIa = await t.api('POST', `${API}/ncm/sugerir`, { descricao: desc })
    expect(semIa.body.sugestoes[0].ncm).toBe('33072010')
    const posLata = semIa.body.sugestoes.findIndex((x: { ncm: string }) => x.ncm === '76129011')
    expect(posLata === -1 || posLata > 1).toBe(true)

    let prompt = ''
    const AI = {
      run: async (_m: string, input: { messages: { content: string }[] }) => {
        prompt = input.messages[1]!.content
        return { response: '{"sugestoes":[{"ncm":"33072010","confianca":"alta","motivo":"desodorante líquido em aerossol"}]}' }
      },
    }
    const r = await sugerirNcm({ ...t.env, AI } as unknown as Env, desc)
    expect(r.sugestoes[0]!.ncm).toBe('33072010')
    expect(prompt).toContain('não pela embalagem')
    expect(prompt).not.toContain('<sup>')
    expect(prompt.indexOf('33072010:')).toBeLessThan(prompt.indexOf('76129011:'))
  })

  it('IA com resposta inválida cai no catálogo', async () => {
    await semearCatalogoNcm()
    const AI = { run: async () => ({ response: 'não sei' }) }
    const r = await sugerirNcm({ ...t.env, AI } as unknown as Env, 'Porcas de aço')
    expect(r.fonte).toBe('catalogo')
    expect(r.sugestoes[0]!.ncm).toBe('73181600')
  })
})

describe('IBS/CBS no produto', () => {
  const base = { descricao: 'Arroz tipo 1', unidade: 'UN', precoVenda: 10, ncm: '10063021' }

  it('grava CST e cClassTrib válidos e compatíveis', async () => {
    const r = await t.api('POST', '/api/tenant/cadastros/produtos', { ...base, ibsCbsCst: '200', cClassTrib: '200003' })
    expect(r.status, JSON.stringify(r.body)).toBe(201)
    const g = await t.api('GET', `/api/tenant/cadastros/produtos/${r.body.id}`)
    expect(g.body).toMatchObject({ ibs_cbs_cst: '200', c_class_trib: '200003' })
  })

  it('recusa código inexistente e cClassTrib de outro CST', async () => {
    expect((await t.api('POST', '/api/tenant/cadastros/produtos', { ...base, ibsCbsCst: '999' })).status).toBe(400)
    expect((await t.api('POST', '/api/tenant/cadastros/produtos', { ...base, cClassTrib: '123456' })).status).toBe(400)
    const r = await t.api('POST', '/api/tenant/cadastros/produtos', { ...base, ibsCbsCst: '000', cClassTrib: '200003' })
    expect(r.status).toBe(400)
    expect(JSON.stringify(r.body)).toContain('é do CST 200')
  })
})
