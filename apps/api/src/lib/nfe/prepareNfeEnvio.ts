import type { Env } from '../../index'
import { montarChaveAcesso, randomCnf8 } from './chaveAcesso'
import { cUfFromSigla } from './ufIbge'
import {
  consolidarValoresItens,
  montarNfeXml,
  type BuildNfeXmlInput,
  type DestinatarioXml,
  type EmitenteXml,
  type ItemXml,
  type IdeXml,
} from './buildNfeXml'
import { formatDhEmiSp } from './formatDhEmi'
import { onlyDigits } from './xmlEscape'
import { decryptA1Bundle } from '../certBlob'
import { signNfeXmlWithA1 } from './signNfeXml'
import { validateNfeBeforeXml } from './validateNfeBeforeXml'
import {
  formatNfeXmlValidationErrors,
  validateNfeXmlDocumento,
} from './validateNfeXmlDocumento'
import { errosRegrasDevolucao } from './devolucao'
import {
  ajustarCfop,
  naturezaOperacaoParaDestino,
  resolveIdDest,
  rotuloIdDest,
  type IdDest,
  idDestComPresenca, indIntermedPara, resolverIndFinal, resolverIndPres } from './operacaoDestino'
import { normalizarCnpj, tipoDocumento } from '../documento'
import { responsavelTecnico } from './respTec'
import { COLUNAS_PADRAO_PRODUTO, crtUsaCsosn, mesclarPadroesNoItem, tributosDaLinha } from './tributosItem'
import { CSOSN_COM_ST, resolverIcmsSt } from '../fiscal/motor/icmsSt'
import { ieStDaUf, regrasAtivasDaUf } from '../fiscal/icmsStRegras'
import { ehSvc, nomeServidor, tpEmisDaChave, tpEmisSvc, type TpEmis } from './contingencia'

export type PrepareNfeResult = {
  chaveAcesso: string
  xmlPath: string
  xmlBytes: Uint8Array
  devMode: boolean
  /** true quando o XML foi assinado com o A1 do tenant (empresa ou filial). */
  signed: boolean
  message: string
}

function num(v: unknown, d = 0): number {
  if (v == null) return d
  const n = Number(v)
  return Number.isFinite(n) ? n : d
}

function str(v: unknown): string {
  return v == null ? '' : String(v)
}

/** Colunas do item com o resultado do cálculo da ST do Simples. */
const COLUNAS_ST_ITEM = [
  'icms_st_modalidade_bc', 'icms_st_mva', 'icms_st_reducao_base', 'icms_st_base_calculo', 'icms_st_aliquota', 'icms_st_valor',
  'icms_st_fcp_aliquota', 'icms_st_fcp_valor', 'icms_st_propria_valor', 'icms_st_regra_id',
] as const

/**
 * Carrega nota + empresa (+ dest/itens), gera chave e XML.
 * Com certificado A1 (R2 + CERT_BLOB_SECRET), assina com XML-DSig (RSA-SHA1).
 * Grava XML no R2. Atualiza D1 (chave, xml_path, data_emissao, campos de transmissão).
 *
 * `devMode`: quando true, permite XML sem certificado; com A1 configurado, assina igual.
 * Fora do modo dev, exige A1 da empresa ou da filial da nota.
 */
