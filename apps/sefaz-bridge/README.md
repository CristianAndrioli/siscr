# SISCR — Ponte SEFAZ / NFS-e (mTLS)

Serviço Node que recebe o pedido da API, anexa o certificado A1 (mTLS) e repassa à SEFAZ ou à Sefin Nacional.

**Guia completo (Render, DNS Cloudflare, staging → produção, emissão, troubleshooting):**  
[`doc/ponte-sefaz-nfse.md`](../../doc/ponte-sefaz-nfse.md)

## Por que existe

- Workers não fazem mTLS dinâmico por tenant.
- A Sefin Nacional não aceita o IP de saída dos Cloudflare Containers → a ponte precisa rodar **fora** desses Containers.
- Hospedagem atual: **Render Free** + hostname `https://ponte.siscr.com.br` (CNAME Proxied na zona SISCR). Não use `*.onrender.com` direto na API (HTTP 530 / erro 1016).

Multi-tenant: **um** processo compartilhado; o A1 vai **por request** nos headers. Atende NF-e, DFe e NFS-e.

## Ponte global na API

A API usa `SEFAZ_BRIDGE_URL` + secret `SEFAZ_BRIDGE_TOKEN` (sem Conexão por tenant).  
Uma Conexão `sefaz-dfe` no tenant, se existir, sobrescreve a global.

## Contrato HTTP

```
POST /
Authorization: Bearer <BRIDGE_TOKEN>
Content-Type: application/soap+xml|application/json|…
X-Sefaz-Url: https://…     (ou X-Target-Url)
X-Pfx-Base64: <PKCS#12 base64>
X-Pfx-Password: <senha>
```

Body = SOAP (SEFAZ/DFe) ou JSON `{ "dpsXmlGZipB64": "…" }` (NFS-e).  
Resposta = status/corpo do destino.

| Rota | Uso |
|------|-----|
| `GET /` / `GET /health` | Health |
| `GET /diag` | IP de saída + handshake TLS (Sefin / SEFAZ) |

## Deploy (resumo)

1. **Render** — Web Service Docker, root `apps/sefaz-bridge`, env `BRIDGE_TOKEN`, health `/health`.
2. **Cloudflare DNS** — CNAME `ponte` → `siscr-ponte.onrender.com` (Proxied).
3. **Render Custom Domain** — `ponte.siscr.com.br`.
4. **API** — `SEFAZ_BRIDGE_URL=https://ponte.siscr.com.br` + `wrangler secret put SEFAZ_BRIDGE_TOKEN`.

Detalhes e checklist de produção: [`doc/ponte-sefaz-nfse.md`](../../doc/ponte-sefaz-nfse.md).

### Debug local

```bash
cd apps/sefaz-bridge
cp .env.example .env   # BRIDGE_TOKEN=…
pnpm start             # :8788
```

### Cloudflare Containers

Ainda pode ser publicado pelo CI (`workers.dev`), mas **não** use para NFS-e (egress bloqueado pela Sefin).

### VPS alternativa

Pasta `vps/` (Docker Compose + Cloudflare Tunnel) para hospedar a mesma imagem fora do Render, se necessário.

## TLS / ICP-Brasil

Webservices SEFAZ usam cadeia **ICP-Brasil** (fora do Mozilla CA do Node).  
A imagem inclui `certs/icp-brasil-https-cas.pem`.
