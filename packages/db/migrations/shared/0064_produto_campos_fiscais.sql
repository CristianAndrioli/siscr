-- Campos fiscais do produto usados na NF-e 4.00 (grupo prod e impostos do item).
-- Alíquotas são o padrão do produto: o item da nota pode sobrescrever.

ALTER TABLE produtos ADD COLUMN gtin TEXT;                 -- cEAN (GTIN-8/12/13/14); vazio = "SEM GTIN"
ALTER TABLE produtos ADD COLUMN gtin_tributavel TEXT;      -- cEANTrib (vazio = mesmo GTIN)
ALTER TABLE produtos ADD COLUMN unidade_tributavel TEXT;   -- uTrib (vazio = unidade comercial)
ALTER TABLE produtos ADD COLUMN fator_tributavel REAL;     -- qTrib = qCom × fator (vazio = 1)
ALTER TABLE produtos ADD COLUMN peso_liquido REAL;         -- kg por unidade comercial (transp/vol/pesoL)
ALTER TABLE produtos ADD COLUMN peso_bruto REAL;           -- kg por unidade comercial (transp/vol/pesoB)
ALTER TABLE produtos ADD COLUMN c_benef TEXT;              -- código de benefício fiscal da UF (8 ou 10 posições)
ALTER TABLE produtos ADD COLUMN icms_aliquota REAL;        -- % ICMS da operação própria (CST 00/90, CSOSN 900)
ALTER TABLE produtos ADD COLUMN pis_aliquota REAL;         -- % PIS (CST 01/02 e 49–99)
ALTER TABLE produtos ADD COLUMN cofins_aliquota REAL;      -- % COFINS (CST 01/02 e 49–99)

-- Simples Nacional: alíquota de crédito de ICMS (pCredSN) do CSOSN 101, pela faixa de receita.
ALTER TABLE empresas ADD COLUMN icms_credito_sn_aliquota REAL;
