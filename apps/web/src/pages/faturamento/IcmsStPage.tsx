import { useCallback, useEffect, useMemo, useState } from 'react'
import api from '../../services/api'
import Button from '../../components/common/Button'
import Alert from '../../components/common/Alert'
import LoadingSpinner from '../../components/common/LoadingSpinner'
import Modal from '../../components/common/Modal'
import {
  icmsStService,
  type IeSubstituto,
  type RegraIcmsSt,
  type RegraIcmsStPayload,
} from '../../services/faturamentoService'

interface EmpresaRow { id: string; razao_social?: string; nome_fantasia?: string; cnpj?: string; uf?: string | null }

const UFS = [
  'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR',
  'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO',
]
const SUL_SUDESTE_SEM_ES = new Set(['SP', 'RJ', 'MG', 'PR', 'SC', 'RS'])

/** Mesma regra da API (Res. SF 22/1989), para a prévia com produto nacional. */
function aliquotaInterestadual(origem: string, destino: string): number {
  return SUL_SUDESTE_SEM_ES.has(origem) && !SUL_SUDESTE_SEM_ES.has(destino) ? 7 : 12
}

type Form = {
  ufDestino: string
  ncm: string
  cest: string
  descricao: string
  mva: string
  aliquotaInterna: string
  reducaoBase: string
  fcp: string
  aliquotaPropria: string
  ativo: boolean
}

const vazio = (uf: string): Form => ({
  ufDestino: uf, ncm: '', cest: '', descricao: '', mva: '', aliquotaInterna: '', reducaoBase: '', fcp: '', aliquotaPropria: '', ativo: true,
})

const paraTexto = (n: number | null) => (n == null ? '' : String(n).replace('.', ','))

function numero(s: string): number | null {
  // percentual: vírgula ou ponto como separador decimal (não há milhar)
  const t = s.trim().replace(',', '.')
  if (!t) return null
  const n = Number(t)
  return Number.isFinite(n) ? n : NaN
}

const pct = (n: number | null) => (n == null ? '—' : `${n.toLocaleString('pt-BR', { maximumFractionDigits: 4 })}%`)
const brl = (n: number) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function fmtNcm(v: string): string {
  const d = v.replace(/\D/g, '')
  if (d.length <= 4) return d
  if (d.length <= 6) return `${d.slice(0, 4)}.${d.slice(4)}`
  return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`
}

function fmtCest(v: string | null): string {
  const d = (v ?? '').replace(/\D/g, '')
  return d.length === 7 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5)}` : d || '—'
}

function erroApi(e: unknown, padrao: string): string {
  const ax = e as { response?: { data?: { error?: string } } }
  const err = ax.response?.data?.error
  return typeof err === 'string' && err ? err : padrao
}

