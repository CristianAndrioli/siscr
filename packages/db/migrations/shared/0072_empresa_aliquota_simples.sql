-- Alíquota efetiva do Simples Nacional (% do DAS sobre a receita, pela faixa dos últimos 12 meses).
-- Vai em pTotTribSN na DPS da NFS-e (totais aproximados de tributos, Lei 12.741/2012) e na DANFSe.
ALTER TABLE empresas ADD COLUMN simples_aliquota_efetiva REAL;
