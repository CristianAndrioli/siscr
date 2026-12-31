/** Extrai o texto desenhado (operadores Tj) de cada página de um PDF gerado com pdf-lib. */
import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'

export async function textoDoPdf(bytes: Uint8Array): Promise<string[]> {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((p) => {
    const c = p.node.Contents()
    const streams = c instanceof PDFArray ? c.asArray().map((r) => pdf.context.lookup(r)) : [c]
    let txt = ''
    for (const s of streams) {
      if (!(s instanceof PDFRawStream)) continue
      const raw = Buffer.from(s.getContents())
      const ops = (s.dict.get(PDFName.of('Filter')) ? inflateSync(raw) : raw).toString('latin1')
      for (const m of ops.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) txt += `${Buffer.from(m[1]!, 'hex').toString('latin1')}\n`
    }
    return txt
  })
}
