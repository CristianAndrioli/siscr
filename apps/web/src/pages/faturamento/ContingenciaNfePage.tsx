import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import api from '../../services/api'
import Button from '../../components/common/Button'
import Alert from '../../components/common/Alert'
import LoadingSpinner from '../../components/common/LoadingSpinner'
import Modal from '../../components/common/Modal'
import {
  contingenciaNfeService,
  type EstadoContingencia,
  type StatusServicoNfe,
} from '../../services/faturamentoService'

interface EmpresaRow { id: string; razao_social?: string; nome_fantasia?: string; cnpj?: string }

const JUST_MIN = 15
const JUST_MAX = 256

function erroApi(e: unknown, padrao: string): string {
  const ax = e as { response?: { data?: { error?: string } } }
  const err = ax.response?.data?.error
  return typeof err === 'string' && err ? err : padrao
}

function dataHora(s: string | null | undefined): string {
  if (!s) return '—'
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })
}

const brl = (n: number | null) => (n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))

function StatusCard({ titulo, status, carregando, onConsultar }: {
  titulo: string
  status: StatusServicoNfe | null
  carregando: boolean
  onConsultar: () => void
}) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{titulo}</p>
        <Button size="sm" variant="secondary" loading={carregando} onClick={onConsultar}>Consultar</Button>
      </div>
      {status ? (
        <div className="text-sm space-y-1">
          <p className="flex items-center gap-2">
            <span
              className={`inline-block w-2 h-2 rounded-full ${status.emOperacao ? 'bg-emerald-500' : 'bg-red-500'}`}
              aria-hidden
            />
            <span className={status.emOperacao ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
              {status.emOperacao ? 'Em operação' : 'Fora de operação'}
            </span>
            <span className="text-slate-500">({status.cStat} — {status.xMotivo})</span>
          </p>
          {status.tMed && <p className="text-xs text-slate-500">Tempo médio de resposta: {status.tMed}s</p>}
          {status.dhRetorno && <p className="text-xs text-slate-500">Previsão de retorno: {dataHora(status.dhRetorno)}</p>}
          {status.xObs && <p className="text-xs text-slate-500">Observação: {status.xObs}</p>}
        </div>
      ) : (
        <p className="text-xs text-slate-500">Ainda não consultado.</p>
      )}
    </div>
  )
}

