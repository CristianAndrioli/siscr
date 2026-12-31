-- Cadastro fiscal do serviço para a NFS-e (Sistema Nacional NFS-e, DPS 1.02).
ALTER TABLE servicos ADD COLUMN c_trib_nac TEXT;     -- código de tributação nacional (item+subitem+desdobro, 6 dígitos)
ALTER TABLE servicos ADD COLUMN c_trib_mun TEXT;     -- código de tributação municipal (3 dígitos, se o município usar)
ALTER TABLE servicos ADD COLUMN nbs TEXT;            -- NBS 2.0 (9 dígitos)
ALTER TABLE servicos ADD COLUMN aliquota_iss REAL;   -- % ISS (regime normal; no Simples o ISS vai no DAS)
ALTER TABLE servicos ADD COLUMN iss_retido INTEGER;  -- 1 = ISS normalmente retido pelo tomador (tpRetISSQN 2)
ALTER TABLE servicos ADD COLUMN ibs_cbs_cst TEXT;    -- IBS/CBS (a partir de 2027 para Simples/MEI)
ALTER TABLE servicos ADD COLUMN c_class_trib TEXT;
-- Na nota: NBS e retenção do ISS escolhidos na emissão (NULL = do serviço).
ALTER TABLE notas_fiscais ADD COLUMN nbs TEXT;
ALTER TABLE notas_fiscais ADD COLUMN iss_retido INTEGER;
