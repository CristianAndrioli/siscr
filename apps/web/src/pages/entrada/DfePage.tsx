import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import api from '../../services/api'
import Button from '../../components/common/Button'
import Alert from '../../components/common/Alert'
import LoadingSpinner from '../../components/common/LoadingSpinner'
import Modal from '../../components/common/Modal'
import {
  dfeBaixarXmlCompleto,
  dfeBaixarXmlNota,
  dfeConsultar,
  dfeListarNotas,
  dfeManifestar,
  dfeNotaDetalhe,
  dfeNotaStatus,
  dfeStatus,
  type DfeEventoManifestacao,
  type DfeManifestacaoHistorico,
  type DfeNota,
  type DfeSyncStatus,
} from '../../services/entradaService'

interface EmpresaRow { id: string; razao_social?: string; nome_fantasia?: string; cnpj?: string }

type Filtro = 'nova' | 'importada' | 'ignorada' | 'todas'

const FILTROS: Array<{ id: Filtro; label: string }> = [
  { id: 'nova', label: 'A tratar' },
  { id: 'importada', label: 'Importadas' },
  { id: 'ignorada', label: 'Ignoradas' },
  { id: 'todas', label: 'Todas' },
]

const MANIFESTACAO: Record<string, { label: string; cls: string }> = {
  '210210': { label: 'Ciência', cls: 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300' },
  '210200': { label: 'Confirmada', cls: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300' },
  '210220': { label: 'Desconhecida', cls: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300' },
  '210240': { label: 'Não realizada', cls: 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300' },
}

const ACOES: Array<{ evento: DfeEventoManifestacao; label: string; descricao: string }> = [
  { evento: 'ciencia', label: 'Dar ciência', descricao: 'Libera o XML completo. Não encerra a manifestação.' },
  { evento: 'confirmacao', label: 'Confirmar operação', descricao: 'Confirma a compra e o recebimento. O emitente não pode mais cancelar a nota.' },
  { evento: 'desconhecimento', label: 'Desconhecer operação', descricao: 'Você não reconhece esta nota.' },
  { evento: 'nao_realizada', label: 'Operação não realizada', descricao: 'A compra existiu, mas não aconteceu (ex.: mercadoria recusada).' },
]

const SITUACAO: Record<DfeNota['situacao'], { label: string; cls: string }> = {
  autorizada: { label: 'Autorizada', cls: 'text-slate-600 dark:text-slate-300' },
  cancelada: { label: 'Cancelada pelo emitente', cls: 'text-red-600 dark:text-red-400 font-semibold' },
  denegada: { label: 'Denegada', cls: 'text-red-600 dark:text-red-400 font-semibold' },
}

function fmtCnpj(v: string | null): string {
  if (!v) return '—'
  const d = v.replace(/\D/g, '')
  if (d.length !== 14) return v
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`
}

function fmtBRL(v: number | null): string {
  if (v == null) return '—'
  return v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
}

function fmtData(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  return isNaN(d.getTime()) ? iso : d.toLocaleDateString('pt-BR')
}

function fmtHora(iso: string): string {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

/** Dias que faltam até `iso` (negativo = vencido). */
function diasAte(iso: string | null): number | null {
  if (!iso) return null
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000)
}

function erroApi(e: unknown, padrao: string): string {
  const ax = e as { response?: { data?: { error?: string } } }
  return ax.response?.data?.error || padrao
}

/** O que falta fazer na nota, para a coluna de manifestação. */
function prazoTexto(n: DfeNota): { texto: string; alerta: boolean } | null {
  if (n.situacao !== 'autorizada') return null
  const conclusiva = n.manifestacao && n.manifestacao !== '210210'
  if (conclusiva) return null
  const dias = diasAte(n.prazo_conclusiva)
  if (dias == null) return null
  if (dias < 0) return { texto: 'Prazo de manifestação vencido', alerta: true }
  return { texto: `Manifestar em até ${dias} dia(s)`, alerta: dias <= 10 }
}

export function DfePage() {
  const navigate = useNavigate()
  const [empresas, setEmpresas] = useState<EmpresaRow[]>([])
  const [empresaId, setEmpresaId] = useState('')
  const [sync, setSync] = useState<DfeSyncStatus | null>(null)
  const [notas, setNotas] = useState<DfeNota[]>([])
  const [filtro, setFiltro] = useState<Filtro>('nova')
  const [selecionadas, setSelecionadas] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(true)
  const [consultando, setConsultando] = useState(false)
  const [acaoId, setAcaoId] = useState<string | null>(null)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [falhas, setFalhas] = useState<string[]>([])
  /** Manifestação que pede justificativa (desconhecimento / não realizada). */
  const [justificar, setJustificar] = useState<{ ids: string[]; evento: DfeEventoManifestacao } | null>(null)
  const [justificativa, setJustificativa] = useState('')
  const [historico, setHistorico] = useState<{ nota: DfeNota; itens: DfeManifestacaoHistorico[] } | null>(null)

  useEffect(() => {
    api.get('/tenant/info/empresas')
      .then(r => {
        const list = (r.data.empresas ?? []) as EmpresaRow[]
        setEmpresas(list)
        if (list.length > 0) setEmpresaId(list[0].id)
        else setLoading(false)
      })
      .catch(() => { setError('Não foi possível carregar as empresas.'); setLoading(false) })
  }, [])

  const carregar = useCallback(async (eid: string, f: Filtro) => {
    setLoading(true)
    setError('')
    try {
      const [s, n] = await Promise.all([dfeStatus(eid), dfeListarNotas(eid, f === 'todas' ? undefined : f)])
      setSync(s)
      setNotas(n)
      setSelecionadas(new Set())
    } catch (e) {
      setError(erroApi(e, 'Erro ao carregar as notas recebidas.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (empresaId) void carregar(empresaId, filtro)
  }, [empresaId, filtro, carregar])

  useEffect(() => {
    if (!menuId) return
    const fechar = () => setMenuId(null)
    window.addEventListener('click', fechar)
    return () => window.removeEventListener('click', fechar)
  }, [menuId])

  const bloqueadaAte = sync?.proxima_consulta_em && new Date(sync.proxima_consulta_em) > new Date() ? sync.proxima_consulta_em : null

  const handleConsultar = async () => {
    if (!empresaId) return
    setConsultando(true)
    setError('')
    setInfo('')
    setFalhas([])
    try {
      const r = await dfeConsultar(empresaId)
      setInfo(r.message)
    } catch (e) {
      setError(erroApi(e, 'Erro na consulta à Sefaz.'))
    } finally {
      setConsultando(false)
      await carregar(empresaId, filtro)
    }
  }

  const manifestar = async (ids: string[], evento: DfeEventoManifestacao, just?: string) => {
    setAcaoId(ids.length === 1 ? ids[0] : 'lote')
    setError('')
    setInfo('')
    setFalhas([])
    try {
      const r = await dfeManifestar(ids, evento, just)
      const recusas = r.resultados.filter(x => !x.ok)
      if (recusas.length === r.resultados.length) setError(r.message)
      else setInfo(r.message)
      if (ids.length > 1 && recusas.length) {
        const nomes = new Map(notas.map(n => [n.id, n.emitente_nome || n.chave_acesso]))
        setFalhas(recusas.map(x => `${nomes.get(x.id) ?? x.chave}: ${x.message}`))
      }
      await carregar(empresaId, filtro)
    } catch (e) {
      setError(erroApi(e, 'Erro ao registrar a manifestação.'))
    } finally {
      setAcaoId(null)
    }
  }

  const pedirManifestacao = (ids: string[], evento: DfeEventoManifestacao) => {
    setMenuId(null)
    if (evento === 'desconhecimento' || evento === 'nao_realizada') {
      setJustificativa('')
      setJustificar({ ids, evento })
    } else {
      void manifestar(ids, evento)
    }
  }

  const confirmarJustificativa = async () => {
    if (!justificar) return
    const j = justificativa.trim()
    setJustificar(null)
    await manifestar(justificar.ids, justificar.evento, j || undefined)
  }

  const handleBaixarCompleto = async (n: DfeNota) => {
    setAcaoId(n.id)
    setError('')
    try {
      const r = await dfeBaixarXmlCompleto(n.id)
      if (r.baixado) setInfo(r.message)
      else setError(r.message)
      await carregar(empresaId, filtro)
    } catch (e) {
      setError(erroApi(e, 'Erro ao buscar o XML completo.'))
    } finally {
      setAcaoId(null)
    }
  }

  const handleIgnorar = async (n: DfeNota) => {
    setAcaoId(n.id)
    try {
      await dfeNotaStatus(n.id, n.status === 'ignorada' ? 'nova' : 'ignorada')
      await carregar(empresaId, filtro)
    } catch (e) {
      setError(erroApi(e, 'Erro ao atualizar a nota.'))
    } finally {
      setAcaoId(null)
    }
  }

  const abrirHistorico = async (n: DfeNota) => {
    try {
      const d = await dfeNotaDetalhe(n.id)
      setHistorico({ nota: d.nota, itens: d.manifestacoes })
    } catch (e) {
      setError(erroApi(e, 'Erro ao carregar o histórico.'))
    }
  }

  const selecionaveis = useMemo(() => notas.filter(n => n.situacao === 'autorizada' && n.status !== 'importada'), [notas])
  const todasMarcadas = selecionaveis.length > 0 && selecionaveis.every(n => selecionadas.has(n.id))
  const alternar = (id: string) => setSelecionadas(prev => {
    const s = new Set(prev)
    if (s.has(id)) s.delete(id)
    else s.add(id)
    return s
  })
  const semManifestacao = notas.filter(n => n.situacao === 'autorizada' && !n.manifestacao && n.status === 'nova')

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-800 dark:text-slate-100 font-display">Notas recebidas</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            NF-e emitidas contra o CNPJ da empresa, direto da Sefaz, com a manifestação do destinatário
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          {empresas.length > 1 && (
            <select
              value={empresaId}
              onChange={e => setEmpresaId(e.target.value)}
              className="h-9 pl-3 pr-9 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm text-slate-900 dark:text-slate-100 focus:outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
            >
              {empresas.map(e => (
                <option key={e.id} value={e.id}>{e.nome_fantasia || e.razao_social || e.cnpj}</option>
              ))}
            </select>
          )}
          <div className="flex flex-col items-end">
            <Button variant="primary" onClick={handleConsultar} loading={consultando} disabled={!empresaId || Boolean(bloqueadaAte)}>
              Buscar notas na Sefaz
            </Button>
            {bloqueadaAte && (
              <span className="text-[11px] text-slate-400 mt-1">A Sefaz libera a próxima busca às {fmtHora(bloqueadaAte)}</span>
            )}
          </div>
        </div>
      </div>

      {info && <Alert type="success" message={info} onClose={() => setInfo('')} />}
      {error && <Alert type="error" message={error} onClose={() => setError('')} />}
      {falhas.length > 0 && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-xs text-amber-800 dark:text-amber-300 space-y-1">
          {falhas.map(f => <p key={f}>{f}</p>)}
        </div>
      )}

      {sync?.ultimo_status === 'erro' && sync.ultimo_erro && (
        <div className="rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 px-4 py-3 text-xs text-amber-800 dark:text-amber-300">
          <strong>Última busca:</strong> {sync.ultimo_erro}
          {sync.ultimo_erro.includes('mTLS') && (
            <>
              {' '}Configure a ponte em{' '}
              <Link to="/configuracoes/conexoes" className="underline font-medium">Configurações → Conexões</Link>{' '}
              com o nome <code className="font-mono bg-amber-100 dark:bg-amber-900/50 px-1 rounded">sefaz-dfe</code>.
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-slate-200 dark:border-slate-800 p-0.5 bg-white dark:bg-slate-900">
          {FILTROS.map(f => (
            <button
              key={f.id}
              onClick={() => setFiltro(f.id)}
              className={`px-3 py-1.5 text-sm rounded-md transition-colors ${filtro === f.id ? 'bg-brand-600 text-white font-semibold' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'}`}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-xs text-slate-400">
          {sync?.ultima_consulta_em && <span>Última busca: {fmtData(sync.ultima_consulta_em)} às {fmtHora(sync.ultima_consulta_em)}</span>}
        </div>
      </div>

      {selecionadas.size > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand-200 dark:border-brand-900 bg-brand-50/60 dark:bg-brand-950/30 px-4 py-2.5">
          <span className="text-sm font-medium text-slate-700 dark:text-slate-200 mr-2">{selecionadas.size} selecionada(s)</span>
          <Button size="sm" variant="secondary" loading={acaoId === 'lote'} onClick={() => pedirManifestacao([...selecionadas], 'ciencia')}>Dar ciência</Button>
          <Button size="sm" variant="secondary" loading={acaoId === 'lote'} onClick={() => pedirManifestacao([...selecionadas], 'confirmacao')}>Confirmar operação</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelecionadas(new Set())}>Limpar</Button>
        </div>
      ) : semManifestacao.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/30 px-4 py-2.5 text-sm text-sky-800 dark:text-sky-300">
          <span>{semManifestacao.length} nota(s) sem manifestação. A Sefaz só libera o XML completo depois da ciência ou da confirmação.</span>
          <Button size="sm" variant="secondary" loading={acaoId === 'lote'} onClick={() => pedirManifestacao(semManifestacao.map(n => n.id), 'ciencia')}>
            Dar ciência a todas
          </Button>
        </div>
      )}

      {loading ? (
        <LoadingSpinner fullScreen text="Carregando notas..." />
      ) : notas.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Nenhuma nota aqui</p>
          <p className="text-xs text-slate-400 dark:text-slate-500 mt-1">
            Clique em "Buscar notas na Sefaz" para trazer as NF-e emitidas contra o CNPJ da empresa.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 960 }}>
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  <th className="px-3 py-3 w-8">
                    <input
                      type="checkbox"
                      aria-label="Selecionar todas"
                      checked={todasMarcadas}
                      disabled={selecionaveis.length === 0}
                      onChange={() => setSelecionadas(todasMarcadas ? new Set() : new Set(selecionaveis.map(n => n.id)))}
                    />
                  </th>
                  {['Emitente', 'Emissão', 'Valor', 'Situação', 'Manifestação', 'XML', 'Ações'].map(h => (
                    <th key={h} className="px-3 py-3 text-left text-xs font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                {notas.map(n => {
                  const man = n.manifestacao ? MANIFESTACAO[n.manifestacao] : null
                  const prazo = prazoTexto(n)
                  const podeEntrada = n.tem_xml_completo && n.status === 'nova' && n.situacao === 'autorizada'
                  return (
                    <tr key={n.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors ${n.status === 'ignorada' ? 'opacity-60' : ''}`}>
                      <td className="px-3 py-3">
                        <input
                          type="checkbox"
                          aria-label={`Selecionar ${n.emitente_nome ?? n.chave_acesso}`}
                          checked={selecionadas.has(n.id)}
                          disabled={!selecionaveis.includes(n)}
                          onChange={() => alternar(n.id)}
                        />
                      </td>
                      <td className="px-3 py-3 max-w-[260px]">
                        <p className="text-slate-700 dark:text-slate-200 truncate" title={n.emitente_nome ?? ''}>{n.emitente_nome ?? '—'}</p>
                        <p className="text-[11px] text-slate-400 font-mono">{fmtCnpj(n.emitente_cnpj)}</p>
                      </td>
                      <td className="px-3 py-3 text-slate-500 dark:text-slate-400 whitespace-nowrap">{fmtData(n.dh_emissao)}</td>
                      <td className="px-3 py-3 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">{fmtBRL(n.valor_total)}</td>
                      <td className={`px-3 py-3 whitespace-nowrap text-xs ${SITUACAO[n.situacao].cls}`}>
                        {SITUACAO[n.situacao].label}
                        {n.status === 'importada' && <span className="block text-emerald-600 dark:text-emerald-400 font-medium">Importada</span>}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        {man ? (
                          <button onClick={() => void abrirHistorico(n)} className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-semibold ${man.cls}`} title="Ver histórico">
                            {man.label}
                          </button>
                        ) : (
                          <span className="text-xs text-slate-400">Sem manifestação</span>
                        )}
                        {prazo && <span className={`block text-[11px] mt-0.5 ${prazo.alerta ? 'text-amber-600 dark:text-amber-400' : 'text-slate-400'}`}>{prazo.texto}</span>}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs">
                        {n.tem_xml_completo ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">Completo</span>
                        ) : (
                          <span className="text-slate-400">Só resumo</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1">
                          {podeEntrada && (
                            <Button size="sm" variant="primary" onClick={() => navigate(`/entrada/nf-e/nova?dfe=${n.id}&empresaId=${empresaId}`)}>
                              Dar entrada
                            </Button>
                          )}
                          {n.status === 'importada' && n.nf_entrada_id && (
                            <Link to={`/entrada/notas/${n.nf_entrada_id}`} className="text-xs font-medium text-brand-600 dark:text-brand-400 hover:underline px-2">
                              Ver entrada
                            </Link>
                          )}
                          {!n.tem_xml_completo && n.manifestacao && n.manifestacao !== '210220' && (
                            <Button size="sm" variant="secondary" loading={acaoId === n.id} onClick={() => void handleBaixarCompleto(n)}>
                              Baixar XML completo
                            </Button>
                          )}
                          <div className="relative">
                            <button
                              onClick={(e) => { e.stopPropagation(); setMenuId(menuId === n.id ? null : n.id) }}
                              disabled={acaoId === n.id}
                              className="h-7 px-2 flex items-center gap-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                              aria-haspopup="menu"
                            >
                              Manifestar
                              <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /></svg>
                            </button>
                            {menuId === n.id && (
                              <div role="menu" onClick={(e) => e.stopPropagation()} className="absolute right-0 z-20 mt-1 w-72 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg py-1">
                                {ACOES.map(a => (
                                  <button
                                    key={a.evento}
                                    role="menuitem"
                                    onClick={() => pedirManifestacao([n.id], a.evento)}
                                    className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-800"
                                  >
                                    <span className="block text-sm text-slate-700 dark:text-slate-200">{a.label}</span>
                                    <span className="block text-[11px] text-slate-400">{a.descricao}</span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                          <button
                            onClick={() => void dfeBaixarXmlNota(n.id)}
                            className="w-7 h-7 flex items-center justify-center rounded-lg text-slate-400 hover:text-brand-600 hover:bg-brand-50 dark:hover:text-brand-400 dark:hover:bg-brand-950 transition-colors"
                            title={n.tem_xml_completo ? 'Baixar XML' : 'Baixar resumo (XML)'}
                          >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                              <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                            </svg>
                          </button>
                          {n.status !== 'importada' && (
                            <button
                              onClick={() => void handleIgnorar(n)}
                              disabled={acaoId === n.id}
                              className="h-7 px-2 rounded-lg text-xs text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {n.status === 'ignorada' ? 'Reativar' : 'Ignorar'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800 p-5 text-sm text-slate-600 dark:text-slate-400 space-y-2">
        <h3 className="font-semibold text-slate-700 dark:text-slate-200">Como funciona</h3>
        <p>
          A busca usa o serviço gratuito de <strong>Distribuição DF-e</strong> da Sefaz. Primeiro chega só o <strong>resumo</strong> da
          nota. O <strong>XML completo</strong>, que permite dar entrada no estoque e no contas a pagar, é liberado depois da
          manifestação. Quando não há documentos novos, a Sefaz pede 1 hora até a próxima busca.
        </p>
        <p>
          <strong>Ciência</strong>: até 10 dias da autorização; só libera o XML. <strong>Confirmação</strong>, <strong>desconhecimento</strong>{' '}
          ou <strong>operação não realizada</strong>: até 90 dias da autorização. Cada uma pode ser registrada até 2 vezes por nota, e vale a última.
        </p>
      </div>

      <Modal
        isOpen={Boolean(justificar)}
        onClose={() => setJustificar(null)}
        title={justificar?.evento === 'nao_realizada' ? 'Operação não realizada' : 'Desconhecer operação'}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setJustificar(null)}>Voltar</Button>
            <Button
              variant="primary"
              onClick={() => void confirmarJustificativa()}
              disabled={justificar?.evento === 'nao_realizada' ? justificativa.trim().length < 15 : justificativa.trim().length > 0 && justificativa.trim().length < 15}
            >
              Registrar na Sefaz
            </Button>
          </div>
        }
      >
        <div className="space-y-2 text-sm">
          <p className="text-slate-600 dark:text-slate-300">
            {justificar?.evento === 'nao_realizada'
              ? 'Explique por que a operação não aconteceu (ex.: mercadoria recusada na entrega). Obrigatório, de 15 a 255 caracteres.'
              : 'Se quiser, explique por que não reconhece a nota (de 15 a 255 caracteres).'}
          </p>
          <textarea
            value={justificativa}
            onChange={e => setJustificativa(e.target.value)}
            maxLength={255}
            rows={3}
            aria-label="Justificativa"
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm"
          />
          <p className="text-[11px] text-slate-400 text-right">{justificativa.trim().length}/255</p>
        </div>
      </Modal>

      <Modal isOpen={Boolean(historico)} onClose={() => setHistorico(null)} title="Manifestações da nota" size="lg">
        {historico && (
          <div className="space-y-3 text-sm">
            <p className="text-xs text-slate-500 font-mono break-all">{historico.nota.chave_acesso}</p>
            {historico.itens.length === 0 ? (
              <p className="text-slate-500">Manifestação registrada fora do sistema (vista na Sefaz).</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                {historico.itens.map(m => (
                  <li key={m.id} className="py-2">
                    <p className="font-medium text-slate-700 dark:text-slate-200">
                      {MANIFESTACAO[m.tipo_evento]?.label ?? m.tipo_evento} <span className="text-xs text-slate-400">(sequência {m.sequencia})</span>
                    </p>
                    <p className={`text-xs ${m.registrada ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {m.registrada ? `Registrada${m.protocolo ? ` · protocolo ${m.protocolo}` : ''}` : `Recusada: ${m.cstat} — ${m.xmotivo}`}
                    </p>
                    {m.justificativa && <p className="text-xs text-slate-500">Justificativa: {m.justificativa}</p>}
                    <p className="text-[11px] text-slate-400">{fmtData(m.data_registro ?? m.created_at)} às {fmtHora(m.data_registro ?? m.created_at)}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </Modal>
    </div>
  )
}

export default DfePage
