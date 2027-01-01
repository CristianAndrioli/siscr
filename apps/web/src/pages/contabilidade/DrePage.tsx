import Resumo from '../../components/common/Resumo'
import { useState, useCallback } from 'react'
import { relatoriosContabeis, exportacoesContabeis, type DreLinha, type DreResumo } from '../../services/contabilidade'

function fmtBRL(n: number) {
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function pct(part: number, total: number) {
  if (!total) return '—'
  return `${((part / total) * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`
}

/** Só contas com movimento. Cada grupo soma as contas abaixo dele, pelo código (4.1 soma 4.1.01, 4.1.02…). */
function linhasDaDre(linhas: DreLinha[]) {
  return linhas
    .map((l) => {
      const filhas = linhas.filter((f) => f.codigo.startsWith(`${l.codigo}.`))
      return { ...l, grupo: filhas.length > 0, valor: l.saldo_liquido + filhas.reduce((s, f) => s + f.saldo_liquido, 0), temMovimento: [l, ...filhas].some((f) => Math.abs(f.saldo_liquido) > 0.004) }
    })
    .filter((l) => l.temMovimento)
}

export function DrePage() {
  const [de, setDe] = useState('')
  const [ate, setAte] = useState('')
  const [dados, setDados] = useState<{ linhas: DreLinha[]; resumo: DreResumo } | null>(null)
  const [loading, setLoading] = useState(false)

  const buscar = useCallback(async () => {
    if (!de || !ate) { alert('Informe período de/até'); return }
    setLoading(true)
    try {
      const r = await relatoriosContabeis.dre(de, ate)
      setDados(r)
    } catch (err: any) {
      alert(err?.response?.data?.error ?? 'Erro ao carregar DRE')
    } finally {
      setLoading(false)
    }
  }, [de, ate])

  const csvUrl = exportacoesContabeis.csv('dre', de, ate)
  const margem = (v: number) =>
    dados && dados.resumo.receitaBruta > 0 ? `${pct(v, dados.resumo.receitaBruta)} da receita` : undefined


  return (
    <div className="space-y-5">
      <div>
        <h1 className="titulo-pagina">DRE, demonstração do resultado</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Resultado econômico do período</p>
      </div>

      {/* Filtros */}
      <div className="flex gap-3 flex-wrap items-end">
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">De</label>
          <input type="date" value={de} onChange={e => setDe(e.target.value)}
            className="input w-auto" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Até</label>
          <input type="date" value={ate} onChange={e => setAte(e.target.value)}
            className="input w-auto" />
        </div>
        <button onClick={buscar} disabled={loading}
          className="btn-primary">
          {loading ? 'Carregando…' : 'Gerar DRE'}
        </button>
        {dados && (
          <a href={csvUrl} download className="btn-secondary">
            Exportar CSV
          </a>
        )}
      </div>

      {dados && (
        <div className="space-y-5">
          <Resumo
            itens={[
              { rotulo: 'Receita bruta', valor: fmtBRL(dados.resumo.receitaBruta) },
              { rotulo: 'Custos', valor: fmtBRL(dados.resumo.totalCustos) },
              { rotulo: 'Lucro bruto', valor: fmtBRL(dados.resumo.lucroBruto), detalhe: margem(dados.resumo.lucroBruto) },
              { rotulo: 'Despesas', valor: fmtBRL(dados.resumo.totalDespesas) },
              {
                rotulo: dados.resumo.resultadoLiq >= 0 ? 'Lucro líquido' : 'Prejuízo líquido',
                valor: fmtBRL(Math.abs(dados.resumo.resultadoLiq)),
                detalhe: margem(dados.resumo.resultadoLiq),
                tom: dados.resumo.resultadoLiq >= 0 ? 'entrada' : 'saida',
              },
            ]}
          />

          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 dark:bg-slate-800/60">
                  <th className="px-4 py-2 font-semibold text-slate-600 dark:text-slate-300 text-left">Conta</th>
                  <th className="px-4 py-2 font-semibold text-slate-600 dark:text-slate-300 text-right">Valor</th>
                  <th className="px-4 py-2 font-semibold text-slate-600 dark:text-slate-300 text-right w-32">% da receita</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {linhasDaDre(dados.linhas).map((l) => (
                  <tr key={l.codigo} className={l.grupo ? 'font-semibold text-slate-900 dark:text-slate-50' : 'text-slate-700 dark:text-slate-200'}>
                    <td className="px-4 py-2" style={{ paddingLeft: 16 + (l.nivel - 1) * 16 }}>{l.descricao}</td>
                    <td className={`px-4 py-2 text-right ${l.valor < 0 ? 'text-negative dark:text-negative-dark' : ''}`}>{fmtBRL(l.valor)}</td>
                    <td className="px-4 py-2 text-right text-slate-600 dark:text-slate-300">{pct(Math.abs(l.valor), dados.resumo.receitaBruta)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="linha-total">
                  <td className="px-4 py-2">{dados.resumo.resultadoLiq >= 0 ? 'Lucro líquido' : 'Prejuízo líquido'}</td>
                  <td className="px-4 py-2 text-right">{fmtBRL(dados.resumo.resultadoLiq)}</td>
                  <td className="px-4 py-2 text-right">{pct(dados.resumo.resultadoLiq, dados.resumo.receitaBruta)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </div>
      )}

      {!dados && !loading && (
        <div className="card text-center py-16">
          <p className="text-slate-400 text-sm">Escolha o período e gere a DRE.</p>
        </div>
      )}
    </div>
  )
}

export default DrePage
