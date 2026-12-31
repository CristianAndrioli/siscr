/**
 * Utilitários para validação de dados
 */

/**
 * Valida CPF
 */
export function validateCPF(cpf: string | null | undefined): boolean {
  if (!cpf) return false;
  const cleaned = cpf.replace(/\D/g, '');
  if (cleaned.length !== 11) return false;
  if (/^(\d)\1{10}$/.test(cleaned)) return false; // Todos os dígitos iguais

  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += parseInt(cleaned.charAt(i)) * (10 - i);
  }
  let digit = 11 - (sum % 11);
  if (digit >= 10) digit = 0;
  if (digit !== parseInt(cleaned.charAt(9))) return false;

  sum = 0;
  for (let i = 0; i < 10; i++) {
    sum += parseInt(cleaned.charAt(i)) * (11 - i);
  }
  digit = 11 - (sum % 11);
  if (digit >= 10) digit = 0;
  if (digit !== parseInt(cleaned.charAt(10))) return false;

  return true;
}

/**
 * Valida CNPJ numérico ou alfanumérico (IN RFB 2.229/2024, a partir de julho/2026).
 * 12 primeiras posições 0–9/A–Z, 2 DVs numéricos; módulo 11 com cada caractere
 * valendo ASCII − 48 (A=17, B=18…). Para CNPJ só numérico o cálculo é o mesmo de sempre.
 */
export function validateCNPJ(cnpj: string | null | undefined): boolean {
  if (!cnpj) return false;
  const c = normalizeCNPJ(cnpj);
  if (!/^[0-9A-Z]{12}[0-9]{2}$/.test(c)) return false;
  if (/^(.)\1{13}$/.test(c)) return false; // Todos os caracteres iguais

  const dv = (base: string) => {
    let soma = 0;
    let peso = 2;
    for (let i = base.length - 1; i >= 0; i--) {
      soma += (base.charCodeAt(i) - 48) * peso;
      peso = peso === 9 ? 2 : peso + 1;
    }
    const resto = soma % 11;
    return resto < 2 ? 0 : 11 - resto;
  };
  const dv1 = dv(c.slice(0, 12));
  const dv2 = dv(c.slice(0, 12) + dv1);
  return c.slice(12) === `${dv1}${dv2}`;
}

/** CNPJ sem máscara, em maiúsculas, letras preservadas (ex.: "12.abc.345/01de-35" → "12ABC34501DE35"). */
export function normalizeCNPJ(value: string | null | undefined): string {
  return String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
}

/**
 * Valida CPF ou CNPJ (inclusive alfanumérico)
 */
export function validateCPFCNPJ(value: string | null | undefined): boolean {
  if (!value) return false;
  const cleaned = normalizeCNPJ(value);
  if (/^\d{11}$/.test(cleaned)) return validateCPF(value);
  if (cleaned.length === 14) return validateCNPJ(value);
  return false;
}

/**
 * Valida email
 */
export function validateEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const regex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return regex.test(email);
}

/**
 * Valida CEP
 */
export function validateCEP(cep: string | null | undefined): boolean {
  if (!cep) return false;
  const cleaned = cep.replace(/\D/g, '');
  return cleaned.length === 8;
}

/**
 * Valida telefone
 */
export function validatePhone(phone: string | null | undefined): boolean {
  if (!phone) return false;
  const cleaned = phone.replace(/\D/g, '');
  return cleaned.length === 10 || cleaned.length === 11;
}

/**
 * Valida se campo é obrigatório
 */
export function validateRequired(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

/**
 * Valida tamanho mínimo
 */
export function validateMinLength(value: string | null | undefined, min: number): boolean {
  if (!value) return false;
  return value.length >= min;
}

/**
 * Valida tamanho máximo
 */
export function validateMaxLength(value: string | null | undefined, max: number): boolean {
  if (!value) return true; // Não requerido
  return value.length <= max;
}

