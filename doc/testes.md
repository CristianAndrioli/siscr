# Testes automatizados

Vitest em todo o monorepo. O CI (`ci.yml` em PRs e `deploy-staging.yml` antes de publicar) roda
`pnpm run typecheck` e `pnpm run test:coverage`: teste falhando **ou** cobertura abaixo da meta bloqueia o deploy.

## Rodar

| Comando (na raiz) | O que faz |
|---|---|
| `pnpm test` | Todos os pacotes |
| `pnpm test:coverage` | Todos + cobertura e metas mínimas (o que o CI roda) |
| `pnpm --filter=@siscr/api test:unit` | Só unitários da API (Node, < 1 s) |
| `pnpm --filter=@siscr/api test:integration` | Só integração da API (workerd + D1/KV/R2/fila locais) |
| `pnpm --filter=@siscr/api test:watch` | Modo watch |

Relatório HTML: `apps/<pacote>/coverage/index.html` (no CI, artefato `coverage`).

## Onde fica cada teste

| Pacote | Pasta | Ambiente | Para quê |
|---|---|---|---|
| API | `apps/api/test/unit/` | Node | Funções puras: montagem/leitura de XML fiscal, assinatura, cálculos, templates |
| API | `apps/api/test/integration/` | workerd (`@cloudflare/vitest-plugin`) | Rotas reais com D1/KV/R2/fila locais e todas as migrações aplicadas |
| Web | `apps/web/test/` | jsdom + Testing Library | Utilitários, hooks, services e componentes |
| Ponte | `apps/sefaz-bridge/test/` | Node | Contrato HTTP (token, SSRF, `X-Target-Method`) |

## Helpers da API

- `seedTenant({ comA1, role, comEmpresa, status })` (`test/integration/helpers.ts`): cria tenant, usuário,
  empresa matriz, sessão no KV e, com `comA1`, um certificado A1 de teste cifrado no R2. Devolve
  `api(method, path, body)` para chamar o Worker real como esse usuário, `criarPessoa()` e `email.sent`.
- `fakeBridge('https://ponte.test')`: substitui a ponte mTLS. Registre respostas por URL de destino
  (`bridge.on(/\/nfse$/, () => ({ status: 201, body: {...} }), 'POST')`), simule falha (`failWith`) e
  inspecione `bridge.calls` (destino, método, corpo, se o A1 foi enviado). Qualquer outra saída de rede falha o teste.
- `fakeEmail()`: binding `EMAIL` que guarda as mensagens; `failNext()` simula erro do provedor.
- `makeTestPfx()`: A1 autoassinado gerado na hora. **Nunca** versione certificado no repositório.
- `gzipB64` / `gunzipB64`: formato `*XmlGZipB64` da Sefin Nacional.
- `fakeEnv()` (unitário, Node): `env` mínimo com R2 em memória, URL/token da ponte e um D1 "vazio" —
  para testar funções que chamam a ponte (autorização NF-e, DFe, adapter NFS-e) sem o runtime do Worker.
  O `fakeBridge` responde sozinho ao `GET /health` que acorda a ponte (`bridge.healthPings`).
- `test/fixtures/`: XMLs reais anonimizados (ex.: `nfe-entrada-procNFe.xml`, NF-e de fornecedor com duplicatas).
- `validarXsd(xml, pacote, schemaPrincipal)` (`test/helpers/xsd.ts`): valida contra os **XSD oficiais**
  (libxml2 via `xmllint-wasm`), em `test/fixtures/xsd/` sem alteração: `nfe` (PL 010i), `nfe-evento`
  (envEvento, NT 2026.004), `nfse-1.01` e `nfse-1.02` (gov.br/nfse). Ao sair pacote novo, troque os
  arquivos da pasta e rode `test/unit/xsdOficial.test.ts`. A NFS-e é emitida no leiaute 1.02 (`LEIAUTE_NFSE`, Sefin v2). O validador feito à mão
  (`validateNfeXmlDocumento`) continua como checagem rápida antes de assinar, não substitui o XSD.
- CNPJ e chave de acesso: use `src/lib/documento.ts` (CNPJ alfanumérico). Nunca `onlyDigits` em CNPJ/chave.

Atenção: o storage do D1 é compartilhado entre os testes de um mesmo arquivo — gere dados únicos
(ex.: chave de acesso por teste) quando houver índice único.

## Regras

1. **Bug corrigido ganha teste** que falharia antes da correção.
2. **Metas só sobem.** Os pisos estão em `apps/api/vitest.config.ts` e `apps/web/vitest.config.ts`
   (global e por arquivo para módulos fiscais). Aumentou a cobertura? Suba o número.
3. Lógica nova sai das rotas para `lib/` ou `services/` (testável em unitário), como
   `lib/notaFiscal/faturamento.ts` e `lib/notaFiscal/ciclo.ts`.
4. Fluxo que mexe em documento fiscal, dinheiro ou isolamento de tenant tem teste de integração.