export function ContingenciaNfePage() {
  const [empresas, setEmpresas] = useState<EmpresaRow[]>([])
  const [empresaId, setEmpresaId] = useState('')
  const [estado, setEstado] = useState<EstadoContingencia | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [justificativa, setJustificativa] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [confirmarSaida, setConfirmarSaida] = useState(false)
  const [status, setStatus] = useState<{ uf: StatusServicoNfe | null; svc: StatusServicoNfe | null }>({ uf: null, svc: null })
  const [consultando, setConsultando] = useState<'uf' | 'svc' | null>(null)
  const [regularizando, setRegularizando] = useState<string | null>(null)

  useEffect(() => {
    api.get('/tenant/info/empresas')
      .then((r) => {
        const list = (r.data.empresas ?? []) as EmpresaRow[]
        setEmpresas(list)
        if (list.length > 0) setEmpresaId(list[0].id)
        else setLoading(false)
      })
      .catch(() => { setError('Não foi possível carregar as empresas.'); setLoading(false) })
  }, [])

  const carregar = useCallback(async (id: string) => {
    setLoading(true)
    try {
      setEstado(await contingenciaNfeService.estado(id))
    } catch (e) {
      setError(erroApi(e, 'Não foi possível carregar a situação da contingência.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (empresaId) {
      setStatus({ uf: null, svc: null })
      void carregar(empresaId)
    }
  }, [empresaId, carregar])

  const consultar = async (alvo: 'uf' | 'svc') => {
    setConsultando(alvo)
    setError('')
    try {
      const r = await contingenciaNfeService.statusServico(empresaId, alvo)
      setStatus((s) => ({ ...s, [alvo]: r }))
    } catch (e) {
      setError(erroApi(e, 'A consulta do status não teve resposta.'))
    } finally {
      setConsultando(null)
    }
  }

  const justLen = justificativa.trim().replace(/\s+/g, ' ').length
  const ativar = async () => {
    setSalvando(true)
    setError('')
    try {
      const r = await contingenciaNfeService.ativar(empresaId, justificativa)
      setEstado(r)
      setJustificativa('')
      setInfo(`Contingência ativada. As NF-e geradas a partir de agora saem pelo ${r.servidor}.`)
    } catch (e) {
      setError(erroApi(e, 'Não foi possível ativar a contingência.'))
    } finally {
      setSalvando(false)
    }
  }

  const desativar = async () => {
    setSalvando(true)
    setError('')
    try {
      const r = await contingenciaNfeService.desativar(empresaId)
      setEstado(r)
      setConfirmarSaida(false)
      setInfo(
        r.pendencias.length
          ? 'Emissão normal restabelecida. Confira as notas pendentes abaixo.'
          : 'Emissão normal restabelecida.',
      )
    } catch (e) {
      setError(erroApi(e, 'Não foi possível desativar a contingência.'))
    } finally {
      setSalvando(false)
    }
  }

  const regularizar = async (notaId: string) => {
    setRegularizando(notaId)
    setError('')
    try {
      const r = await contingenciaNfeService.regularizar(notaId)
      setInfo(r.mensagem)
      await carregar(empresaId)
    } catch (e) {
      setError(erroApi(e, 'Não foi possível conferir o número anterior.'))
    } finally {
      setRegularizando(null)
    }
  }

  const ufNome = estado ? `Sefaz ${estado.uf}` : 'Sefaz da UF'

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="titulo-pagina">Contingência NF-e</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Emissão pela Sefaz Virtual de Contingência (SVC) quando a Sefaz do estado está fora do ar
          </p>
        </div>
        {empresas.length > 1 && (
          <select value={empresaId} onChange={(e) => setEmpresaId(e.target.value)} className="input w-auto pl-3 pr-9">
            {empresas.map((e) => (
              <option key={e.id} value={e.id}>{e.nome_fantasia || e.razao_social || e.cnpj}</option>
            ))}
          </select>
        )}
      </div>

      {info && <Alert type="success" message={info} onClose={() => setInfo('')} />}
      {error && <Alert type="error" message={error} onClose={() => setError('')} />}

      {loading || !estado ? (
        loading ? <LoadingSpinner text="Carregando..." /> : null
      ) : (
        <>
          {estado.ativa ? (
            <div className="rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 p-4 space-y-2">
              <p className="text-sm font-semibold text-amber-900 dark:text-amber-200">
                Em contingência pelo {estado.servidor} desde {dataHora(estado.inicio)}
              </p>
              <p className="text-sm text-amber-900/90 dark:text-amber-200/90">Motivo: {estado.justificativa}</p>
              <p className="text-xs text-amber-900/80 dark:text-amber-200/80">
                As NF-e geradas agora saem com o tipo de emissão {estado.tpEmis} e são autorizadas pelo {estado.servidor}, que as repassa à {ufNome}.
                O DANFE é o comum. {estado.emitidasNaContingencia > 0 && `${estado.emitidasNaContingencia} NF-e autorizadas nesta contingência.`}
                {' '}Carta de correção e inutilização só depois que a {ufNome} voltar.
              </p>
              <div className="pt-1">
                <Button variant="warning" onClick={() => setConfirmarSaida(true)}>Voltar à emissão normal</Button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
              <p className="text-sm text-slate-700 dark:text-slate-200">
                Emissão normal pela <strong>{ufNome}</strong>. Em caso de queda, o servidor de contingência do seu estado é o <strong>{estado.servidor}</strong>.
              </p>
              <div>
                <label htmlFor="just-cont" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1">
                  Motivo da contingência (vai no XML e no DANFE)
                </label>
                <textarea
                  id="just-cont"
                  className="input min-h-[72px]"
                  maxLength={JUST_MAX}
                  value={justificativa}
                  onChange={(e) => setJustificativa(e.target.value)}
                  placeholder={`Ex.: ${ufNome} fora do ar desde as 10h (status 109)`}
                />
                <p className="text-xs text-slate-500 mt-1">{justLen}/{JUST_MAX} · mínimo {JUST_MIN} caracteres</p>
              </div>
              <Button variant="warning" loading={salvando} disabled={justLen < JUST_MIN} onClick={ativar}>
                Entrar em contingência ({estado.servidor})
              </Button>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <StatusCard titulo={ufNome} status={status.uf} carregando={consultando === 'uf'} onConsultar={() => void consultar('uf')} />
            <StatusCard titulo={estado.servidor} status={status.svc} carregando={consultando === 'svc'} onConsultar={() => void consultar('svc')} />
          </div>
          {estado.ambiente === 2 && <p className="text-xs text-slate-500 -mt-3">Consultas no ambiente de homologação.</p>}

          <div className="space-y-2">
            <h2 className="text-base font-semibold text-slate-800 dark:text-slate-100">Notas a conferir</h2>
            {estado.pendencias.length === 0 ? (
              <p className="text-sm text-slate-500">Nenhuma nota sem resposta ou número a conferir.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 dark:bg-slate-900 text-left text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Nota</th>
                      <th className="px-3 py-2">Destinatário</th>
                      <th className="px-3 py-2 text-right">Valor</th>
                      <th className="px-3 py-2">Situação</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {estado.pendencias.map((p) => (
                      <tr key={p.notaId}>
                        <td className="px-3 py-2">
                          <Link to={`/faturamento/nf-venda/${p.notaId}`} className="text-indigo-600 dark:text-indigo-400 hover:underline">
                            nº {p.numero ?? '—'}
                          </Link>
                        </td>
                        <td className="px-3 py-2">{p.destinatario ?? '—'}</td>
                        <td className="px-3 py-2 text-right">{brl(p.valorTotal)}</td>
                        <td className="px-3 py-2 text-xs">
                          {p.numeroAnterior != null
                            ? `Reemitida em contingência; o nº ${p.numeroAnterior} ficou sem resposta e precisa ser conferido`
                            : 'O último envio ficou sem resposta: pode ter sido autorizada'}
                        </td>
                        <td className="px-3 py-2 text-right whitespace-nowrap">
                          {p.numeroAnterior != null ? (
                            <Button size="sm" variant="secondary" loading={regularizando === p.notaId} onClick={() => void regularizar(p.notaId)}>
                              Regularizar nº {p.numeroAnterior}
                            </Button>
                          ) : (
                            <Link to={`/faturamento/nf-venda/${p.notaId}`} className="text-xs text-indigo-600 dark:text-indigo-400 hover:underline">
                              Consultar situação
                            </Link>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
            <p>
              <strong>Quando usar:</strong> a {ufNome} está fora (status 108/109 ou sem resposta) e liberou o {estado.servidor} (consulte o status acima).
              Não é para rejeições da nota nem para queda da sua internet. Com o SVC desligado pela Sefaz, a nota volta com a rejeição 114.
            </p>
            <p>
              <strong>Nota enviada sem resposta:</strong> ao transmitir em contingência, ela sai com número novo, e o número anterior fica para conferir.
              Quando a {ufNome} voltar, use <em>Regularizar</em>: se o número anterior foi autorizado, o SISCR cancela; se não chegou, inutiliza.
            </p>
          </div>
        </>
      )}

      <Modal
        isOpen={confirmarSaida}
        onClose={() => setConfirmarSaida(false)}
        title="Voltar à emissão normal"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirmarSaida(false)}>Continuar em contingência</Button>
            <Button variant="primary" loading={salvando} onClick={desativar}>Voltar à emissão normal</Button>
          </div>
        }
      >
        <div className="text-sm text-slate-700 dark:text-slate-200 space-y-2">
          <p>Só volte quando a {ufNome} estiver em operação (consulte o status). As próximas NF-e saem pela {ufNome}.</p>
          <p>
            Notas com XML do SVC ainda não transmitidas são geradas de novo na transmissão. As autorizadas no SVC continuam válidas.
          </p>
        </div>
      </Modal>
    </div>
  )
}
