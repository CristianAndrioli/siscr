import { useState } from 'react'
import { exportacoesContabeis } from '../../services/contabilidade'
import { hojeLocal, inicioDoMes, somarDias } from '../../utils/dataLocal'

function primeiroDiaMesAnterior(): string {
  return inicioDoMes(hojeLocal(), -1)
}

function ultimoDiaMesAnterior(): string {
  return somarDias(inicioDoMes(hojeLocal()), -1)
}

export function ExportacoesPage() {
  const currentYear = Number(hojeLocal().slice(0, 4))
  const [ecdAno, setEcdAno] = useState(currentYear)
  const [csvTipo, setCsvTipo] = useState<'lancamentos' | 'balancete' | 'dre'>('lancamentos')
  const [csvDe, setCsvDe] = useState('')
  const [csvAte, setCsvAte] = useState('')

  const [zipDe, setZipDe] = useState(primeiroDiaMesAnterior())
  const [zipAte, setZipAte] = useState(ultimoDiaMesAnterior())
  const [zipLoading, setZipLoading] = useState(false)
  const [zipError, setZipError] = useState('')

  const handleZipDownload = async () => {
    if (!zipDe || !zipAte) { setZipError('Informe o período completo.'); return }
    setZipError('')
    setZipLoading(true)
    try {
      await exportacoesContabeis.contadorZip(zipDe, zipAte)
    } catch (e) {
      const ax = e as { response?: { data?: Blob | { error?: string } } }
      let msg = 'Erro ao gerar o pacote.'
      const data = ax.response?.data
      if (data instanceof Blob) {
        try { msg = (JSON.parse(await data.text()) as { error?: string }).error ?? msg } catch { /* mantém msg */ }
      } else if (data?.error) {
        msg = data.error
      }
      setZipError(msg)
    } finally {
      setZipLoading(false)
    }
  }

  const ecdUrl = exportacoesContabeis.ecd(ecdAno, '')
  const csvUrl = exportacoesContabeis.csv(csvTipo, csvDe, csvAte)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="titulo-pagina">Exportações contábeis</h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">Geração de arquivos para o contador e obrigações acessórias</p>
      </div>

      {/* Exportação para Contador (ZIP) — destaque */}
      <div className="card p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="flex-1 min-w-0">
            <h2 className="titulo-bloco">Pacote para o contador</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Um ZIP com os XMLs de entrada e saída do período e, em CSV, lançamentos, balancete e financeiro.
              Compatível com qualquer sistema contábil (Domínio, Alterdata, Questor…).
            </p>
          </div>
        </div>

        {zipError && (
          <div className="flex items-start gap-2.5 rounded-lg bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-900 text-red-800 dark:text-red-200 px-4 py-3 text-sm">
            {zipError}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-end gap-3">
          <div className="grid grid-cols-2 gap-3 flex-1">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Data inicial</label>
              <input type="date" value={zipDe} onChange={e => setZipDe(e.target.value)}
                className="input" />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Data final</label>
              <input type="date" value={zipAte} onChange={e => setZipAte(e.target.value)}
                className="input" />
            </div>
          </div>
          <button
            onClick={handleZipDownload}
            disabled={zipLoading}
            className="btn-primary flex-none"
          >
            {zipLoading ? (
              <>
                <svg className="animate-spin w-4 h-4" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                </svg>
                Gerando pacote...
              </>
            ) : (
              <>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                </svg>
                Baixar pacote
              </>
            )}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* CSV */}
        <div className="card p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div>
              <h2 className="titulo-bloco">Exportar CSV</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Lançamentos, balancete ou DRE em planilha
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Tipo de relatório</label>
              <select value={csvTipo} onChange={e => setCsvTipo(e.target.value as any)}
                className="input">
                <option value="lancamentos">Lançamentos</option>
                <option value="balancete">Balancete de verificação</option>
                <option value="dre">DRE</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Data inicial</label>
                <input type="date" value={csvDe} onChange={e => setCsvDe(e.target.value)}
                  className="input" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Data final</label>
                <input type="date" value={csvAte} onChange={e => setCsvAte(e.target.value)}
                  className="input" />
              </div>
            </div>
          </div>

          <a
            href={csvUrl}
            download={`${csvTipo}${csvDe ? '_' + csvDe : ''}.csv`}
            className="btn-primary w-full"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            Baixar CSV
          </a>
        </div>

        {/* SPED ECD */}
        <div className="card p-5 space-y-4">
          <div className="flex items-start gap-3">
            <div>
              <h2 className="titulo-bloco">SPED ECD, escrituração contábil digital</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Arquivo TXT para importar no PVA do SPED, com os blocos 0, I, J e 9.
              </p>
            </div>
          </div>

          <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
            <strong>Simples Nacional:</strong> empresas obrigadas são aquelas com receita bruta anual &gt; R$ 78 milhões ou que optaram pela ECD voluntária. Verifique com seu contador.
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Ano-exercício</label>
            <input
              type="number"
              value={ecdAno}
              onChange={e => setEcdAno(Number(e.target.value))}
              min={2020}
              max={currentYear}
              className="input"
            />
          </div>

          <a
            href={ecdUrl}
            download={`sped_ecd_${ecdAno}.txt`}
            className="btn-primary w-full"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
            </svg>
            Baixar ECD de {ecdAno}
          </a>
        </div>
      </div>

      {/* Informações */}
      <div className="card p-5">
        <h3 className="font-semibold text-slate-700 dark:text-slate-200 mb-3">Sobre os arquivos gerados</h3>
        <div className="space-y-2 text-sm text-slate-600 dark:text-slate-400">
          <p><strong className="text-slate-700 dark:text-slate-300">Lançamentos (CSV):</strong> Todas as partidas contábeis do período com número, data, histórico, conta (código + nome), débito e crédito.</p>
          <p><strong className="text-slate-700 dark:text-slate-300">Balancete (CSV):</strong> Totais de débito, crédito e saldo por conta analítica no período.</p>
          <p><strong className="text-slate-700 dark:text-slate-300">DRE (CSV):</strong> Receitas, custos e despesas com resultado líquido.</p>
          <p><strong className="text-slate-700 dark:text-slate-300">SPED ECD:</strong> Arquivo texto delimitado por "|" conforme leiaute do SPED Contábil (Instrução Normativa RFB nº 2.004/2021). Blocos gerados: 0 (Abertura), I (Lançamentos + Plano de Contas), J (Balanço + DRE), 9 (Fechamento).</p>
        </div>
      </div>
    </div>
  )
}

export default ExportacoesPage
