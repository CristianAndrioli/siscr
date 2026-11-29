/**
 * ECD (SPED Contábil) gerada a partir do plano de contas padrão e de lançamentos reais.
 * Foco nas regras gerais de todo arquivo SPED: totalizadores de bloco (X990), 9900 cobrindo
 * todos os registros, 9990/9999 e valor do lançamento (I100).
 */
import { beforeEach, describe, expect, it } from 'vitest'
import { seedTenant, type TenantTest } from './helpers'

let t: TenantTest
let contas: Record<string, string>

beforeEach(async () => {
  t = await seedTenant()
  const seed = await t.api('POST', '/api/tenant/contabilidade/plano-contas/seed', { empresaId: t.empresaId })
  expect(seed.status, JSON.stringify(seed.body)).toBeLessThan(300)
  const lista = await t.api('GET', '/api/tenant/contabilidade/plano-contas')
  const rows = (lista.body.contas ?? lista.body) as Array<{ id: string; codigo: string }>
  contas = Object.fromEntries(rows.map((c) => [c.codigo, c.id]))
})

async function lancar(data: string, historico: string, partidas: Array<[codigo: string, debito: number, credito: number]>) {
  const r = await t.api('POST', '/api/tenant/contabilidade/lancamentos', {
    empresaId: t.empresaId,
    dataLancamento: data,
    historico,
    partidas: partidas.map(([codigo, debito, credito]) => ({ contaId: contas[codigo], debito, credito })),
  })
  expect(r.status, JSON.stringify(r.body)).toBe(201)
}

function registros(txt: string): string[][] {
  return txt.split('\n').filter(Boolean).map((l) => l.split('|').slice(1, -1))
}

describe('exportação ECD', () => {
  it('gera o arquivo com lançamentos e totalizadores consistentes', async () => {
    await lancar('2026-03-10', 'Venda de serviço NFS-e 1', [['1.1.02.001', 1500, 0], ['4.1.02.001', 0, 1500]])
    await lancar('2026-04-10', 'Recebimento NFS-e 1', [['1.1.01.002', 1500, 0], ['1.1.02.001', 0, 1500]])
    await lancar('2025-12-31', 'Fora do período', [['1.1.01.002', 10, 0], ['1.1.02.001', 0, 10]])

    const r = await t.api('GET', `/api/tenant/contabilidade/exportar/ecd?ano=2026&empresaId=${t.empresaId}`)
    expect(r.status).toBe(200)
    const txt = r.body as string
    const regs = registros(txt)

    expect(regs[0]!.slice(0, 7)).toEqual(['0000', 'LECD', '10.0.5', '1', '14605209000193', 'Empresa Teste LTDA', '01012026'])
    expect(regs.at(-1)![0]).toBe('9999')

    // Lançamentos do ano: I100 com o total do lançamento e I150 por partida (fora do período não entra).
    const i100 = regs.filter((x) => x[0] === 'I100')
    expect(i100.map((x) => [x[1], x[2], x[3]])).toEqual([
      ['10032026', '1500,00', 'Venda de serviço NFS-e 1'],
      ['10042026', '1500,00', 'Recebimento NFS-e 1'],
    ])
    expect(regs.filter((x) => x[0] === 'I150')).toHaveLength(4)
    expect(txt).not.toContain('Fora do período')

    // X990 = linhas do próprio bloco (incluindo abertura e encerramento).
    for (const bloco of ['0', 'I', 'J']) {
      const doBloco = regs.filter((x) => x[0]!.startsWith(bloco))
      const encerramento = doBloco.find((x) => x[0] === `${bloco}990`)!
      expect(Number(encerramento[1]), `bloco ${bloco}`).toBe(doBloco.length)
    }

    // 9900: um por tipo de registro presente, com a quantidade real (inclui 9900, 9990 e 9999).
    const tipos = new Map<string, number>()
    for (const x of regs) tipos.set(x[0]!, (tipos.get(x[0]!) ?? 0) + 1)
    const r9900 = new Map(regs.filter((x) => x[0] === '9900').map((x) => [x[1]!, Number(x[2])]))
    expect(r9900).toEqual(tipos)

    const bloco9 = regs.filter((x) => x[0]!.startsWith('9'))
    expect(Number(regs.find((x) => x[0] === '9990')![1])).toBe(bloco9.length)
    expect(Number(regs.at(-1)![1])).toBe(regs.length)
  })

  it('DRE (J150): receita com saldo credor', async () => {
    await lancar('2026-05-01', 'Venda', [['1.1.02.001', 800, 0], ['4.1.02.001', 0, 800]])
    const txt = (await t.api('GET', `/api/tenant/contabilidade/exportar/ecd?ano=2026&empresaId=${t.empresaId}`)).body as string
    const j150 = registros(txt).find((x) => x[0] === 'J150' && x[1] === '4.1.02.001')!
    expect(j150.slice(3, 5)).toEqual(['800,00', 'C'])
  })

  it('valida parâmetros e empresa', async () => {
    expect((await t.api('GET', '/api/tenant/contabilidade/exportar/ecd?ano=2026')).status).toBe(400)
    expect((await t.api('GET', `/api/tenant/contabilidade/exportar/ecd?ano=1999&empresaId=${t.empresaId}`)).status).toBe(400)
    const outra = await t.api('GET', '/api/tenant/contabilidade/exportar/ecd?ano=2026&empresaId=nao-existe')
    expect(outra.status).toBe(500)
    expect(outra.body.error).toMatch(/Empresa não encontrada/)
  })
})