export function IcmsStPage() {
  const [empresas, setEmpresas] = useState<EmpresaRow[]>([])
  const [empresaId, setEmpresaId] = useState('')
  const [regras, setRegras] = useState<RegraIcmsSt[]>([])
  const [ies, setIes] = useState<IeSubstituto[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  const [editando, setEditando] = useState<{ id: string | null; form: Form } | null>(null)
  const [erroForm, setErroForm] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [excluir, setExcluir] = useState<RegraIcmsSt | null>(null)
  const [novaIe, setNovaIe] = useState<{ uf: string; ie: string }>({ uf: '', ie: '' })
  const [salvandoIe, setSalvandoIe] = useState(false)

  const empresa = empresas.find((e) => e.id === empresaId)
  const ufEmpresa = (empresa?.uf ?? 'SP').toUpperCase()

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
      const r = await icmsStService.listar(id)
      setRegras(r.regras)
      setIes(r.ies)
    } catch (e) {
      setError(erroApi(e, 'Não foi possível carregar as regras de ST.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (empresaId) void carregar(empresaId)
  }, [empresaId, carregar])

  const abrirNova = () => { setErroForm(''); setEditando({ id: null, form: vazio(ufEmpresa) }) }
  const abrirEdicao = (r: RegraIcmsSt) => {
    setErroForm('')
    setEditando({
      id: r.id,
      form: {
        ufDestino: r.ufDestino, ncm: r.ncm, cest: r.cest ?? '', descricao: r.descricao ?? '', mva: paraTexto(r.mva),
        aliquotaInterna: paraTexto(r.aliquotaInterna), reducaoBase: paraTexto(r.reducaoBase), fcp: paraTexto(r.fcp),
        aliquotaPropria: paraTexto(r.aliquotaPropria), ativo: r.ativo,
      },
    })
  }
  const setCampo = <K extends keyof Form>(k: K, v: Form[K]) => setEditando((e) => (e ? { ...e, form: { ...e.form, [k]: v } } : e))

  const prevista = useMemo(() => {
    if (!editando) return null
    const f = editando.form
    const mva = numero(f.mva) ?? 0
    const interna = numero(f.aliquotaInterna)
    if (interna == null || Number.isNaN(interna) || Number.isNaN(mva)) return null
    const red = numero(f.reducaoBase) ?? 0
    const fcp = numero(f.fcp) ?? 0
    const mesmaUf = f.ufDestino === ufEmpresa
    const propriaInf = numero(f.aliquotaPropria)
    const propria = propriaInf != null && !Number.isNaN(propriaInf) ? propriaInf : mesmaUf ? interna : aliquotaInterestadual(ufEmpresa, f.ufDestino)
    const base = Math.round(100 * (1 + mva / 100) * (1 - red / 100) * 100) / 100
    const st = Math.max(0, Math.round((base * interna / 100 - propria) * 100) / 100)
    const vFcp = Math.round(base * fcp) / 100
    return { base, st, fcp: vFcp, propria, mesmaUf }
  }, [editando, ufEmpresa])

  async function salvar() {
    if (!editando || !empresaId) return
    const f = editando.form
    const nums = { mva: numero(f.mva) ?? 0, aliquotaInterna: numero(f.aliquotaInterna), reducaoBase: numero(f.reducaoBase), fcp: numero(f.fcp), aliquotaPropria: numero(f.aliquotaPropria) }
    if (Object.values(nums).some((v) => typeof v === 'number' && Number.isNaN(v))) {
      setErroForm('Use só números nos percentuais (ex.: 40 ou 40,5).')
      return
    }
    if (nums.aliquotaInterna == null) {
      setErroForm('Informe a alíquota interna do ICMS na UF de destino.')
      return
    }
    const payload: RegraIcmsStPayload = {
      empresaId, ufDestino: f.ufDestino, ncm: f.ncm, cest: f.cest.trim() || null, descricao: f.descricao.trim() || null,
      mva: nums.mva, aliquotaInterna: nums.aliquotaInterna, reducaoBase: nums.reducaoBase, fcp: nums.fcp, aliquotaPropria: nums.aliquotaPropria,
      ativo: f.ativo,
    }
    setSalvando(true)
    setErroForm('')
    try {
      if (editando.id) await icmsStService.atualizar(editando.id, payload)
      else await icmsStService.criar(payload)
      setEditando(null)
      setInfo(editando.id ? 'Regra atualizada.' : 'Regra cadastrada.')
      await carregar(empresaId)
    } catch (e) {
      setErroForm(erroApi(e, 'Não foi possível salvar a regra.'))
    } finally {
      setSalvando(false)
    }
  }

  async function confirmarExclusao() {
    if (!excluir) return
    try {
      await icmsStService.excluir(excluir.id)
      setInfo('Regra excluída.')
      setExcluir(null)
      await carregar(empresaId)
    } catch (e) {
      setError(erroApi(e, 'Não foi possível excluir a regra.'))
      setExcluir(null)
    }
  }

  async function gravarIe(uf: string, ie: string | null) {
    setSalvandoIe(true)
    try {
      setIes(await icmsStService.salvarIeSt(empresaId, uf, ie))
      setNovaIe({ uf: '', ie: '' })
      setInfo(ie ? `IE de substituto em ${uf} gravada.` : `IE de substituto em ${uf} removida.`)
    } catch (e) {
      setError(erroApi(e, 'Não foi possível gravar a inscrição.'))
    } finally {
      setSalvandoIe(false)
    }
  }

  const ufsSemIe = UFS.filter((u) => u !== ufEmpresa && !ies.some((i) => i.uf === u))

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="titulo-pagina">Substituição tributária (ICMS-ST)</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-0.5">
            Regras para os produtos com CSOSN 201, 202 ou 203: a ST é calculada ao gerar o XML da NF-e
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 sm:items-center">
          {empresas.length > 1 && (
            <select value={empresaId} onChange={(e) => setEmpresaId(e.target.value)} className="input w-auto pl-3 pr-9">
              {empresas.map((e) => (
                <option key={e.id} value={e.id}>{e.nome_fantasia || e.razao_social || e.cnpj}</option>
              ))}
            </select>
          )}
          <Button variant="primary" onClick={abrirNova} disabled={!empresaId}>Nova regra</Button>
        </div>
      </div>

      {info && <Alert type="success" message={info} onClose={() => setInfo('')} />}
      {error && <Alert type="error" message={error} onClose={() => setError('')} />}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-1.5">
        <p>
          <strong>Cálculo:</strong> base = valor do item × (1 + MVA) × (1 − redução); ST = base × alíquota interna do destino − ICMS próprio.
          O ICMS próprio usa a alíquota interna na venda dentro do estado e a interestadual (4%, 7% ou 12%) na venda para outra UF.
          O Simples usa a MVA original, sem MVA ajustada (Conv. ICMS 142/18).
        </p>
        <p>
          <strong>Quando não há ST:</strong> venda a consumidor final e venda para UF sem regra saem com o CSOSN sem ST (101, 102 ou 103).
          Na venda dentro do estado sem regra, a nota não é gerada até você cadastrar a regra. O produto com ST precisa do CEST.
        </p>
      </div>

      {loading ? (
        <LoadingSpinner text="Carregando regras..." />
      ) : regras.length === 0 ? (
        <div className="text-center py-14 bg-white dark:bg-slate-900 rounded-xl border border-dashed border-slate-300 dark:border-slate-700">
          <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Nenhuma regra de ST</p>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Cadastre a MVA e a alíquota interna de cada NCM com ST, por UF de destino. Os valores vêm da legislação do estado
            (ou do convênio/protocolo); confirme com o seu contador.
          </p>
        </div>
      ) : (
        <div className="card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm" style={{ minWidth: 900 }}>
              <thead className="bg-slate-50 dark:bg-slate-800/60">
                <tr>
                  {['UF', 'NCM', 'CEST', 'Descrição', 'MVA', 'Alíq. interna', 'Redução', 'FCP-ST', 'ICMS próprio', ''].map((h) => (
                    <th key={h} className="px-3 py-3 text-left text-xs font-medium text-slate-500 dark:text-slate-400">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50 dark:divide-slate-800">
                {regras.map((r) => (
                  <tr key={r.id} className={`hover:bg-slate-50 dark:hover:bg-slate-800/50 ${r.ativo ? '' : 'opacity-50'}`}>
                    <td className="px-3 py-2.5 font-semibold">
                      {r.ufDestino}
                      {r.ufDestino === ufEmpresa && <span className="ml-1 text-[11px] font-normal text-slate-400">interna</span>}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{fmtNcm(r.ncm)}{r.ncm.length < 8 && <span className="text-slate-400">…</span>}</td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-500">{fmtCest(r.cest)}</td>
                    <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300 max-w-[220px] truncate">
                      {r.descricao || '—'}
                      {!r.ativo && <span className="ml-2 text-xs text-slate-400">(inativa)</span>}
                    </td>
                    <td className="px-3 py-2.5 tabular-nums">{pct(r.mva)}</td>
                    <td className="px-3 py-2.5 tabular-nums">{pct(r.aliquotaInterna)}</td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-500">{pct(r.reducaoBase)}</td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-500">{pct(r.fcp)}</td>
                    <td className="px-3 py-2.5 tabular-nums text-slate-500">{r.aliquotaPropria == null ? 'automático' : pct(r.aliquotaPropria)}</td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap">
                      <Button size="sm" variant="ghost" onClick={() => abrirEdicao(r)}>Editar</Button>
                      <Button size="sm" variant="ghost" onClick={() => setExcluir(r)}>Excluir</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card p-4 space-y-3">
        <div>
          <h2 className="titulo-bloco">Inscrição de substituto tributário (IE-ST)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Com IE de substituto na UF de destino, ela vai na nota e a ST é recolhida na apuração daquela UF. Sem ela, a ST da venda
            interestadual é paga por GNRE antes da saída da mercadoria.
          </p>
        </div>
        {ies.length > 0 && (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            {ies.map((i) => (
              <li key={i.uf} className="flex items-center justify-between py-2">
                <span><strong className="mr-2">{i.uf}</strong><span className="tabular-nums">{i.inscricaoEstadual}</span></span>
                <Button size="sm" variant="ghost" loading={salvandoIe} onClick={() => void gravarIe(i.uf, null)}>Remover</Button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <label className="block text-xs text-slate-500 mb-1">UF</label>
            <select value={novaIe.uf} onChange={(e) => setNovaIe((n) => ({ ...n, uf: e.target.value }))} className="input w-24 pl-3 pr-8">
              <option value="">—</option>
              {ufsSemIe.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">Inscrição estadual de substituto</label>
            <input value={novaIe.ie} onChange={(e) => setNovaIe((n) => ({ ...n, ie: e.target.value }))} className="input w-56 tabular-nums" placeholder="Só números" />
          </div>
          <Button variant="secondary" loading={salvandoIe} disabled={!novaIe.uf || !novaIe.ie.trim() || !empresaId} onClick={() => void gravarIe(novaIe.uf, novaIe.ie)}>
            Adicionar
          </Button>
        </div>
      </div>

      <Modal
        isOpen={Boolean(editando)}
        onClose={() => setEditando(null)}
        title={editando?.id ? 'Editar regra de ST' : 'Nova regra de ST'}
        size="lg"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditando(null)}>Cancelar</Button>
            <Button variant="primary" loading={salvando} onClick={() => void salvar()}>Salvar</Button>
          </div>
        }
      >
        {editando && (
          <div className="space-y-4 text-sm">
            {erroForm && <Alert type="error" message={erroForm} onClose={() => setErroForm('')} />}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="block text-xs text-slate-500 mb-1">UF de destino</span>
                <select value={editando.form.ufDestino} onChange={(e) => setCampo('ufDestino', e.target.value)} className="input pl-3 pr-8">
                  {UFS.map((u) => <option key={u} value={u}>{u}{u === ufEmpresa ? ' (venda interna)' : ''}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs text-slate-500 mb-1">NCM (ou o início dele)</span>
                <input value={editando.form.ncm} onChange={(e) => setCampo('ncm', e.target.value)} className="input tabular-nums" placeholder="Ex.: 3305 ou 3305.10.00" />
              </label>
              <label className="block">
                <span className="block text-xs text-slate-500 mb-1">CEST (opcional)</span>
                <input value={editando.form.cest} onChange={(e) => setCampo('cest', e.target.value)} className="input tabular-nums" placeholder="Só produtos com este CEST" />
              </label>
            </div>
            <label className="block">
              <span className="block text-xs text-slate-500 mb-1">Descrição</span>
              <input value={editando.form.descricao} onChange={(e) => setCampo('descricao', e.target.value)} className="input" placeholder="Ex.: Produtos de higiene pessoal — Portaria CAT" />
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              {([
                ['mva', 'MVA %'],
                ['aliquotaInterna', 'Alíq. interna destino %'],
                ['reducaoBase', 'Redução da base %'],
                ['fcp', 'FCP-ST %'],
                ['aliquotaPropria', 'Alíq. ICMS próprio %'],
              ] as const).map(([k, rotulo]) => (
                <label key={k} className="block">
                  <span className="block text-xs text-slate-500 mb-1">{rotulo}</span>
                  <input
                    value={editando.form[k]}
                    onChange={(e) => setCampo(k, e.target.value)}
                    className="input tabular-nums"
                    inputMode="decimal"
                    placeholder={k === 'aliquotaPropria' ? 'automático' : k === 'reducaoBase' || k === 'fcp' ? 'opcional' : ''}
                  />
                </label>
              ))}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Alíquota interna sem o FCP. ICMS próprio vazio: usa a alíquota interna na venda dentro do estado e a interestadual na venda para outra UF.
            </p>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={editando.form.ativo} onChange={(e) => setCampo('ativo', e.target.checked)} />
              Regra ativa
            </label>
            {prevista && (
              <div className="rounded-lg bg-brand-50/70 dark:bg-brand-950/30 border border-brand-100 dark:border-brand-900 px-3 py-2 text-xs text-brand-800 dark:text-brand-300">
                Exemplo, item de R$ 100,00 {prevista.mesmaUf ? 'dentro do estado' : `para ${editando.form.ufDestino} (produto nacional)`}: base da ST {brl(prevista.base)},
                ICMS próprio deduzido {brl(prevista.propria)} ({pct(prevista.propria)}), ICMS-ST {brl(prevista.st)}
                {prevista.fcp > 0 ? `, FCP-ST ${brl(prevista.fcp)}` : ''}.
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        isOpen={Boolean(excluir)}
        onClose={() => setExcluir(null)}
        title="Excluir regra"
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setExcluir(null)}>Voltar</Button>
            <Button variant="danger" onClick={() => void confirmarExclusao()}>Excluir</Button>
          </div>
        }
      >
        {excluir && (
          <p className="text-sm text-slate-600 dark:text-slate-300">
            Excluir a regra do NCM {fmtNcm(excluir.ncm)} em {excluir.ufDestino}? Notas já geradas não mudam; as próximas com esse
            NCM {excluir.ufDestino === ufEmpresa ? 'não serão geradas até haver outra regra' : 'para essa UF sairão sem ST'}.
            Para suspender sem apagar, edite e desmarque “Regra ativa”.
          </p>
        )}
      </Modal>
    </div>
  )
}
