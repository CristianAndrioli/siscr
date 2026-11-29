-- Ciclo de vida da nota (cancelamento fiscal, envio ao tomador) e execução da régua de cobrança.

ALTER TABLE notas_fiscais ADD COLUMN data_cancelamento TEXT;
ALTER TABLE notas_fiscais ADD COLUMN email_enviado_em TEXT;
ALTER TABLE notas_fiscais ADD COLUMN email_enviado_para TEXT;

-- Uma linha por (título × etapa da régua): garante que cada etapa dispare uma única vez.
CREATE TABLE IF NOT EXISTS regua_cobranca_envios (
  id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  conta_receber_id TEXT NOT NULL,
  regua_id TEXT NOT NULL,
  etapa_id TEXT NOT NULL,
  canal TEXT NOT NULL,
  -- Data em que a etapa vence (vencimento + offset_dias), AAAA-MM-DD.
  data_prevista TEXT NOT NULL,
  -- pendente | enviando | enviado | ignorado | erro
  status TEXT NOT NULL DEFAULT 'pendente',
  destinatario TEXT,
  erro TEXT,
  enviado_em TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_regua_envio_conta_etapa
  ON regua_cobranca_envios(conta_receber_id, etapa_id);
CREATE INDEX IF NOT EXISTS idx_regua_envio_status_data
  ON regua_cobranca_envios(status, data_prevista);
CREATE INDEX IF NOT EXISTS idx_regua_envio_tenant_conta
  ON regua_cobranca_envios(tenant_id, conta_receber_id);
