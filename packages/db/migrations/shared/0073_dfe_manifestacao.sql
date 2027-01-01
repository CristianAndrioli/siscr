-- Notas recebidas pela Distribuição DF-e e manifestação do destinatário (NT 2020.001 v1.60).
-- dfe_documentos continua sendo o registro bruto por NSU; dfe_notas junta, por chave de acesso,
-- o resumo (resNFe), o XML completo (procNFe) e os eventos (cancelamento pelo emitente e
-- manifestações), que é o que a tela mostra.

CREATE TABLE IF NOT EXISTS dfe_notas (
  id                      TEXT PRIMARY KEY,
  tenant_id               TEXT NOT NULL,
  empresa_id              TEXT NOT NULL,
  chave_acesso            TEXT NOT NULL,
  emitente_cnpj           TEXT,
  emitente_nome           TEXT,
  emitente_ie             TEXT,
  valor_total             REAL,
  dh_emissao              TEXT,
  dh_autorizacao          TEXT,            -- dhRecbto do resumo/protocolo (conta os prazos da manifestação)
  protocolo               TEXT,
  tipo_nf                 TEXT,            -- 0 entrada | 1 saída (do ponto de vista do emitente)
  situacao                TEXT NOT NULL DEFAULT 'autorizada',  -- autorizada | denegada | cancelada
  xml_completo_path       TEXT,            -- R2 do procNFe, quando já liberado
  resumo_nsu              TEXT,
  completo_nsu            TEXT,
  manifestacao            TEXT,            -- última manifestação registrada: 210210 | 210200 | 210220 | 210240
  manifestacao_em         TEXT,
  manifestacao_protocolo  TEXT,
  status                  TEXT NOT NULL DEFAULT 'nova',        -- nova | importada | ignorada
  nf_entrada_id           TEXT,
  created_at              TEXT NOT NULL,
  updated_at              TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_dfe_notas_chave ON dfe_notas(tenant_id, empresa_id, chave_acesso);
CREATE INDEX IF NOT EXISTS idx_dfe_notas_tenant_status ON dfe_notas(tenant_id, empresa_id, status);

CREATE TABLE IF NOT EXISTS dfe_manifestacoes (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  empresa_id     TEXT NOT NULL,
  dfe_nota_id    TEXT NOT NULL,
  chave_acesso   TEXT NOT NULL,
  tipo_evento    TEXT NOT NULL,   -- 210200 | 210210 | 210220 | 210240
  sequencia      INTEGER NOT NULL,
  justificativa  TEXT,
  cstat          TEXT,
  xmotivo        TEXT,
  protocolo      TEXT,
  data_registro  TEXT,
  xml_path       TEXT,            -- R2 do procEventoNFe
  created_by     TEXT,
  created_at     TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dfe_manif_nota ON dfe_manifestacoes(tenant_id, dfe_nota_id);

-- Regra de uso da Sefaz (NT 2014.002 §3.11.4): depois de "137 - nenhum documento" ou de chegar ao
-- maxNSU, esperar 1 hora; o 656 (consumo indevido) bloqueia o CNPJ por 1 hora.
ALTER TABLE dfe_sync ADD COLUMN proxima_consulta_em TEXT;
ALTER TABLE dfe_sync ADD COLUMN consulta_chave_bloqueada_ate TEXT;
