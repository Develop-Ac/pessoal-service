/**
 * Normalização do WhatsApp do colaborador (CadastroColaboradores.whatsapp).
 * Grava só dígitos com o 55 na frente, que é o formato que o runner do
 * assistente aceita para enviar a escala. Sem import local: o spec ESM
 * importa este arquivo direto.
 */

export class WhatsappInvalido extends Error {}

/**
 * Tira tudo que não é dígito; vazio vira null; 10 ou 11 dígitos (DDD + número)
 * ganham o 55. O resultado precisa ter 12 ou 13 dígitos e começar com 55,
 * senão lança WhatsappInvalido.
 */
export function normalizarWhatsapp(valor: string | null | undefined): string | null {
  let d = (valor ?? '').replace(/\D/g, '');
  if (!d) return null;
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  if ((d.length !== 12 && d.length !== 13) || !d.startsWith('55')) {
    throw new WhatsappInvalido(`WhatsApp inválido: "${valor}"`);
  }
  return d;
}
