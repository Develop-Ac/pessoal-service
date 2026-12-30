/**
 * Validação e formato do CPF do colaborador (CadastroColaboradores.cpf).
 * Grava 000.000.000-00, o mesmo formato que a importação da folha usa; para
 * comparar, usar só os dígitos.
 */

export class CpfInvalido extends Error {}

/** Só os dígitos; nulo vira texto vazio. */
export function digitosCpf(valor: string | null | undefined): string {
  return (valor ?? '').replace(/\D/g, '');
}

/** Dígito verificador dos dígitos recebidos (módulo 11). */
function verificador(base: string): number {
  const soma = [...base].reduce((s, d, i) => s + Number(d) * (base.length + 1 - i), 0);
  return ((soma * 10) % 11) % 10;
}

/**
 * Exige 11 dígitos, não todos iguais, com os dois verificadores corretos, e
 * devolve 000.000.000-00; senão lança CpfInvalido.
 */
export function normalizarCpf(valor: string): string {
  const d = digitosCpf(valor);
  if (
    d.length !== 11 ||
    /^(\d)\1+$/.test(d) ||
    verificador(d.slice(0, 9)) !== Number(d[9]) ||
    verificador(d.slice(0, 10)) !== Number(d[10])
  ) {
    throw new CpfInvalido('CPF inválido: confira os 11 dígitos.');
  }
  return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}
