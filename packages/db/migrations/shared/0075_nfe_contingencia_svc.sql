-- Contingência da NF-e pelo SVC (Sefaz Virtual de Contingência; NT 2013.007).
--   tpEmis 6 = SVC-AN (AC, AL, AP, CE, DF, ES, MG, PA, PB, PI, RJ, RN, RO, RR, RS, SC, SE, SP, TO)
--   tpEmis 7 = SVC-RS (AM, BA, GO, MA, MS, MT, PE, PR)
-- Com a empresa em contingência, a NF-e gerada leva tpEmis 6/7, dhCont e xJust e vai para o SVC da UF.

-- Empresa: NULL = emissão normal.
ALTER TABLE empresas ADD COLUMN nfe_contingencia_inicio TEXT;          -- dhCont (AAAA-MM-DDThh:mm:ss-03:00)
ALTER TABLE empresas ADD COLUMN nfe_contingencia_justificativa TEXT;   -- xJust (15 a 256)

-- Nota: como foi gerada (o tpEmis também está na posição 35 da chave).
ALTER TABLE notas_fiscais ADD COLUMN tp_emis INTEGER NOT NULL DEFAULT 1;
ALTER TABLE notas_fiscais ADD COLUMN contingencia_inicio TEXT;
ALTER TABLE notas_fiscais ADD COLUMN contingencia_justificativa TEXT;
-- 1 = o último envio ficou sem resposta (timeout/ponte): a Sefaz pode ter autorizado.
ALTER TABLE notas_fiscais ADD COLUMN transmissao_sem_resposta INTEGER NOT NULL DEFAULT 0;

-- Nota enviada em emissão normal sem resposta e depois emitida no SVC: ganha número novo, e a chave e o
-- número anteriores ficam para conferir quando a Sefaz voltar (autorizada → cancelar; não consta → inutilizar).
ALTER TABLE notas_fiscais ADD COLUMN contingencia_anterior_chave TEXT;
ALTER TABLE notas_fiscais ADD COLUMN contingencia_anterior_numero INTEGER;
ALTER TABLE notas_fiscais ADD COLUMN contingencia_anterior_situacao TEXT;   -- pendente | cancelada | inutilizada
ALTER TABLE notas_fiscais ADD COLUMN contingencia_anterior_protocolo TEXT;  -- do cancelamento ou da inutilização
ALTER TABLE notas_fiscais ADD COLUMN contingencia_anterior_xml_path TEXT;   -- procEventoNFe do cancelamento
