# Ponte SEFAZ / NFS-e e emissão de notas

Guia operacional da ponte mTLS (`apps/sefaz-bridge`) e do que cada tenant precisa para emitir **NF-e**, **NFS-e (Emissor Nacional)** e consultar **DFe**.

Hospedagem atual da ponte: **Render Free**, exposta em `https://ponte.siscr.com.br`. A API Cloudflare Workers chama esse hostname; a ponte faz mTLS até a SEFAZ / Sefin com o A1 do tenant.

---

## 1. Por que a ponte existe

| Limitação | Efeito |
|-----------|--------|
| Workers **não** fazem mTLS dinâmico por request (A1 por tenant) | A API não consegue falar direto com SEFAZ/Sefin anexando o `.pfx` |
| IP de saída dos **Cloudflare Containers** é bloqueado / dropado pela **Sefin Nacional** | NFS-e falha com TLS reset (`ECONNRESET` antes do handshake) mesmo com container em GRU |
| Workers **não** resolvem bem `*.onrender.com` (HTTP **530** / `error code: 1016`) | A URL pública da API deve ser um hostname **na zona Cloudflare do SISCR** (CNAME Proxied), não o `onrender.com` cru |

A ponte é **um serviço compartilhado** para todos os tenants. Em cada chamada a API envia:

- destino (`X-Sefaz-Url` / `X-Target-Url`) — SEFAZ estadual, Ambiente Nacional DFe ou Sefin NFS-e;
- certificado A1 (`X-Pfx-Base64` + `X-Pfx-Password`) — só naquela request; a ponte **não** guarda o PFX.

```mermaid
flowchart LR
  Tenant[Tenant no SISCR]
  API[Worker API]
  DNS[ponte.siscr.com.br]
  Render[Render Free - sefaz-bridge]
  SEFAZ[SEFAZ / Sefin]
  Tenant --> API
  API -->|Bearer + PFX + XML/JSON| DNS
  DNS --> Render
  Render -->|mTLS A1| SEFAZ
```

---

## 2. Configuração da plataforma (staging — já em uso)

### 2.1 Render

