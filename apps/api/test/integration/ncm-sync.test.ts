/**
 * Sincronização da tabela NCM (Siscomex/Classif e Brasil API) no D1 real:
 * importação, idempotência por hash, force, erro registrado e busca pela rota.
 */
import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { runNcmSync, toCodigo8 } from '../../src/lib/ncm/syncNcmCatalog'
import { seedTenant } from './helpers'

const classif = (extra: Array<{ Codigo: string; Descricao: string }> = []) =>
  JSON.stringify({
    Data_Ultima_Atualizacao_NCM: '01/11/2026',
    Ato: 'Res. Gecex 999/2026',
    Nomenclaturas: [
      { Codigo: '84', Descricao: 'Reatores nucleares, caldeiras, máquinas', Data_Inicio: '01/04/2022', Data_Fim: '31/12/9999' },
      { Codigo: '8471.30.12', Descricao: 'Portáteis de peso inferior a 3,5 kg', Data_Inicio: '1/4/2022', Data_Fim: '31/12/9999', Tipo_Ato_Ini: 'Res Camex', Numero_Ato_Ini: '272', Ano_Ato_Ini: '2021' },
      { Codigo: '7318.15.00', Descricao: 'Outros parafusos e pinos ou pernos', Data_Inicio: '01/04/2022', Data_Fim: '31/12/9999' },
      ...extra.map((e) => ({ ...e, Data_Inicio: '01/01/2026', Data_Fim: '31/12/9999' })),
    ],
  })

async function itensAtivos() {
  const { results } = await env.DB_SHARED
    .prepare(
      `SELECT i.codigo_raw, i.codigo_8, i.vigencia_inicio FROM ncm_items i
       JOIN ncm_meta m ON m.key = 'active_batch_id' AND m.value = i.batch_id ORDER BY i.codigo_raw`,
    )
    .all<{ codigo_raw: string; codigo_8: string | null; vigencia_inicio: string }>()
  return results
}

describe('toCodigo8', () => {
  it('só códigos de 8 dígitos viram codigo_8', () => {
    expect(toCodigo8('8471.30.12')).toBe('84713012')
    expect(toCodigo8('84')).toBeNull()
  })
})

describe('runNcmSync', () => {
  it('importa Classif, converte datas e mantém hierarquia sem codigo_8', async () => {
    const r = await runNcmSync(env.DB_SHARED, 'classif', classif(), { force: true })
    expect(r).toMatchObject({ ok: true, rowCount: 3, meta: { dataUltima: '01/11/2026', ato: 'Res. Gecex 999/2026' } })
    const itens = await itensAtivos()
    expect(itens.map((i) => [i.codigo_raw, i.codigo_8])).toEqual([
      ['7318.15.00', '73181500'],
      ['84', null],
      ['8471.30.12', '84713012'],
    ])
    expect(itens.find((i) => i.codigo_raw === '8471.30.12')!.vigencia_inicio).toBe('2022-04-01')
  })

  it('mesmo arquivo de novo não altera a base; force reimporta e substitui o lote', async () => {
    await runNcmSync(env.DB_SHARED, 'classif', classif(), { force: true })
    const igual = await runNcmSync(env.DB_SHARED, 'classif', classif())
    expect(igual).toMatchObject({ ok: true, skipped: true })

    const novo = await runNcmSync(env.DB_SHARED, 'classif', classif([{ Codigo: '0101.21.00', Descricao: 'Cavalos reprodutores' }]))
    expect(novo).toMatchObject({ ok: true, rowCount: 4 })
    const { results } = await env.DB_SHARED.prepare('SELECT DISTINCT batch_id FROM ncm_items').all()
    expect(results).toHaveLength(1) // lotes antigos removidos
  })

  it('Brasil API (array) com datas ISO ou BR', async () => {
    const r = await runNcmSync(
      env.DB_SHARED,
      'brasilapi',
      JSON.stringify([
        { codigo: '8471.30.12', descricao: 'Portáteis', data_inicio: '2022-04-01', data_fim: '9999-12-31', tipo_ato: 'Res Camex', numero_ato: 272, ano_ato: 2021 },
        { codigo: '7318.15.00', descricao: 'Parafusos', data_inicio: '01/04/2022', data_fim: '31/12/9999' },
      ]),
      { force: true },
    )
    expect(r).toMatchObject({ ok: true, rowCount: 2, meta: { fonte: 'brasilapi.com.br' } })
    expect((await itensAtivos()).map((i) => i.vigencia_inicio)).toEqual(['2022-04-01', '2022-04-01'])
  })

  it('JSON inválido: resultado com erro e execução registrada como error', async () => {
    const r = await runNcmSync(env.DB_SHARED, 'classif', JSON.stringify({ outra: 1 }))
    expect(r).toMatchObject({ ok: false, message: expect.stringMatching(/Nomenclaturas/) })
    const run = await env.DB_SHARED.prepare(`SELECT status, message FROM ncm_sync_runs ORDER BY started_at DESC LIMIT 1`).first<{ status: string }>()
    expect(run!.status).toBe('error')
    expect((await runNcmSync(env.DB_SHARED, 'brasilapi', '{}')).ok).toBe(false)
  })

  it('busca pela rota usada no cadastro de produtos', async () => {
    await runNcmSync(env.DB_SHARED, 'classif', classif(), { force: true })
    const t = await seedTenant()
    const r = await t.api('GET', '/api/tenant/faturamento/ncm/items?q=parafuso')
    expect(r.status).toBe(200)
    expect(JSON.stringify(r.body)).toContain('73181500')
    expect(JSON.stringify(r.body)).not.toContain('84713012')
  })
})
