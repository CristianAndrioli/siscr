-- Substituição de NFS-e (Sistema Nacional, grupo subst da DPS).
-- Na substituta: a nota que ela substitui, a chave (chSubstda), o motivo (cMotivo 01–05/99) e a
-- competência da original (dCompet não pode mudar). Na original: a substituta autorizada.
ALTER TABLE notas_fiscais ADD COLUMN substitui_nota_id TEXT;
ALTER TABLE notas_fiscais ADD COLUMN chave_substituida TEXT;
ALTER TABLE notas_fiscais ADD COLUMN subst_motivo TEXT;
ALTER TABLE notas_fiscais ADD COLUMN subst_xmotivo TEXT;
ALTER TABLE notas_fiscais ADD COLUMN substituida_por_id TEXT;
ALTER TABLE notas_fiscais ADD COLUMN competencia TEXT;   -- dCompet (AAAA-MM-DD); vazio = data de emissão
CREATE INDEX IF NOT EXISTS idx_nf_substitui ON notas_fiscais(tenant_id, substitui_nota_id);
