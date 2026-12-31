-- NF-e: presença do comprador (ide/indPres) e consumidor final (ide/indFinal) escolhidos na nota.
-- NULL = automático: indFinal pelo destinatário (sem IE → 1; contribuinte com IE → 0) e indPres
-- presencial (1) na operação interna, não presencial/outros (9) na interestadual.
ALTER TABLE notas_fiscais ADD COLUMN ind_pres INTEGER;
ALTER TABLE notas_fiscais ADD COLUMN ind_final INTEGER;
