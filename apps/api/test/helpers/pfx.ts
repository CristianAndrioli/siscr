import forge from 'node-forge'

export type TestPfx = {
  pfxBytes: ArrayBuffer
  password: string
  /** Certificado (base64 DER) — o mesmo que vai no KeyInfo da assinatura. */
  certDerB64: string
}

let cache: TestPfx | null = null

/**
 * A1 autoassinado gerado na hora (nunca há certificado versionado no repositório).
 * RSA 1024 para ser rápido; o fluxo de assinatura é o mesmo do A1 real.
 * PKCS#12 com 3DES — o formato que o parser do sistema (node-forge) lê.
 */
export function makeTestPfx(opts: { cnpj?: string; password?: string } = {}): TestPfx {
  if (cache && !opts.cnpj && !opts.password) return cache
  const password = opts.password ?? 'teste123'
  const keys = forge.pki.rsa.generateKeyPair({ bits: 1024, e: 0x10001 })
  const cert = forge.pki.createCertificate()
  cert.publicKey = keys.publicKey
  cert.serialNumber = '01'
  cert.validity.notBefore = new Date(Date.now() - 86_400_000)
  cert.validity.notAfter = new Date(Date.now() + 365 * 86_400_000)
  const attrs = [{ name: 'commonName', value: `EMPRESA TESTE:${opts.cnpj ?? '14605209000193'}` }]
  cert.setSubject(attrs)
  cert.setIssuer(attrs)
  cert.sign(keys.privateKey, forge.md.sha256.create())

  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], password, { algorithm: '3des' })
  const der = forge.asn1.toDer(p12).getBytes()
  const bytes = new Uint8Array(der.length)
  for (let i = 0; i < der.length; i++) bytes[i] = der.charCodeAt(i)

  const certDerB64 = forge.util.encode64(forge.asn1.toDer(forge.pki.certificateToAsn1(cert)).getBytes())
  const out = { pfxBytes: bytes.buffer, password, certDerB64 }
  if (!opts.cnpj && !opts.password) cache = out
  return out
}