export async function prepareNfeEnvio(
  env: Env,
  tenantId: string,
  notaId: string,
  options: { devMode: boolean; force?: boolean },
): Promise<PrepareNfeResult> {
  const db = env.DB_SHARED

  const nota = await db
    .prepare(
      `SELECT * FROM notas_fiscais WHERE id = ? AND tenant_id = ? AND tipo = 'nfe'`,
    )
    .bind(notaId, tenantId)
    .first<Record<string, unknown>>()

  if (!nota) {
    throw new Error('Nota NF-e não encontrada.')
  }

  if (str(nota.status) === 'cancelada') {
    throw new Error('Nota cancelada.')
  }

  if (str(nota.status) === 'emitida') {
    throw new Error(
      'Nota já faturada no ERP (estoque/financeiro). Não é possível gerar ou regerar o XML.',
    )
  }

  if (str(nota.protocolo_autorizacao)) {
    throw new Error('Nota já autorizada pela SEFAZ. Não é possível regerar o XML.')
  }

  if (str(nota.status) === 'autorizada') {
    throw new Error('Nota já autorizada pela SEFAZ. Não é possível regerar o XML.')
  }

  if (str(nota.chave_acesso) && str(nota.xml_path) && !options.force) {
    throw new Error('Nota já possui XML e chave. Use force para regerar.')
  }

  let empresaId = str(nota.empresa_id)
  if (!empresaId) {
    const fallback = await db
      .prepare(`SELECT id FROM empresas WHERE tenant_id = ? ORDER BY created_at LIMIT 1`)
      .bind(tenantId)
      .first<{ id: string }>()
    if (!fallback?.id) {
      throw new Error('Nota sem empresa. Cadastre uma empresa em Configurações ou use o assistente de NF-e.')
    }
    empresaId = fallback.id
    await db
      .prepare(`UPDATE notas_fiscais SET empresa_id = ?, updated_at = ? WHERE id = ? AND tenant_id = ?`)
      .bind(empresaId, new Date().toISOString(), notaId, tenantId)
      .run()
  }

  const empresa = await db
    .prepare(`SELECT * FROM empresas WHERE id = ? AND tenant_id = ?`)
    .bind(empresaId, tenantId)
    .first<Record<string, unknown>>()

  if (!empresa) {
    throw new Error('Empresa não encontrada.')
  }

  const filialId = nota.filial_id ? str(nota.filial_id) : ''
  let filial: Record<string, unknown> | null = null
  if (filialId) {
    filial = await db
      .prepare(`SELECT * FROM filiais WHERE id = ? AND tenant_id = ?`)
      .bind(filialId, tenantId)
      .first<Record<string, unknown>>()
  }

  const destId = nota.destinatario_id ? str(nota.destinatario_id) : ''
  let pessoa: Record<string, unknown> | null = null
  if (destId) {
    pessoa = await db
      .prepare(`SELECT * FROM pessoas WHERE id = ? AND tenant_id = ?`)
      .bind(destId, tenantId)
      .first<Record<string, unknown>>()
  }

  const { results: itensRows } = await db
    .prepare(
      `SELECT ni.*, pr.codigo as produto_codigo, pr.cest as produto_cest,
              pr.gtin as produto_gtin, pr.gtin_tributavel as produto_gtin_tributavel,
              pr.unidade_tributavel as produto_unidade_tributavel, pr.fator_tributavel as produto_fator_tributavel,
              pr.peso_liquido as produto_peso_liquido, pr.peso_bruto as produto_peso_bruto, pr.c_benef as produto_c_benef,
              ${COLUNAS_PADRAO_PRODUTO.map((c) => `pr.${c} as produto_${c}`).join(', ')}
       FROM nota_fiscal_itens ni
       LEFT JOIN produtos pr ON pr.id = ni.produto_id
       WHERE ni.nota_fiscal_id = ? ORDER BY ni.created_at`,
    )
    .bind(notaId)
    .all()

  const itensList = ((itensRows ?? []) as Record<string, unknown>[]).map((ni) => mesclarPadroesNoItem(ni, empresa))
  if (itensList.length === 0) {
    throw new Error('Nota sem itens.')
  }

  const ufEmitente = str(filial?.uf) || str(empresa.uf)
  const ufDestinatario = pessoa ? str(pessoa.uf) : ''
  const codigoPaisDest = pessoa ? str(pessoa.codigo_pais) || '1058' : '1058'
  const idDestUf: IdDest = resolveIdDest({
    ufEmitente,
    ufDestinatario,
    codigoPaisDestinatario: codigoPaisDest,
  })
  const indIeDestinatario = pessoa ? str(pessoa.ind_ie_dest) || '9' : '9'
  const indFinal = resolverIndFinal(nota.ind_final, indIeDestinatario)
  const indPres = resolverIndPres(nota.ind_pres, idDestUf)
  const idDest: IdDest = idDestComPresenca(idDestUf, indPres, indFinal, indIeDestinatario)
  // Devolução (finNFe 4): tpNF da nota (0 entrada na devolução de venda), natureza como gravada.
  const finalidade = num(nota.finalidade, 1)
  const tpNF: '0' | '1' = num(nota.tipo_operacao, 1) === 0 ? '0' : '1'

  // ICMS-ST do Simples (CSOSN 201/202/203) na venda: regra por NCM e UF de destino. Os valores vão
  // para os itens antes da validação; sem ST na operação, o item sai pelo CSOSN equivalente sem ST.
  const csosnDe = (ni: Record<string, unknown>) => str(ni.icms_csosn).replace(/\D/g, '').slice(-3)
  const itensComSt = itensList.filter((ni) => CSOSN_COM_ST.has(csosnDe(ni)))
  const avisosSt: string[] = []
  let ieSt: string | null = null
  if (crtUsaCsosn(str(empresa.crt) || '1') && finalidade === 1 && itensComSt.length > 0) {
    const ufDestinoSt = (idDest === '1' ? ufEmitente : ufDestinatario).toUpperCase()
    const regras = await regrasAtivasDaUf(db, tenantId, empresaId, ufDestinoSt)
    const valores = consolidarValoresItens(
      itensList.map((ni) => ({ quantidade: num(ni.quantidade, 1), valorUnitario: num(ni.valor_unitario, 0), desconto: num(ni.desconto, 0) })),
      num(nota.valor_desconto, 0),
    )
    const st = resolverIcmsSt(
      itensList.map((ni, i) => ({
        descricao: str(ni.descricao) || 'Produto',
        ncm: str(ni.ncm),
        cest: str(ni.cest) || str(ni.produto_cest),
        csosn: csosnDe(ni),
        origem: num(ni.origem, 0),
        valorOperacao: valores[i]!.liquido,
      })),
      { aplica: true, ufEmitente, ufDestino: ufDestinoSt, idDest, indFinal, regras },
    )
    if (st.erros.length) throw new Error(st.erros.join(' '))
    avisosSt.push(...st.avisos)
    st.itens.forEach((r, i) => {
      const ni = itensList[i]!
      if (r.tipo === 'nao_se_aplica') return
      if (r.tipo === 'sem_st') {
        ni.icms_csosn = r.csosn
        for (const k of COLUNAS_ST_ITEM) ni[k] = null
        return
      }
      const c = r.calculo
      Object.assign(ni, {
        icms_st_modalidade_bc: c.modBCST,
        icms_st_mva: c.pMVAST,
        icms_st_reducao_base: c.pRedBCST || null,
        icms_st_base_calculo: c.vBCST,
        icms_st_aliquota: c.pICMSST,
        icms_st_valor: c.vICMSST,
        icms_st_fcp_aliquota: c.pFCPST || null,
        icms_st_fcp_valor: c.pFCPST ? c.vFCPST : null,
        icms_st_propria_valor: c.vPropria,
        icms_st_regra_id: r.regra.id,
      })
    })
    const totalSt = st.itens.reduce((s, r) => s + (r.tipo === 'st' ? r.calculo.vICMSST + r.calculo.vFCPST : 0), 0)
    if (idDest === '2' && totalSt > 0) {
      ieSt = await ieStDaUf(db, tenantId, empresaId, ufDestinoSt)
      if (!ieSt) {
        avisosSt.push(
          `ICMS-ST de R$ ${totalSt.toFixed(2).replace('.', ',')} para ${ufDestinoSt}: a empresa não tem IE de substituto nessa UF — recolha por GNRE antes da saída da mercadoria.`,
        )
      }
    }
  }

  const val = validateNfeBeforeXml({
    empresa,
    filial,
    pessoa,
    itens: itensList,
  })
  if (!val.ok) {
    throw new Error(val.errors.join(' '))
  }

  const cnpjEmit = normalizarCnpj(str(empresa.cnpj))
  if (tipoDocumento(cnpjEmit) !== 'CNPJ') {
    throw new Error('CNPJ da empresa inválido para NF-e.')
  }

  const cUF = cUfFromSigla(str(empresa.uf))
  const dh = formatDhEmiSp()
  const aamm = dh.slice(2, 4) + dh.slice(5, 7)

  const mod = String(num(nota.modelo, 55)).padStart(2, '0').slice(-2)
  const serie = str(nota.serie) || '1'
  let nNF = String(num(nota.numero, 1))
  const cNF8 = randomCnf8()

  // Contingência SVC (empresa em contingência, NF-e modelo 55): tpEmis 6/7 com dhCont e xJust.
  const contInicio = str(empresa.nfe_contingencia_inicio)
  const contJust = str(empresa.nfe_contingencia_justificativa)
  const emContingencia = Boolean(contInicio && contJust) && mod === '55'
  const tpEmisN: TpEmis = emContingencia ? tpEmisSvc(ufEmitente) : 1
  const tpEmis = String(tpEmisN)
  const chaveAtual = str(nota.chave_acesso)
  const semResposta = num(nota.transmissao_sem_resposta, 0) === 1 && Boolean(chaveAtual)
  const tpEmisAtual = tpEmisDaChave(chaveAtual)
  if (semResposta && tpEmisAtual === tpEmisN) {
    throw new Error(
      'O último envio desta nota ficou sem resposta da Sefaz e ela pode ter sido autorizada: transmita de novo (o mesmo XML) ou use "Consultar situação". Gerar outro XML agora poderia duplicar a nota.',
    )
  }
  if (semResposta && ehSvc(tpEmisAtual) && !emContingencia) {
    throw new Error(
      `O último envio desta nota pelo ${nomeServidor(tpEmisAtual)} ficou sem resposta e ela pode ter sido autorizada: use "Consultar situação" antes de gerar o XML de novo.`,
    )
  }
  // Enviada em emissão normal sem resposta: a Sefaz da UF pode ter autorizado, e o SVC não sabe disso.
  // No SVC a nota sai com outro número; o anterior é conferido no retorno (autorizada → cancelar;
  // não consta → inutilizar).
  let anterior: { chave: string; numero: number } | null = null
  if (emContingencia && semResposta && tpEmisAtual === 1) {
    if (str(nota.contingencia_anterior_situacao) === 'pendente') {
      throw new Error('Esta nota já tem uma numeração anterior a conferir e outro envio sem resposta: use "Consultar situação" antes de gerar de novo.')
    }
    const r = await db
      .prepare(
        `UPDATE empresas SET nfe_proximo_numero = COALESCE(NULLIF(nfe_proximo_numero, 0), 1) + 1
         WHERE id = ? AND tenant_id = ? RETURNING (nfe_proximo_numero - 1) AS num`,
      )
      .bind(empresaId, tenantId)
      .first<{ num: number }>()
    if (!r?.num || r.num < 1) throw new Error('Não foi possível reservar um número novo para a emissão em contingência.')
    anterior = { chave: chaveAtual, numero: num(nota.numero, 1) }
    nNF = String(r.num)
  }

  const chave44 = montarChaveAcesso({
    cUF,
    aamm,
    cnpj14: cnpjEmit,
    mod,
    serie,
    nNF,
    tpEmis,
    cNF8,
  })

  const cDV = chave44.slice(-1)

  const codMunFG = onlyDigits(
    str(filial?.codigo_municipio) || str(empresa.codigo_municipio),
    7,
  )
  const cMunFG = codMunFG.length === 7 ? codMunFG : '3550308'

  const emit: EmitenteXml = {
    cnpj: cnpjEmit,
    razaoSocial: str(empresa.razao_social) || 'Emitente',
    nomeFantasia: str(empresa.nome_fantasia) || null,
    ie: str(filial?.inscricao_estadual) || str(empresa.inscricao_estadual) || null,
    crt: str(empresa.crt) || '1',
    logradouro: str(filial?.logradouro) || str(empresa.logradouro),
    numero: str(filial?.numero) || str(empresa.numero),
    complemento: str(filial?.complemento) || str(empresa.complemento),
    bairro: str(filial?.bairro) || str(empresa.bairro),
    codigoMunicipio: str(filial?.codigo_municipio) || str(empresa.codigo_municipio),
    cidade: str(filial?.cidade) || str(empresa.cidade),
    uf: str(filial?.uf) || str(empresa.uf),
    cep: str(filial?.cep) || str(empresa.cep),
    iest: ieSt,
  }

  const natOp =
    finalidade === 4
      ? str(nota.natureza_operacao) || 'Devolução de mercadoria'
      : naturezaOperacaoParaDestino(idDest, str(nota.natureza_operacao) || 'Venda')

  let dest: DestinatarioXml | null = null
  if (pessoa) {
    const tipo = str(pessoa.tipo) === 'PF' ? 'PF' : 'PJ'
    const doc = str(pessoa.cpf_cnpj)
    dest = {
      tipo,
      nome: str(pessoa.nome) || 'Destinatário',
      cpfCnpj: doc,
      ie: str(pessoa.inscricao_estadual) || null,
      indIeDest: str(pessoa.ind_ie_dest) || '9',
      logradouro: str(pessoa.logradouro),
      numero: str(pessoa.numero),
      complemento: str(pessoa.complemento),
      bairro: str(pessoa.bairro),
      codigoMunicipio: str(pessoa.codigo_municipio),
      cidade: str(pessoa.cidade),
      uf: idDest === '3' ? 'EX' : str(pessoa.uf),
      cep: str(pessoa.cep),
      codigoPais: codigoPaisDest,
    }
  }

  const itens: ItemXml[] = []
  const cfopUpdates: { itemId: string; cfop: string }[] = []

  for (let i = 0; i < itensList.length; i++) {
    const ni = itensList[i]!
    const q = num(ni.quantidade, 1)
    const vu = num(ni.valor_unitario, 0)
    const desc = num(ni.desconto, 0)
    const vt = num(ni.valor_total, q * vu - desc)
    const cfopInformado = str(ni.cfop)
    const cfop = ajustarCfop(cfopInformado || null, idDest, tpNF)
    const itemId = str(ni.id)
    if (itemId && cfop !== onlyDigits(cfopInformado, 4)) {
      cfopUpdates.push({ itemId, cfop })
    }
    itens.push({
      nItem: i + 1,
      cProd: str(ni.produto_codigo) || `ITEM${i + 1}`,
      descricao: str(ni.descricao) || 'Produto',
      ncm: str(ni.ncm) || '99999999',
      cfop,
      unidade: str(ni.unidade) || 'UN',
      quantidade: q,
      valorUnitario: vu,
      desconto: desc,
      origem: num(ni.origem, 0),
      cest: str(ni.cest) || str(ni.produto_cest) || null,
      gtin: str(ni.produto_gtin) || null,
      gtinTributavel: str(ni.produto_gtin_tributavel) || null,
      unidadeTributavel: str(ni.produto_unidade_tributavel) || null,
      fatorTributavel: ni.produto_fator_tributavel == null ? null : num(ni.produto_fator_tributavel, 1),
      cBenef: str(ni.produto_c_benef) || null,
      pesoLiquido: ni.produto_peso_liquido == null ? null : num(ni.produto_peso_liquido, 0),
      pesoBruto: ni.produto_peso_bruto == null ? null : num(ni.produto_peso_bruto, 0),
      ibsCbsCst: str(ni.ibs_cbs_cst) || null,
      cClassTrib: str(ni.c_class_trib) || null,
      ipiDevolvido:
        num(ni.ipi_devolvido_valor, 0) > 0
          ? { pDevol: num(ni.devolucao_percentual, 100), vIPIDevol: num(ni.ipi_devolvido_valor, 0) }
          : null,
      ...tributosDaLinha(ni, vt),
    })
  }

  const errosDevolucao = errosRegrasDevolucao({
    finalidade,
    tipoOperacao: Number(tpNF),
    chaveReferenciada: str(nota.chave_referenciada) || null,
    crt: str(empresa.crt) || '1',
    cfops: itens.map((i) => i.cfop),
  })
  if (errosDevolucao.length) throw new Error(errosDevolucao.join(' '))

  // Persiste CFOP corrigido (e natureza) como ERPs fazem na emissão
  for (const u of cfopUpdates) {
    await db
      .prepare(`UPDATE nota_fiscal_itens SET cfop = ? WHERE id = ? AND nota_fiscal_id = ?`)
      .bind(u.cfop, u.itemId, notaId)
      .run()
  }
  // ICMS-ST calculado (ou zerado, quando a operação saiu sem ST): a tela e o DANFE de prévia leem do item.
  for (const ni of itensComSt) {
    if (!str(ni.id)) continue
    await db
      .prepare(
        `UPDATE nota_fiscal_itens SET ${COLUNAS_ST_ITEM.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND nota_fiscal_id = ?`,
      )
      .bind(...COLUNAS_ST_ITEM.map((k) => (ni[k] ?? null) as string | number | null), str(ni.id), notaId)
      .run()
  }
  if (natOp !== str(nota.natureza_operacao)) {
    await db
      .prepare(`UPDATE notas_fiscais SET natureza_operacao = ? WHERE id = ? AND tenant_id = ?`)
      .bind(natOp, notaId, tenantId)
      .run()
  }

  const valorTotalNota = num(nota.valor_total, itens.reduce((s, x) => s + x.valorTotal, 0))
  const vDescGlobal = num(nota.valor_desconto, 0)

  const ide: IdeXml = {
    cUF,
    cNF: cNF8,
    natOp,
    mod: String(num(nota.modelo, 55)),
    serie: String(parseInt(onlyDigits(serie, 3) || '1', 10)),
    nNF,
    dhEmi: dh,
    tpNF,
    idDest,
    cMunFG,
    tpImp: '1',
    tpEmis,
    cDV,
    tpAmb: String(num(nota.ambiente, 2)),
    finNFe: String(finalidade),
    indFinal,
    indPres,
    indIntermed: indIntermedPara(indPres),
    verProc: 'SISCR-api',
    dhCont: emContingencia ? contInicio : null,
    xJust: emContingencia ? contJust : null,
    refNFe: finalidade === 4 ? str(nota.chave_referenciada) || null : null,
  }

  const input: BuildNfeXmlInput = {
    chave44,
    ide,
    emit,
    dest,
    itens,
    modFrete: num(nota.mod_frete, 9),
    formaPagamento: str(nota.forma_pagamento) || '99',
    valorTotalNota,
    valorDescontoGlobal: vDescGlobal,
    informacoesComplementares: str(nota.observacoes) || null,
    respTec: responsavelTecnico(env, { cnpj: cnpjEmit, email: str(empresa.email), fone: str(filial?.telefone) || str(empresa.telefone) }),
  }

  const montada = montarNfeXml(input)
  let xml = montada.xml
  const preSign = validateNfeXmlDocumento(xml)
  if (!preSign.ok) {
    throw Object.assign(new Error(formatNfeXmlValidationErrors(preSign.errors)), {
      code: 'NFE_XML_INVALID',
      errors: preSign.errors,
      layoutVersion: preSign.layoutVersion,
    })
  }
  let signed = false

  const certSecret = env.CERT_BLOB_SECRET?.trim()
  let a1ObjectKey: string | null = null
  let decryptScope = empresaId

  if (filialId && str(filial?.a1_r2_object_key)) {
    a1ObjectKey = str(filial!.a1_r2_object_key)
    decryptScope = `filial:${filialId}`
  } else if (str(empresa.a1_r2_object_key)) {
    a1ObjectKey = str(empresa.a1_r2_object_key)
    decryptScope = empresaId
  }

  if (a1ObjectKey) {
    if (!certSecret) {
      throw new Error('CERT_BLOB_SECRET não configurado — impossível usar o certificado A1.')
    }
    if (!env.R2_STORAGE) {
      throw new Error('R2_STORAGE não configurado — impossível ler o certificado A1.')
    }
    const certObj = await env.R2_STORAGE.get(a1ObjectKey)
    if (!certObj) {
      throw new Error('Arquivo do certificado A1 não encontrado no armazenamento.')
    }
    const enc = await certObj.arrayBuffer()
    const bundle = await decryptA1Bundle(certSecret, tenantId, decryptScope, enc)
    xml = await signNfeXmlWithA1(xml, chave44, bundle.pfxBytes, bundle.password)
    signed = true
    const postSign = validateNfeXmlDocumento(xml)
    if (!postSign.ok) {
      throw Object.assign(new Error(formatNfeXmlValidationErrors(postSign.errors)), {
        code: 'NFE_XML_INVALID',
        errors: postSign.errors,
        layoutVersion: postSign.layoutVersion,
      })
    }
  } else if (!options.devMode) {
    throw new Error(
      'Certificado A1 não configurado para esta empresa/filial. Envie o .pfx em Configurações ou use NFE_DEV_MODE=1 apenas em desenvolvimento.',
    )
  }

  const xmlBytes = new TextEncoder().encode(xml)
  const xmlPath = `tenants/${tenantId}/nfe/${chave44}.xml`

  if (!env.R2_STORAGE) {
    throw new Error('R2_STORAGE não configurado — impossível salvar XML.')
  }

  await env.R2_STORAGE.put(xmlPath, xmlBytes, {
    httpMetadata: { contentType: 'application/xml' },
  })

  const now = new Date().toISOString()
  const tent = num(nota.transmissao_tentativas, 0) + 1

  await db
    .prepare(
      `UPDATE notas_fiscais SET
        chave_acesso = ?,
        xml_path = ?,
        data_emissao = ?,
        transmissao_tentativas = ?,
        transmissao_erro = NULL,
        status = 'pendente_emissao',
        valor_total = CASE WHEN finalidade = 1 THEN ? ELSE valor_total END,
        numero = ?,
        tp_emis = ?,
        contingencia_inicio = ?,
        contingencia_justificativa = ?,
        transmissao_sem_resposta = 0,
        contingencia_anterior_chave = COALESCE(?, contingencia_anterior_chave),
        contingencia_anterior_numero = COALESCE(?, contingencia_anterior_numero),
        contingencia_anterior_situacao = COALESCE(?, contingencia_anterior_situacao),
        updated_at = ?
      WHERE id = ? AND tenant_id = ?`,
    )
    .bind(
      chave44, xmlPath, now, tent, montada.vNF, Number(nNF), tpEmisN,
      emContingencia ? contInicio : null, emContingencia ? contJust : null,
      anterior?.chave ?? null, anterior?.numero ?? null, anterior ? 'pendente' : null,
      now, notaId, tenantId,
    )
    .run()

  const ajusteDestino =
    (cfopUpdates.length > 0
      ? ` Operação ${rotuloIdDest(idDest)} (idDest=${idDest}): CFOP ajustado automaticamente.`
      : ` Operação ${rotuloIdDest(idDest)} (idDest=${idDest}).`) +
    (montada.vST + montada.vFCPST > 0
      ? ` ICMS-ST de R$ ${(montada.vST + montada.vFCPST).toFixed(2).replace('.', ',')} somado ao total da nota (R$ ${montada.vNF.toFixed(2).replace('.', ',')}).`
      : '') +
    (avisosSt.length ? ` ${avisosSt.join(' ')}` : '') +
    (emContingencia ? ` Emissão em contingência (${nomeServidor(tpEmisN)}).` : '') +
    (anterior
      ? ` O envio anterior (nº ${anterior.numero}) ficou sem resposta da Sefaz: a nota saiu com o nº ${nNF}. Quando a Sefaz voltar, use "Regularizar" para conferir o nº ${anterior.numero}.`
      : '')

  return {
    chaveAcesso: chave44,
    xmlPath,
    xmlBytes,
    devMode: options.devMode,
    signed,
    message: signed
      ? options.devMode
        ? `XML assinado e salvo. Modo desenvolvimento — envio SOAP à SEFAZ ainda não implementado.${ajusteDestino}`
        : `XML assinado e salvo. Próximo passo: envio SOAP (nfeAutorizacao) e tratamento do retorno.${ajusteDestino}`
      : `XML gerado e salvo sem assinatura (sem A1). Modo desenvolvimento — sem envio à SEFAZ.${ajusteDestino}`,
  }
}
