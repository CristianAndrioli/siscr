-- Regime tributário coerente com o CRT. A coluna nasceu (0038) com padrão 'simples_nacional' e não
-- tinha tela: empresas com CRT 2/3/4 ficaram com regime errado. O CRT era o dado editado de fato.
--  CRT 2 → simples_excesso; CRT 4 → mei; CRT 3 → NULL (regime normal: Presumido ou Real a informar).
UPDATE empresas SET regime_tributario = 'simples_excesso' WHERE crt = '2';
UPDATE empresas SET regime_tributario = 'mei' WHERE crt = '4';
UPDATE empresas SET regime_tributario = NULL
  WHERE crt = '3' AND COALESCE(regime_tributario, '') NOT IN ('lucro_presumido', 'lucro_real');
UPDATE empresas SET regime_tributario = 'simples_nacional' WHERE COALESCE(crt, '1') = '1';
