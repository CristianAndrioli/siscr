/** PDF do documento auxiliar de uma nota (DANFE da NF-e ou DANFSe da NFS-e) a partir do XML no R2. */
import type { Env } from '../../index'
import { gerarDanfePdf } from './danfe'
import { gerarDanfsePdf } from './danfse'
import { el, lerXml, tx } from '../xmlLeitura'

export type PdfNota =
  | { ok: true; pdf: Uint8Array; filename: string }
  | { ok: false; status: 400 | 404 | 422 | 503; error: string }

type DadosNota = { tipo: string; status?: string | null; numero?: number | null; chave_acesso?: string | null; substituida_por_id?: string | null }

/** Gera o PDF a partir do XML já carregado. */
export async function pdfDoXml(nota: DadosNota, xml: string): Promise<PdfNota> {
  // NFS-e substituída também fica "cancelada" no ERP, mas a marca d'água é SUBSTITUÍDA (NT 008, 2.5.2).
  const substituida = !!nota.substituida_por_id
  const cancelada = nota.status === 'cancelada' && !substituida
  const numero = String(Math.max(0, Number(nota.numero) || 0)).padStart(6, '0')
  try {
    const docEl = lerXml(xml).documentElement
    const raiz = docEl?.localName
    if (nota.tipo === 'nfse') {
      if (raiz !== 'NFSe') {
        return { ok: false, status: 400, error: 'A DANFSe é gerada a partir da NFS-e autorizada. Transmita a nota primeiro.' }
      }
      // nome pelo número da NFS-e (o da nota no sistema é o da DPS)
      const nNfse = tx(el(docEl, 'infNFSe'), 'nNFSe').replace(/\D/g, '')
      const nome = `DANFSe-${nNfse ? nNfse.padStart(6, '0') : numero}.pdf`
      return { ok: true, pdf: await gerarDanfsePdf(xml, { cancelada, substituida }), filename: nome }
    }
    if (nota.tipo === 'nfe') {
      if (raiz !== 'nfeProc' && raiz !== 'NFe') return { ok: false, status: 400, error: 'XML da NF-e não reconhecido.' }
      const nome = nota.chave_acesso ? `DANFE-${nota.chave_acesso}.pdf` : `DANFE-${numero}.pdf`
      return { ok: true, pdf: await gerarDanfePdf(xml, { cancelada }), filename: nome }
    }
    return { ok: false, status: 400, error: 'PDF disponível para NF-e e NFS-e.' }
  } catch (e) {
    console.error('[documento-auxiliar] falha ao gerar PDF', e)
    return { ok: false, status: 422, error: `Não foi possível gerar o PDF: ${e instanceof Error ? e.message : String(e)}` }
  }
}

/** Carrega a nota e o XML (autorizado, ou o gerado antes da transmissão) e gera o PDF. */
export async function pdfDaNota(env: Env, tenantId: string, id: string): Promise<PdfNota> {
  const nota = await env.DB_SHARED
    .prepare('SELECT tipo, status, numero, chave_acesso, xml_path, substituida_por_id FROM notas_fiscais WHERE id = ? AND tenant_id = ?')
    .bind(id, tenantId)
    .first<DadosNota & { xml_path: string | null }>()
  if (!nota) return { ok: false, status: 404, error: 'Nota não encontrada.' }
  if (!nota.xml_path) return { ok: false, status: 400, error: 'Gere o XML da nota primeiro.' }
  if (!env.R2_STORAGE) return { ok: false, status: 503, error: 'Armazenamento não configurado.' }
  const obj = await env.R2_STORAGE.get(nota.xml_path)
  if (!obj) return { ok: false, status: 404, error: 'Arquivo XML não encontrado.' }
  return pdfDoXml(nota, await obj.text())
}

/** Base64 de bytes (anexo de e-mail), em blocos para não estourar a pilha. */
export function bytesParaBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