1. Conta em [render.com](https://render.com) (login com GitHub).
2. **New → Web Service** → repositório `siscr`.
3. Preencher:

| Campo | Valor |
|-------|--------|
| Name | `siscr-ponte` |
| Region | Virginia (US East) — a Sefin aceita IP fora do BR |
| Branch | `staging` |
| Root Directory | `apps/sefaz-bridge` |
| Runtime | **Docker** (`Dockerfile` na pasta) |
| Instance type | **Free** |
| Health Check Path | `/health` |
| Env `BRIDGE_TOKEN` | segredo forte (ex.: `openssl rand -hex 32`) |

4. **Create Web Service** e esperar o build (3–5 min).
5. Confirmar: `https://siscr-ponte.onrender.com/health` → `{"ok":true,"service":"siscr-sefaz-bridge"}`.

O plano Free **dorme** após ~15 min sem tráfego. Não há cron de keep-alive: na transmissão (NF-e/NFS-e) a API chama `GET {SEFAZ_BRIDGE_URL}/health` para acordar a ponte e só então envia o POST. Após idle, a primeira emissão pode levar ~30–60 s (cold start).

### 2.2 Cloudflare DNS

Workers não devem chamar `*.onrender.com` direto (530/1016). Crie um hostname na zona **siscr.com.br**:

| Tipo | Nome | Conteúdo | Proxy |
|------|------|----------|-------|
| CNAME | `ponte` | `siscr-ponte.onrender.com` | **Proxied** (laranja) |

### 2.3 Custom Domain no Render

1. Serviço `siscr-ponte` → **Settings → Custom Domains → Add** → `ponte.siscr.com.br`.
2. Esperar **Certificate Active**.
3. Testar:

```bash
curl https://ponte.siscr.com.br/health
curl https://ponte.siscr.com.br/diag
```

O `/diag` deve mostrar `ok: true` para:

- `sefin.producaorestrita.nfse.gov.br`
- `sefin.nfse.gov.br`
- `homologacao.nfe.fazenda.sp.gov.br` (ou equivalente da UF)

### 2.4 API Worker (staging)

Em `apps/api/wrangler.toml` → `[env.staging.vars]`:

```toml
SEFAZ_BRIDGE_URL = "https://ponte.siscr.com.br"
```

Secret (mesmo valor do `BRIDGE_TOKEN` do Render):

```bash
cd apps/api
npx wrangler secret put SEFAZ_BRIDGE_TOKEN --env staging
```

**Não** cadastre Conexão `sefaz-dfe` no tenant, a menos que queira sobrescrever a ponte global. Sem a conexão, a API usa `SEFAZ_BRIDGE_URL` + `SEFAZ_BRIDGE_TOKEN`.

### 2.5 Cloudflare Containers (legado)

O workflow ainda pode fazer deploy de `apps/sefaz-bridge` como Container (`siscr-sefaz-bridge.*.workers.dev`). Esse destino **não** serve para NFS-e (IP bloqueado pela Sefin). Staging aponta para o Render via `ponte.siscr.com.br`.

---

## 3. Checklist para produção

Staging e produção **podem compartilhar** a mesma ponte Render e o mesmo `ponte.siscr.com.br` (um único `BRIDGE_TOKEN`). Se quiser isolamento, crie um segundo Web Service no Render (ex. `siscr-ponte-prod`) e outro hostname (ex. `ponte-prod.siscr.com.br`).

### 3.1 Cloudflare / API

1. Em `[env.production.vars]` do `apps/api/wrangler.toml`, definir:
   ```toml
   SEFAZ_BRIDGE_URL = "https://ponte.siscr.com.br"
   NFE_DEV_MODE = "0"
   ```
2. Gravar o secret:
   ```bash
   cd apps/api
   npx wrangler secret put SEFAZ_BRIDGE_TOKEN --env production
   ```
   (mesmo token do Render, ou o do serviço prod se for separado.)
3. Deploy do Worker de produção (`wrangler deploy --env production` / pipeline de `main`).

### 3.2 Render

- Branch de deploy: se produção usar `main`, no Render → Settings → Build → Branch = `main` (ou mantenha `staging` se a imagem da ponte for a mesma).
- Auto-Deploy ligado para a branch escolhida.
- Variável `BRIDGE_TOKEN` igual ao secret da API de produção.
- Após mudanças no `Dockerfile` / `src/server.ts`, conferir o deploy no dashboard do Render e o `/diag`.

### 3.3 DNS

Se usar o **mesmo** hostname, nada a fazer. Se criar hostname separado:

| Tipo | Nome | Conteúdo | Proxy |
|------|------|----------|-------|
| CNAME | `ponte-prod` | `siscr-ponte-prod.onrender.com` | Proxied |

Custom Domain correspondente no Render.

### 3.4 Tenants em produção

- Certificado A1 válido (produção) em Configurações / Empresas.
- Notas com **ambiente = Produção** (`tpAmb = 1`).
- NFS-e: município aderente ao Emissor Nacional; `cTribNac` válido na tabela nacional do município.
- Remover qualquer Conexão `sefaz-dfe` apontando para `workers.dev` ou túnel antigo.

### 3.5 Homologação vs produção (governo)

| Documento | Homologação | Produção |
|-----------|-------------|----------|
| NF-e | Webservices `homologacao.*` da UF | Webservices de produção da UF |
| NFS-e | `https://sefin.producaorestrita.nfse.gov.br/...` | `https://sefin.nfse.gov.br/...` |
| DPS `tpAmb` | `2` | `1` |

A ponte é a mesma; o destino muda conforme o ambiente da nota na API.

---

## 4. O que o tenant configura (emissão)

Nada específico da ponte. Só dados fiscais e o A1.

### 4.1 Comum (NF-e e NFS-e)

- Empresa / filial com CNPJ, endereço, regime / CRT.
- Certificado **A1** (`.pfx` + senha) cadastrado e válido.
- Série e numeração conforme a configuração do módulo.

### 4.2 NF-e

- Transmitir pela tela da nota (autorização via ponte → SEFAZ da UF).
- DFe: Entrada → Distribuição DFe → Consultar (mesmo transporte mTLS).

### 4.3 NFS-e — Emissor Nacional

- Fluxo único nacional (sem adapter municipal Paulistana).
- **Código de Tributação Nacional (`cTribNac`)**: 6 dígitos, não começa com `00` (ex.: `010101` em testes). Configurações NFS-e / item da nota.
- **Inscrição municipal (IM)**:
  - Se o município **tem** registro complementar do CNPJ no CNC NFS-e → IM **obrigatória** (falta → E0116).
  - Se **não tem** (ex.: SP em produção restrita no cadastro testado) → IM **proibida** (enviar → E0120).
  - O SISCR omite a tag `<IM>` quando vazia e, se a Sefin responder E0120, regenera o DPS sem IM e reenvia.
- **NT 009** (reforma): layout 1.01 com `finNFSe` e `indDest` — já montados em `buildDpsXml`.
- Transmitir: Faturamento → NFS-e → **Transmitir Emissor Nacional** (a UI regenera o DPS antes de enviar).

### 4.4 Conexão `sefaz-dfe` (opcional)

Só se o tenant precisar de **outra** ponte. Nome obrigatório `sefaz-dfe`, URL = base da ponte, Auth Bearer = `BRIDGE_TOKEN` dela. Sobrescreve a ponte global **só naquele tenant**.

---

## 5. Contrato HTTP da ponte

```
POST /
Authorization: Bearer <BRIDGE_TOKEN>
Content-Type: application/soap+xml|application/json|…
X-Sefaz-Url: https://…     (ou X-Target-Url)
X-Pfx-Base64: <PKCS#12 base64>
X-Pfx-Password: <senha>
X-Target-Method: GET | HEAD | POST   (opcional; padrão POST)
Body: SOAP (NF-e/DFe) ou JSON { "dpsXmlGZipB64": "…" } (NFS-e); vazio em GET
```

A API sempre chama a ponte com `POST /`; o método usado no destino vem em `X-Target-Method`.
As consultas da Sefin Nacional usam `GET`. A ponte precisa estar na versão com esse header:
uma ponte antiga repassa o GET como POST, a Sefin devolve 405 e a API mostra "Atualize apps/sefaz-bridge".

Chamadas feitas pela API à Sefin Nacional (`{base}` = `https://sefin[.producaorestrita].nfse.gov.br/SefinNacional`):

| Operação | Destino |
|----------|---------|
| Emissão | `POST {base}/nfse` com `{ dpsXmlGZipB64 }` |
| Recuperar NFS-e de uma DPS (timeout / "DPS já existe") | `GET {base}/dps/{idDps}` → `chaveAcesso` |
| XML da NFS-e | `GET {base}/nfse/{chave}` → `nfseXmlGZipB64` |
| Cancelamento (e101101) | `POST {base}/nfse/{chave}/eventos` com `{ pedidoRegistroEventoXmlGZipB64 }` |
| Confirmar cancelamento | `GET {base}/nfse/{chave}/eventos/101101/1` |

NF-e (SP): `NFeRecepcaoEvento4` (cancelamento 110111) e `NFeConsultaProtocolo4` (consulta de situação).

| Rota | Uso |
|------|-----|
| `GET /` ou `/health` | Health (wake on-demand + Testar conexão) |
| `GET /diag` | IP de saída + handshake TLS com Sefin/SEFAZ (sem auth) |

Código e imagem: `apps/sefaz-bridge/` (resumo em `apps/sefaz-bridge/README.md`).

---

## 6. Troubleshooting

| Sintoma | Causa provável | O que fazer |
|---------|----------------|-------------|
| `530` / `error code: 1016` | API chamando `*.onrender.com` ou DNS sem CNAME Proxied | Usar `https://ponte.siscr.com.br`; conferir CNAME laranja + Custom Domain no Render |
| TLS reset / socket disconnected (Sefin) | Ponte ainda no Cloudflare Containers | Apontar `SEFAZ_BRIDGE_URL` para o Render via hostname próprio |
| `401` na ponte | `SEFAZ_BRIDGE_TOKEN` ≠ `BRIDGE_TOKEN` | Alinhar secret da API e env do Render |
| Ponte “fria” / timeout longo | Sleep do Render Free | Wake on-demand no transmit; primeira emissão após idle pode demorar ~30–60 s |
| E0120 | IM enviada sem CNC complementar | Deixar IM vazia ou confiar no reenvio automático sem IM |
| E0116 | Falta IM com CNC complementar | Preencher IM da empresa/filial no município emissor |
| E1235 / schema | Layout antigo sem NT 009 | Garantir deploy com `buildDpsXml` 1.01 (`finNFSe`, `indDest`) |
| E0312 (ou similar) | `cTribNac` inválido no município | Ajustar código de 6 dígitos válido na tabela nacional |
| 405 em "Consultar situação" | Ponte sem suporte a `X-Target-Method` | Redeploy de `apps/sefaz-bridge` no Render |
| E0840 no cancelamento | Evento já vinculado à NFS-e | A API trata como já cancelada e sincroniza o ERP |
| Transmissão com timeout | Resposta perdida (ponte acordando) | A API consulta a DPS/protocolo e recupera a autorização; senão use "Consultar situação" |

---

## 7. Variáveis e secrets (resumo)

| Onde | Nome | Staging | Produção |
|------|------|---------|----------|
| `wrangler.toml` vars | `SEFAZ_BRIDGE_URL` | `https://ponte.siscr.com.br` | idem (ou hostname prod) |
| Worker secret | `SEFAZ_BRIDGE_TOKEN` | `wrangler secret put … --env staging` | `… --env production` |
| Render env | `BRIDGE_TOKEN` | mesmo valor do secret | idem ou serviço separado |
| Worker | `NFE_DEV_MODE` | `"0"` em staging real | `"0"` |

Lista geral de secrets da conta: [`cloudflare-nova-conta-e-dependencias.md`](./cloudflare-nova-conta-e-dependencias.md).
