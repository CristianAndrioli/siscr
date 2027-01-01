-- ICMS-ST do Simples Nacional como substituto tributário (CSOSN 201/202/203).
--
-- Regra por NCM (prefixo de 2 a 8 dígitos; o mais longo vence) e UF de destino. Com CEST, só vale
-- para produtos com esse CEST. Na venda interna, UF de destino = UF da empresa.
--   mva               % MVA-ST das operações internas do destino (o Simples não usa MVA ajustada:
--                     Conv. ICMS 142/18, cláusula 11ª, § 1º)
--   aliquota_interna  % pICMSST, alíquota interna do destino sem o FCP
--   reducao_base      % pRedBCST (opcional)
--   fcp               % pFCPST, Fundo de Combate à Pobreza sobre a ST (opcional, conforme a UF)
--   aliquota_propria  % para deduzir o ICMS próprio; vazio = interna (mesma UF) ou interestadual
--                     (Res. CGSN 140/2018, art. 28; Conv. ICMS 142/18, cláusula 13ª, § 1º)
CREATE TABLE IF NOT EXISTS icms_st_regras (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  empresa_id TEXT NOT NULL REFERENCES empresas(id),
  uf_destino TEXT NOT NULL,
  ncm TEXT NOT NULL,
  cest TEXT,
  descricao TEXT,
  mva REAL NOT NULL DEFAULT 0,
  aliquota_interna REAL NOT NULL,
  reducao_base REAL,
  fcp REAL,
  aliquota_propria REAL,
  ativo INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by TEXT,
  updated_by TEXT
);
CREATE INDEX IF NOT EXISTS idx_icms_st_regras_busca ON icms_st_regras(tenant_id, empresa_id, uf_destino, ativo);

-- Inscrição estadual de substituto tributário na UF de destino (emit/IEST). Sem ela, a ST da venda
-- interestadual é recolhida por GNRE antes da saída da mercadoria.
CREATE TABLE IF NOT EXISTS empresa_ie_st (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  empresa_id TEXT NOT NULL REFERENCES empresas(id),
  uf TEXT NOT NULL,
  inscricao_estadual TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_empresa_ie_st_uf ON empresa_ie_st(tenant_id, empresa_id, uf);

-- Resultado do cálculo no item (gravado ao gerar o XML; a nota passa a somar a ST no total).
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_reducao_base REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_fcp_aliquota REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_fcp_valor REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_propria_valor REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_regra_id TEXT;
-- CEST do item (a devolução traz o da nota de origem; vazio = CEST do produto).
ALTER TABLE nota_fiscal_itens ADD COLUMN cest TEXT;
