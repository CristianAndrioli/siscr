-- Devolução na NF-e (finNFe = 4): finalidade, tipo da operação (tpNF) e a nota de origem referenciada.
--   finalidade      1 normal · 4 devolução de mercadoria
--   tipo_operacao   tpNF: 0 entrada (devolução de venda) · 1 saída (venda, devolução de compra)
--   chave_referenciada        NFref/refNFe (chave da NF-e de origem)
--   devolucao_origem_tipo/id  'compra' → nf_entradas.id · 'venda' → notas_fiscais.id
ALTER TABLE notas_fiscais ADD COLUMN finalidade INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notas_fiscais ADD COLUMN tipo_operacao INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notas_fiscais ADD COLUMN chave_referenciada TEXT;
ALTER TABLE notas_fiscais ADD COLUMN devolucao_origem_tipo TEXT;
ALTER TABLE notas_fiscais ADD COLUMN devolucao_origem_id TEXT;
-- Títulos abatidos pela devolução (valor e status anteriores), para desfazer se a devolução for cancelada.
ALTER TABLE notas_fiscais ADD COLUMN devolucao_ajustes_json TEXT;
CREATE INDEX IF NOT EXISTS idx_nf_devolucao_origem ON notas_fiscais(tenant_id, devolucao_origem_id);

-- Item devolvido: item da nota de origem e os tributos proporcionais que voltam (ICMS-ST e IPI).
ALTER TABLE nota_fiscal_itens ADD COLUMN origem_n_item INTEGER;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_modalidade_bc INTEGER;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_mva REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_base_calculo REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_aliquota REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN icms_st_valor REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN devolucao_percentual REAL;
ALTER TABLE nota_fiscal_itens ADD COLUMN ipi_devolvido_valor REAL;

-- Reembolso ao cliente gerado pela devolução de venda (para estornar se a devolução for cancelada).
ALTER TABLE contas_pagar ADD COLUMN nota_fiscal_id TEXT REFERENCES notas_fiscais(id);
CREATE INDEX IF NOT EXISTS idx_cp_nota_fiscal ON contas_pagar(nota_fiscal_id);
