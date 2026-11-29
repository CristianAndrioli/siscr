# SISCR — Ponte SEFAZ (mTLS)

Serviço **fora** do runtime puro do Worker. Recebe o SOAP do SISCR, anexa o certificado A1
(mTLS) e repassa ao webservice da SEFAZ.

## Por que existe

Workers não fazem mTLS dinâmico por tenant. A conexão `sefaz-dfe` aponta para **esta**
ponte. As URLs da SEFAZ continuam sendo montadas pela API (`X-Sefaz-Url`).

Multi-tenant: **um** container compartilhado; o A1 vai **por request** nos headers.

## Deploy Cloudflare Containers (recomendado)

Runtime 100% na Cloudflare. O **build da imagem** roda no **GitHub Actions**
(`.github/workflows/deploy-staging.yml`) em todo push na branch `staging` — não precisa
de Docker na sua máquina.

Secret `BRIDGE_TOKEN` (uma vez):

```bash
cd apps/sefaz-bridge
npx wrangler secret put BRIDGE_TOKEN
```

URL pública atual: `https://siscr-sefaz-bridge.lucaspercisi.workers.dev`

Espere 2–3 min após o primeiro deploy (provisionamento). Teste:

```bash
curl https://siscr-sefaz-bridge.lucaspercisi.workers.dev/health
```

### Deploy manual (opcional, exige Docker local)

```bash
cd apps/sefaz-bridge
pnpm deploy
```

## Deploy fora da Cloudflare (necessário para NFS-e)

A Sefin Nacional descarta conexões vindas do IP de saída dos Cloudflare Containers, então a
NFS-e precisa da ponte fora da Cloudflare. A mesma ponte atende NF-e, DFe e NFS-e de todos
os tenants.

### Opção A — Render Free (atual em staging)

Crie um **Web Service** Docker no [Render](https://render.com) apontando para
`apps/sefaz-bridge` (branch `staging`), região Virginia, variável `BRIDGE_TOKEN` e health
check `/health`.

Workers não conseguem `fetch` direto em `*.onrender.com` (HTTP 530 / erro 1016: o Render
fica atrás da Cloudflare). Use um hostname na zona do SISCR, ex. `ponte.siscr.com.br`
(CNAME Proxied → `siscr-ponte.onrender.com`) + Custom Domain no Render. A API usa
`SEFAZ_BRIDGE_URL=https://ponte.siscr.com.br` + secret `SEFAZ_BRIDGE_TOKEN`. Um cron a
cada 10 min evita o sleep do plano Free.

### Opção B — VPS (Oracle Always Free)

Opção sem custo: **Oracle Cloud Always Free** (região São Paulo ou Vinhedo).

1. Crie a VM: Compute → Instances → Create. Imagem **Ubuntu 24.04**, shape
   **VM.Standard.E2.1.Micro** (ou Ampere A1, se houver capacidade). Salve a chave SSH.
   Não precisa abrir portas: a entrada é pelo túnel.
2. Crie o túnel: Cloudflare → Zero Trust → Networks → Tunnels → Create tunnel (Cloudflared),
   ambiente **Docker**; copie o token. Em *Public hostname*: `ponte.siscr.com.br` →
   `HTTP` → `bridge:8788`.
3. Copie a ponte para a VM (do Windows, na raiz do repo):

   ```powershell
   ssh -i chave.key ubuntu@IP_DA_VM "mkdir -p sefaz-bridge/src sefaz-bridge/certs sefaz-bridge/vps"
   scp -i chave.key apps/sefaz-bridge/Dockerfile apps/sefaz-bridge/docker-package.json ubuntu@IP_DA_VM:sefaz-bridge/
   scp -i chave.key apps/sefaz-bridge/src/server.ts ubuntu@IP_DA_VM:sefaz-bridge/src/
   scp -i chave.key apps/sefaz-bridge/certs/icp-brasil-https-cas.pem ubuntu@IP_DA_VM:sefaz-bridge/certs/
   scp -i chave.key apps/sefaz-bridge/vps/docker-compose.yml apps/sefaz-bridge/vps/setup.sh apps/sefaz-bridge/vps/.env.example ubuntu@IP_DA_VM:sefaz-bridge/vps/
   ```

4. Na VM: `cd sefaz-bridge/vps && chmod +x setup.sh && ./setup.sh` (gera o `BRIDGE_TOKEN`),
   preencha `TUNNEL_TOKEN` em `vps/.env` e rode `./setup.sh` de novo. O `/diag` no fim deve
   mostrar `ok: true` para `sefin.producaorestrita.nfse.gov.br`.
5. Na API: `SEFAZ_BRIDGE_URL` no `apps/api/wrangler.toml` = `https://ponte.siscr.com.br` e
   `wrangler secret put SEFAZ_BRIDGE_TOKEN --env staging` com o `BRIDGE_TOKEN` da VM.

## Contrato HTTP

```
POST /
Content-Type: application/soap+xml|application/xml|text/xml; charset=utf-8
X-Sefaz-Url: https://…   (ou X-Target-Url — alias para NFS-e / Sefin Nacional)
X-Pfx-Base64: <PKCS#12 em base64>
X-Pfx-Password: <senha do pfx>
Accept: (opcional)
SOAPAction: (opcional)
Authorization: Bearer <BRIDGE_TOKEN>
```

Body = envelope SOAP (SEFAZ) ou XML REST (Sistema Nacional NFS-e).
Resposta = status/corpo do destino.

`GET /health` → `{ "ok": true }`.

A mesma ponte atende NF-e (SEFAZ) e NFS-e (Sefin Nacional) via mTLS com o A1 do tenant.

## Cadastrar no SISCR

Padrão: a API usa a ponte global (`SEFAZ_BRIDGE_URL` + secret `SEFAZ_BRIDGE_TOKEN`), sem
configuração por tenant. Uma Conexão `sefaz-dfe` no tenant sobrescreve a global:

1. Configurações → Conexões → Nova conexão  
2. Tipo: **Ponte SEFAZ DFe / NF-e (mTLS)**  
3. Nome: `sefaz-dfe`  
4. URL base: URL pública do Worker da ponte  
5. Auth: **Bearer token** = mesmo `BRIDGE_TOKEN`  
6. Ativa

## Rodar só o Node (debug local)

```bash
cd apps/sefaz-bridge
cp .env.example .env
pnpm start
```

O certificado A1 **não** fica gravado na ponte: a API envia o `.pfx` só no momento da chamada.

## TLS / ICP-Brasil

Webservices SEFAZ (ex. SP) usam SSL da cadeia **ICP-Brasil**, fora do Mozilla CA do Node.
A imagem inclui `certs/icp-brasil-https-cas.pem` (AC Soluti SSL EV + Raiz v10).
