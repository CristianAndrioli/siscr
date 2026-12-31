-- Eventos da NF-e registrados na Sefaz além do cancelamento: carta de correção (110110).
-- Cada CC-e tem uma sequência (1 a 20) e a mais recente substitui as anteriores.
CREATE TABLE IF NOT EXISTS nota_fiscal_eventos (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  nota_fiscal_id TEXT NOT NULL REFERENCES notas_fiscais(id) ON DELETE CASCADE,
  tipo_evento    TEXT NOT NULL,          -- 110110 = carta de correção
  sequencia      INTEGER NOT NULL,
  texto          TEXT NOT NULL,
  protocolo      TEXT,
  data_registro  TEXT,
  cstat          TEXT,
  xmotivo        TEXT,
  xml_path       TEXT,                   -- procEventoNFe no R2
  created_at     TEXT NOT NULL,
  created_by     TEXT REFERENCES users(id),
  UNIQUE (nota_fiscal_id, tipo_evento, sequencia)
);
CREATE INDEX IF NOT EXISTS idx_nf_eventos_nota ON nota_fiscal_eventos(tenant_id, nota_fiscal_id);

-- Inutilização de numeração NF-e homologada na Sefaz (faixa de números de uma série).
CREATE TABLE IF NOT EXISTS nfe_inutilizacoes (
  id             TEXT PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  empresa_id     TEXT NOT NULL REFERENCES empresas(id),
  ambiente       INTEGER NOT NULL,       -- 1 produção · 2 homologação
  modelo         INTEGER NOT NULL DEFAULT 55,
  serie          TEXT NOT NULL,
  numero_inicial INTEGER NOT NULL,
  numero_final   INTEGER NOT NULL,
  ano            TEXT NOT NULL,
  justificativa  TEXT NOT NULL,
  nota_fiscal_id TEXT REFERENCES notas_fiscais(id),  -- quando inutilizou o número de uma nota do sistema
  protocolo      TEXT,
  data_registro  TEXT,
  cstat          TEXT,
  xmotivo        TEXT,
  xml_path       TEXT,                   -- procInutNFe no R2
  created_at     TEXT NOT NULL,
  created_by     TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_nfe_inut_serie ON nfe_inutilizacoes(tenant_id, empresa_id, ambiente, serie);
