-- Reforma tributária (LC 214/2025): classificação do IBS e da CBS no produto, padrão para o item da nota.
-- Códigos da Tabela de Classificação Tributária do IBS e CBS (Informe Técnico 2025.002).
ALTER TABLE produtos ADD COLUMN ibs_cbs_cst TEXT;   -- CST-IBS/CBS (3 dígitos), ex.: 000, 200
ALTER TABLE produtos ADD COLUMN c_class_trib TEXT;  -- cClassTrib (6 dígitos), ex.: 000001, 200034
